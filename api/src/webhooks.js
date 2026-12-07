// Webhooks: o escritório recebe avisos em outro sistema (como os callbacks das APIs jurídicas comerciais).
//
// Eventos: processo.movimentacao_nova · processo.nao_encontrado · intimacao.nova · cliente.novo_processo · teste
// O corpo leva só identificadores e metadados (nunca o texto das publicações): o sistema que recebe busca o resto
// pela API, com um token pessoal.
// Cada entrega vai com:
//   X-Rito-Evento: <evento> · X-Rito-Entrega: <id>
//   X-Rito-Assinatura: t=<unix>,v1=<hex de HMAC-SHA256(segredo, "<t>.<corpo>")>   (confira e recuse t com mais de 5 min)
// Segurança: só https (http só com WEBHOOK_PERMITIR_HTTP=1), nunca para endereço interno (o IP é conferido na hora de
// conectar, contra DNS que muda de resposta), sem seguir redirecionamento, 10 s de limite. Falhou: tenta de novo em
// 1 min, 5 min, 30 min, 2 h e 12 h.
import crypto from 'node:crypto';
import dns from 'node:dns';
import net from 'node:net';
import http from 'node:http';
import https from 'node:https';
import { banco, comConta, linha, linhas, query } from './db.js';
import { falha, booleano } from './http.js';
import { cifrar, decifrar } from './segredos.js';

export const EVENTOS = ['processo.movimentacao_nova', 'processo.nao_encontrado', 'intimacao.nova', 'cliente.novo_processo'];
const ESPERAS_MIN = [1, 5, 30, 120, 720];

// ---------- endereço permitido ----------
const permitirLocal = () => process.env.WEBHOOK_PERMITIR_LOCAL === '1'; // só para testes
function ipInterno(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const v = ip.toLowerCase();
  if (v.startsWith('::ffff:')) return ipInterno(v.slice(7));
  return v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80');
}
export function validarUrl(bruta) {
  let u;
  try { u = new URL(String(bruta || '')); } catch { falha(400, 'URL inválida.'); }
  const httpOk = process.env.WEBHOOK_PERMITIR_HTTP === '1';
  if (u.protocol !== 'https:' && !(httpOk && u.protocol === 'http:')) falha(400, 'O webhook precisa ser https://.');
  if (u.username || u.password) falha(400, 'Não coloque usuário e senha na URL.');
  if (!permitirLocal() && (u.hostname === 'localhost' || u.hostname.endsWith('.local') || (net.isIP(u.hostname) && ipInterno(u.hostname)))) {
    falha(400, 'Endereço interno não é permitido.');
  }
  if (u.toString().length > 500) falha(400, 'URL longa demais.');
  return u.toString();
}
// confere o IP na hora de conectar (o DNS pode responder outro IP entre a validação e o envio)
const lookupSeguro = (host, opts, cb) => dns.lookup(host, { ...opts, all: false }, (e, addr, fam) => {
  if (e) return cb(e);
  if (!permitirLocal() && ipInterno(addr)) return cb(Object.assign(new Error('Endereço interno não é permitido.'), { code: 'EINTERNO' }));
  cb(null, addr, fam);
});

function postar(url, corpo, cabecalhos) {
  return new Promise((ok) => {
    const u = new URL(url);
    const mod = u.protocol === 'https:' ? https : http;
    const req = mod.request(u, { method: 'POST', lookup: lookupSeguro, timeout: 10000,
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'Rito-Webhooks/1', 'Content-Length': Buffer.byteLength(corpo), ...cabecalhos } }, (res) => {
      res.resume();
      res.on('end', () => ok({ status: res.statusCode }));
    });
    req.on('timeout', () => req.destroy(new Error('Sem resposta em 10 s.')));
    req.on('error', (e) => ok({ status: null, erro: e.message.slice(0, 200) }));
    req.end(corpo);
  });
}

export function assinar(segredo, t, corpo) {
  return `t=${t},v1=${crypto.createHmac('sha256', segredo).update(`${t}.${corpo}`).digest('hex')}`;
}

// ---------- emitir (dentro de comConta) ----------
export async function emitir(evento, dados) {
  const alvos = await linhas('SELECT id FROM webhooks WHERE ativo AND $1 = ANY(eventos)', [evento]);
  for (const w of alvos) await query('INSERT INTO webhook_entregas (webhook_id, evento, dados) VALUES ($1, $2, $3)', [w.id, evento, JSON.stringify(dados)]);
  return alvos.length;
}

async function entregar(e) {
  const w = await linha('SELECT * FROM webhooks WHERE id = $1', [e.webhook_id]);
  if (!w || !w.ativo) { await query(`UPDATE webhook_entregas SET situacao = 'erro', erro = 'Webhook desativado.' WHERE id = $1`, [e.id]); return; }
  const segredo = decifrar(w.segredo_cifrado);
  const corpo = JSON.stringify({ id: e.id, evento: e.evento, criado_em: e.criado_em, dados: e.dados });
  const t = Math.floor(Date.now() / 1000);
  const r = segredo ? await postar(w.url, corpo, { 'X-Rito-Evento': e.evento, 'X-Rito-Entrega': String(e.id), 'X-Rito-Assinatura': assinar(segredo, t, corpo) })
    : { status: null, erro: 'Segredo do webhook ilegível (chave mestra trocada?). Crie o webhook de novo.' };
  const ok = r.status >= 200 && r.status < 300;
  const tentativas = e.tentativas + 1;
  const desistir = !ok && tentativas > ESPERAS_MIN.length;
  await query(`UPDATE webhook_entregas SET tentativas = $2, resposta_status = $3, erro = $4,
      situacao = CASE WHEN $5 THEN 'entregue' WHEN $6 THEN 'erro' ELSE 'pendente' END,
      entregue_em = CASE WHEN $5 THEN now() END,
      proxima_tentativa = now() + make_interval(mins => $7) WHERE id = $1`,
  [e.id, tentativas, r.status, ok ? null : r.erro || `HTTP ${r.status}`, ok, desistir, ESPERAS_MIN[Math.min(tentativas - 1, ESPERAS_MIN.length - 1)]]);
  await query(`UPDATE webhooks SET falhas_seguidas = CASE WHEN $2 THEN 0 ELSE falhas_seguidas + 1 END, ultimo_erro = $3 WHERE id = $1`,
    [w.id, ok, ok ? null : r.erro || `HTTP ${r.status}`]);
}

export async function rodadaWebhooks({ limite = 50 } = {}) {
  const contas = (await banco().query('SELECT id FROM contas WHERE ativo ORDER BY id')).rows;
  let feitas = 0;
  for (const c of contas) {
    await comConta(c.id, async () => {
      const fila = await linhas(`SELECT * FROM webhook_entregas WHERE situacao = 'pendente' AND proxima_tentativa <= now() ORDER BY id LIMIT $1`, [limite]);
      for (const e of fila) { await entregar(e); feitas++; }
    }).catch((e) => console.error(`Webhooks (conta ${c.id}):`, e.message));
  }
  return feitas;
}
let timer = null;
export function iniciarWebhooks() {
  if (timer || process.env.MONITOR === '0') return;
  timer = setInterval(() => rodadaWebhooks().catch((e) => console.error('Webhooks:', e.message)), 30000);
  timer.unref();
}

// ---------- rotas (só o responsável) ----------
const apresentar = (w) => ({ id: w.id, url: w.url, eventos: w.eventos, ativo: w.ativo, falhas_seguidas: w.falhas_seguidas, ultimo_erro: w.ultimo_erro, criado_em: w.criado_em });
function eventosDe(lista) {
  if (!Array.isArray(lista) || !lista.length) falha(400, `eventos: lista com um ou mais de: ${EVENTOS.join(', ')}.`);
  if (!lista.every((e) => EVENTOS.includes(e))) falha(400, `Evento desconhecido (use: ${EVENTOS.join(', ')}).`);
  return [...new Set(lista)];
}

export async function rotasWebhooks(req, caminho, corpo, u) {
  if (!caminho.startsWith('/api/webhooks')) return null;
  if (u.papel !== 'dono') falha(403, 'Só o responsável pelo escritório configura webhooks.');
  const m = req.method;
  let r;
  if (caminho === '/api/webhooks' && m === 'GET') return [200, { webhooks: (await linhas('SELECT * FROM webhooks ORDER BY id')).map(apresentar), eventos: EVENTOS }];
  if (caminho === '/api/webhooks' && m === 'POST') {
    const url = validarUrl(corpo.url);
    const eventos = eventosDe(corpo.eventos);
    if (Number((await linha('SELECT count(*) AS n FROM webhooks')).n) >= 10) falha(409, 'Limite de 10 webhooks por escritório.');
    const segredo = `whsec_${crypto.randomBytes(24).toString('base64url')}`;
    const w = await linha('INSERT INTO webhooks (url, eventos, segredo_cifrado, criado_por) VALUES ($1, $2, $3, $4) RETURNING *', [url, eventos, cifrar(segredo), u.id]);
    return [201, { webhook: apresentar(w), segredo, aviso: 'Guarde o segredo agora: ele assina cada aviso e não aparece de novo.' }];
  }
  if ((r = caminho.match(/^\/api\/webhooks\/(\d+)$/))) {
    const id = Number(r[1]);
    if (m === 'PATCH') {
      const atual = await linha('SELECT * FROM webhooks WHERE id = $1', [id]);
      if (!atual) falha(404, 'Webhook não encontrado.');
      const w = await linha('UPDATE webhooks SET url = $2, eventos = $3, ativo = $4, falhas_seguidas = CASE WHEN $4 THEN 0 ELSE falhas_seguidas END WHERE id = $1 RETURNING *',
        [id, corpo.url === undefined ? atual.url : validarUrl(corpo.url), corpo.eventos === undefined ? atual.eventos : eventosDe(corpo.eventos), booleano(corpo.ativo, atual.ativo)]);
      return [200, { webhook: apresentar(w) }];
    }
    if (m === 'DELETE') {
      if (!(await query('DELETE FROM webhooks WHERE id = $1', [id])).rowCount) falha(404, 'Webhook não encontrado.');
      return [200, { ok: true }];
    }
  }
  if ((r = caminho.match(/^\/api\/webhooks\/(\d+)\/testar$/)) && m === 'POST') {
    const w = await linha('SELECT id FROM webhooks WHERE id = $1', [Number(r[1])]);
    if (!w) falha(404, 'Webhook não encontrado.');
    const e = await linha(`INSERT INTO webhook_entregas (webhook_id, evento, dados) VALUES ($1, 'teste', $2) RETURNING *`, [w.id, JSON.stringify({ mensagem: 'Teste do webhook do Rito.' })]);
    await entregar(e);
    return [200, { entrega: await linha('SELECT id, situacao, resposta_status, erro FROM webhook_entregas WHERE id = $1', [e.id]) }];
  }
  if ((r = caminho.match(/^\/api\/webhooks\/(\d+)\/entregas$/)) && m === 'GET') {
    return [200, { entregas: await linhas(`SELECT id, evento, situacao, tentativas, resposta_status, erro, criado_em, entregue_em, proxima_tentativa
      FROM webhook_entregas WHERE webhook_id = $1 ORDER BY id DESC LIMIT 100`, [Number(r[1])]) }];
  }
  if ((r = caminho.match(/^\/api\/webhooks\/entregas\/(\d+)\/reenviar$/)) && m === 'POST') {
    const e = await linha(`UPDATE webhook_entregas SET situacao = 'pendente', tentativas = 0, proxima_tentativa = now() WHERE id = $1 RETURNING *`, [Number(r[1])]);
    if (!e) falha(404, 'Entrega não encontrada.');
    await entregar(e);
    return [200, { entrega: await linha('SELECT id, situacao, resposta_status, erro FROM webhook_entregas WHERE id = $1', [e.id]) }];
  }
  return null;
}
export { ipInterno };

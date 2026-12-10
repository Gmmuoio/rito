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
import { cifrar, decifrar, CONTEXTO } from './segredos.js';

export const EVENTOS = ['processo.movimentacao_nova', 'processo.nao_encontrado', 'intimacao.nova', 'cliente.novo_processo'];
const ESPERAS_MIN = [1, 5, 30, 120, 720];

// ---------- endereço permitido ----------
const permitirLocal = () => process.env.WEBHOOK_PERMITIR_LOCAL === '1'; // só para testes
// endereços que não são da internet pública (IPv4, IPv6, IPv4 mapeado em IPv6 inclusive na forma hexadecimal)
const BLOQUEADOS = new net.BlockList();
for (const [rede, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]]) BLOQUEADOS.addSubnet(rede, bits, 'ipv4');
for (const [rede, bits] of [['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['64:ff9b::', 96], ['2002::', 16], ['ff00::', 8]]) BLOQUEADOS.addSubnet(rede, bits, 'ipv6');
function ipInterno(bruto) {
  const ip = String(bruto || '').replace(/^\[|\]$/g, '').toLowerCase();
  if (net.isIPv4(ip)) return BLOQUEADOS.check(ip, 'ipv4');
  if (!net.isIPv6(ip)) return true; // não é IP: não arrisca
  const mapeado = ip.match(/^(?:0{0,4}:){0,5}:?ffff:(.+)$/);
  if (mapeado) { // ::ffff:127.0.0.1 ou ::ffff:7f00:1
    const r = mapeado[1];
    if (net.isIPv4(r)) return BLOQUEADOS.check(r, 'ipv4');
    const g = r.split(':').map((h) => parseInt(h, 16));
    if (g.length === 2 && g.every((n) => n >= 0 && n <= 0xffff)) return BLOQUEADOS.check(`${g[0] >> 8}.${g[0] & 255}.${g[1] >> 8}.${g[1] & 255}`, 'ipv4');
    return true;
  }
  return BLOQUEADOS.check(ip, 'ipv6');
}
export function validarUrl(bruta) {
  let u;
  try { u = new URL(String(bruta || '')); } catch { falha(400, 'URL inválida.'); }
  const httpOk = process.env.WEBHOOK_PERMITIR_HTTP === '1';
  if (u.protocol !== 'https:' && !(httpOk && u.protocol === 'http:')) falha(400, 'O webhook precisa ser https://.');
  if (u.username || u.password) falha(400, 'Não coloque usuário e senha na URL.');
  const host = u.hostname.replace(/^\[|\]$/g, ''); // IPv6 vem entre colchetes no URL
  if (!permitirLocal() && (host === 'localhost' || host.endsWith('.local') || host.endsWith('.localhost') || (net.isIP(host) && ipInterno(host)))) {
    falha(400, 'Endereço interno não é permitido.');
  }
  if (u.toString().length > 500) falha(400, 'URL longa demais.');
  return u.toString();
}
// confere o IP na hora de conectar (o DNS pode responder outro IP entre a validação e o envio)
const erroInterno = () => Object.assign(new Error('Endereço interno não é permitido.'), { code: 'EINTERNO' });
// respeita opts.all (o Node 20+ pede todos os endereços para escolher IPv4/IPv6) e recusa se QUALQUER um for interno
const lookupSeguro = (host, opts, cb) => dns.lookup(host, { ...opts, all: true }, (e, lista) => {
  if (e) return cb(e);
  if (!permitirLocal() && lista.some((a) => ipInterno(a.address))) return cb(erroInterno());
  return opts.all ? cb(null, lista) : cb(null, lista[0].address, lista[0].family);
});

const PRAZO_TOTAL_MS = 15000;
function postar(url, corpo, cabecalhos) {
  return new Promise((ok) => {
    let feito = false;
    const fim = (r) => { if (!feito) { feito = true; clearTimeout(prazo); ok(r); } };
    const u = new URL(url);
    const mod = u.protocol === 'https:' ? https : http;
    const req = mod.request(u, { method: 'POST', lookup: lookupSeguro, timeout: 10000,
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'Rito-Webhooks/1', 'Content-Length': Buffer.byteLength(corpo), ...cabecalhos } }, (res) => {
      res.resume();
      res.on('end', () => fim({ status: res.statusCode }));
      res.on('aborted', () => fim({ status: null, erro: 'Resposta interrompida.' }));
      res.on('error', (e) => fim({ status: null, erro: e.message.slice(0, 200) }));
    });
    // prazo TOTAL (o timeout do socket só mede silêncio: um servidor que pinga 1 byte a cada 9 s passaria)
    const prazo = setTimeout(() => { req.destroy(new Error(`Sem resposta completa em ${PRAZO_TOTAL_MS / 1000} s.`)); }, PRAZO_TOTAL_MS);
    // IP literal na URL não passa pelo lookup: confere o endereço de fato conectado
    // socket reaproveitado (keep-alive) já vem conectado: o 'connect' não dispara de novo (e o listener acumulava)
    req.on('socket', (s) => {
      const conferirIp = () => { if (!permitirLocal() && ipInterno(s.remoteAddress)) req.destroy(erroInterno()); };
      if (s.connecting) s.once('connect', conferirIp); else conferirIp();
    });
    req.on('timeout', () => req.destroy(new Error('Sem resposta em 10 s.')));
    req.on('error', (e) => fim({ status: null, erro: e.message.slice(0, 200) }));
    req.on('close', () => fim({ status: null, erro: 'Conexão encerrada sem resposta.' }));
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

// grava o resultado de uma entrega (dentro de comConta)
async function registrarEntrega(e, r) {
  const ok = r.status >= 200 && r.status < 300;
  const tentativas = e.tentativas + 1;
  const desistir = !ok && tentativas > ESPERAS_MIN.length;
  const erro = ok ? null : r.erro || `HTTP ${r.status}`;
  await query(`UPDATE webhook_entregas SET tentativas = $2, resposta_status = $3, erro = $4,
      situacao = CASE WHEN $5 THEN 'entregue' WHEN $6 THEN 'erro' ELSE 'pendente' END,
      entregue_em = CASE WHEN $5 THEN now() END,
      proxima_tentativa = now() + make_interval(mins => $7) WHERE id = $1`,
  [e.id, tentativas, r.status, erro, ok, desistir, ESPERAS_MIN[Math.min(tentativas - 1, ESPERAS_MIN.length - 1)]]);
  await query(`UPDATE webhooks SET falhas_seguidas = CASE WHEN $2 THEN 0 ELSE falhas_seguidas + 1 END, ultimo_erro = $3 WHERE id = $1`, [e.webhook_id, ok, erro]);
}

// entrega na hora (botões "testar" e "reenviar": uma só, dentro da requisição)
async function entregar(e) {
  const w = await linha('SELECT * FROM webhooks WHERE id = $1', [e.webhook_id]);
  if (!w || !w.ativo) { await query(`UPDATE webhook_entregas SET situacao = 'erro', erro = 'Webhook desativado.' WHERE id = $1`, [e.id]); return; }
  const segredo = decifrar(w.segredo_cifrado, CONTEXTO.webhook(w.conta_id));
  const corpo = JSON.stringify({ id: e.id, evento: e.evento, criado_em: e.criado_em, dados: e.dados });
  const r = segredo ? await postar(w.url, corpo, { 'X-Rito-Evento': e.evento, 'X-Rito-Entrega': String(e.id), 'X-Rito-Assinatura': assinar(segredo, Math.floor(Date.now() / 1000), corpo) })
    : { status: null, erro: 'Segredo do webhook ilegível (chave mestra trocada?). Crie o webhook de novo.' };
  await registrarEntrega(e, r);
}

// Cada rodada: reserva o lote (a próxima tentativa vai 5 min para frente, então outra rodada não pega o mesmo item),
// solta a conexão do banco, faz os envios HTTP e volta ao banco só para gravar o resultado.
export async function rodadaWebhooks({ limite = 50 } = {}) {
  const contas = (await banco().query('SELECT id FROM contas WHERE ativo ORDER BY id')).rows;
  let feitas = 0;
  for (const c of contas) {
    try {
      const lote = await comConta(c.id, () => linhas(`WITH lote AS (
          SELECT id FROM webhook_entregas WHERE situacao = 'pendente' AND proxima_tentativa <= now() ORDER BY id LIMIT $1 FOR UPDATE SKIP LOCKED)
        UPDATE webhook_entregas e SET proxima_tentativa = now() + interval '5 minutes' FROM lote, webhooks w
        WHERE e.id = lote.id AND w.id = e.webhook_id
        RETURNING e.id, e.webhook_id, e.evento, e.dados, e.criado_em, e.tentativas, w.url, w.ativo, w.segredo_cifrado`, [limite]));
      for (const e of lote) {
        let r;
        if (!e.ativo) r = { status: null, erro: 'Webhook desativado.' };
        else {
          const segredo = decifrar(e.segredo_cifrado, CONTEXTO.webhook(c.id));
          const corpo = JSON.stringify({ id: e.id, evento: e.evento, criado_em: e.criado_em, dados: e.dados });
          r = segredo ? await postar(e.url, corpo, { 'X-Rito-Evento': e.evento, 'X-Rito-Entrega': String(e.id), 'X-Rito-Assinatura': assinar(segredo, Math.floor(Date.now() / 1000), corpo) })
            : { status: null, erro: 'Segredo do webhook ilegível (chave mestra trocada?). Crie o webhook de novo.' };
        }
        await comConta(c.id, () => (e.ativo ? registrarEntrega(e, r)
          : query(`UPDATE webhook_entregas SET situacao = 'erro', erro = 'Webhook desativado.' WHERE id = $1`, [e.id])));
        feitas++;
      }
    } catch (e) { console.error(`Webhooks (conta ${c.id}):`, e.message); }
  }
  return feitas;
}
let timer = null, rodando = false;
export function iniciarWebhooks() {
  if (timer || process.env.MONITOR === '0') return;
  timer = setInterval(() => { // uma rodada por vez
    if (rodando) return;
    rodando = true;
    rodadaWebhooks().catch((e) => console.error('Webhooks:', e.message)).finally(() => { rodando = false; });
  }, 30000);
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
    const w = await linha('INSERT INTO webhooks (url, eventos, segredo_cifrado, criado_por) VALUES ($1, $2, $3, $4) RETURNING *', [url, eventos, cifrar(segredo, CONTEXTO.webhook(u.conta_id)), u.id]);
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

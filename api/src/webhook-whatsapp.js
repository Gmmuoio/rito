// Webhook público do WhatsApp: a Meta ou o gateway do escritório (Evolution, WAHA, Z-API, UAZAPI) avisa aqui cada
// mensagem recebida. Sem login: quem chama prova que é o provedor pelo token da URL (48 hex, um por escritório,
// trocado em Conexões) e, na Meta, também pela assinatura X-Hub-Signature-256 (quando o App Secret está cadastrado).
//
//   GET  /api/publico/webhook-whatsapp/<token>   verificação da Meta (hub.mode=subscribe, hub.verify_token, hub.challenge)
//   POST /api/publico/webhook-whatsapp/<token>   mensagens; responde 200 na hora e trata em seguida
//
// Corpo lido aqui mesmo (cru), porque a assinatura da Meta é sobre os bytes exatos que chegaram.
//
// Gateways: além do token da URL, um segredo por conexão (a URL aparece na tela e em log de proxy; o segredo não):
//   Evolution → cabeçalho x-rito-segredo (cadastrado pelo botão "configurar webhook"); Z-API/UAZAPI → ?s= na URL
//   cadastrada; WAHA → X-Webhook-Hmac (HMAC-SHA512 do corpo) quando a chave HMAC está em Conexões.
//   Conexão que ainda não recebeu nenhum webhook com o segredo continua aceitando sem ele (com aviso no log): o gateway
//   antigo, ou que ignore o cabeçalho, não para de receber. Depois do primeiro com o segredo, sem ele é recusado.
// Limite por IP (antes de tudo) e por escritório: mensagem forjada ou em laço não vira enxurrada de resposta.
import crypto from 'node:crypto';
import { banco, comConta, linha, query } from './db.js';
import { GATEWAYS, PROVEDORES_COM_SEGREDO, CABECALHO_SEGREDO, contextoProvedor, camposDecifrados, lerWebhook, assinaturaMetaValida, hmacWahaValido, segredoIgual } from './wa-provedores.js';
import { receber } from './atendimento.js';
import { excedeu, ipDe } from './auth.js';

const ROTA = /^\/api\/publico\/webhook-whatsapp\/([0-9a-f]{48})$/;
// outros números do escritório (src/wa-numeros.js): cada um com o próprio token
const ROTA_NUMERO = /^\/api\/publico\/webhook-whatsapp-numero\/([0-9a-f]{48})$/;
const LIMITE = 1024 * 1024;
const MAX_MENSAGENS = 50;
// Z-API/UAZAPI são nuvens: vários escritórios chegam do mesmo IP, por isso o limite por IP é largo e o por escritório, menor
const limiteIp = () => Math.max(1, Number(process.env.WA_WEBHOOK_LIMITE_IP) || 1200);
const limiteConta = () => Math.max(1, Number(process.env.WA_WEBHOOK_LIMITE_CONTA) || 300);
const avisados = new Set(); // aviso de "sem segredo" uma vez por escritório e provedor (não enche o log)
const avisarUmaVez = (chave, msg) => { if (!avisados.has(chave)) { avisados.add(chave); console.warn(msg); } };

export const hashDoToken = (token) => crypto.createHash('sha256').update(String(token), 'utf8').digest('hex');

function responder(res, status, corpo, tipo = 'application/json; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': tipo, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(typeof corpo === 'string' ? corpo : JSON.stringify(corpo));
}

async function lerCru(req) {
  const partes = [];
  let tam = 0;
  for await (const p of req) {
    tam += p.length;
    if (tam > LIMITE) return null;
    partes.push(p);
  }
  return Buffer.concat(partes);
}

// escritório e provedor do token (null se o token não vale ou o escritório não usa provedor por webhook)
async function destino(token) {
  const r = (await banco().query(`SELECT w.conta_id FROM wa_webhook_rotas w JOIN contas c ON c.id = w.conta_id
    WHERE w.token_hash = $1 AND c.ativo`, [hashDoToken(token)])).rows[0];
  if (!r) return null;
  const cfg = await comConta(r.conta_id, () => linha('SELECT provedor_ativo, config_provedores, webhook_token FROM wa_conexoes'));
  // o token gravado precisa ser o mesmo (um token antigo fica sem efeito assim que é trocado)
  if (!cfg?.webhook_token || cfg.webhook_token.length !== token.length || !crypto.timingSafeEqual(Buffer.from(cfg.webhook_token), Buffer.from(token))) return null;
  if (!GATEWAYS.includes(cfg.provedor_ativo)) return { contaId: r.conta_id, prov: null };
  return { contaId: r.conta_id, prov: cfg.provedor_ativo, campos: camposDecifrados(cfg.config_provedores?.[cfg.provedor_ativo], contextoProvedor(r.conta_id, cfg.provedor_ativo)) };
}

// Gateway: confere o segredo da conexão. Devolve null se aceita, ou o motivo da recusa.
async function recusaDoGateway(d, req, url, bruto) {
  const c = d.campos || {};
  const quem = `conta=${d.contaId} ${d.prov}`;
  if (d.prov === 'waha') {
    if (c.hmacKey) return hmacWahaValido(c.hmacKey, bruto, req.headers['x-webhook-hmac']) ? null : 'HMAC do WAHA inválido';
    avisarUmaVez(`${d.contaId}:waha`, `[aviso] webhook WhatsApp ${quem} sem chave HMAC: protegido só pelo token da URL (cadastre a chave HMAC em Conexões).`);
    return null;
  }
  if (!PROVEDORES_COM_SEGREDO.includes(d.prov)) return null;
  const recebido = String(req.headers[CABECALHO_SEGREDO] || url.searchParams.get('s') || '');
  if (!c.webhookSegredo) {
    avisarUmaVez(`${d.contaId}:${d.prov}`, `[aviso] webhook WhatsApp ${quem} sem segredo: protegido só pelo token da URL (use "configurar webhook" em Conexões).`);
    return null;
  }
  if (recebido) {
    if (!segredoIgual(c.webhookSegredo, recebido)) return 'segredo do webhook inválido';
    // primeiro com o segredo: daqui em diante, sem ele não entra
    if (!c.webhookSegredo_ok && !d.numeroId) {
      await comConta(d.contaId, () => query(`UPDATE wa_conexoes SET config_provedores = jsonb_set(config_provedores, ARRAY[$1::text, 'webhookSegredo_ok'], 'true'::jsonb)
        WHERE config_provedores ? $1::text`, [d.prov]));
    }
    return null;
  }
  if (c.webhookSegredo_ok) return 'sem o segredo do webhook';
  avisarUmaVez(`${d.contaId}:${d.prov}:pendente`, `[aviso] webhook WhatsApp ${quem}: o gateway ainda não mandou o segredo cadastrado; aceito só pelo token da URL até o primeiro com segredo.`);
  return null;
}

// Devolve true se tratou a requisição (a rota é deste módulo).
export async function rotaWebhookWhatsapp(req, res, caminho, url) {
  const mn = ROTA_NUMERO.exec(caminho);
  const m = mn || ROTA.exec(caminho);
  if (!m) {
    if (caminho.startsWith('/api/publico/webhook-whatsapp')) { responder(res, 404, { erro: 'Rota não encontrada.' }); return true; }
    return false;
  }
  if (req.method !== 'GET' && req.method !== 'POST') { responder(res, 405, { erro: 'Método não permitido.' }); return true; }
  // antes do banco: quem martela a rota (token chutado, laço) não custa consulta
  if (excedeu(`wa-webhook:ip:${ipDe(req)}`, limiteIp(), 1)) { req.resume(); responder(res, 429, { erro: 'Muitas requisições.' }); return true; }
  const d = mn ? await (await import('./wa-numeros.js')).destinoDoNumero(m[1]) : await destino(m[1]);
  if (!d) { req.resume(); responder(res, 404, { erro: 'Rota não encontrada.' }); return true; }
  if (excedeu(`wa-webhook:conta:${d.contaId}`, limiteConta(), 1)) { req.resume(); responder(res, 429, { erro: 'Muitas requisições.' }); return true; }

  if (req.method === 'GET') {
    // verificação da Meta: devolve o desafio se o verify token bate (quando cadastrado)
    const q = url.searchParams;
    const esperado = d.campos?.verifyToken;
    // sem verify token cadastrado, nenhuma verificação passa (antes, qualquer desafio era aceito)
    if (d.prov === 'meta' && esperado && q.get('hub.mode') === 'subscribe' && q.get('hub.challenge') && q.get('hub.verify_token') === esperado) {
      responder(res, 200, String(q.get('hub.challenge')).slice(0, 200), 'text/plain; charset=utf-8');
    } else responder(res, 403, { erro: 'Verificação recusada.' });
    return true;
  }

  const bruto = await lerCru(req);
  if (!bruto) { responder(res, 413, { erro: 'Conteúdo grande demais.' }); return true; }
  if (!d.prov) { responder(res, 409, { erro: 'O WhatsApp deste escritório não está num provedor por webhook (veja Conexões).' }); return true; }
  // Meta: a assinatura com o App Secret é obrigatória (sem ela, quem soubesse a URL injetaria mensagem falsa e faria a IA responder)
  if (d.prov === 'meta' && !assinaturaMetaValida(d.campos.appSecret, bruto, req.headers['x-hub-signature-256'])) {
    console.warn(`[recusa] POST /api/publico/webhook-whatsapp/… 401 conta=${d.contaId} ${d.campos.appSecret ? 'assinatura da Meta inválida' : 'App Secret da Meta não cadastrado'}`);
    responder(res, 401, { erro: 'Assinatura inválida.' });
    return true;
  }
  if (d.prov !== 'meta') {
    const recusa = await recusaDoGateway(d, req, url, bruto);
    if (recusa) {
      console.warn(`[recusa] POST /api/publico/webhook-whatsapp/… 401 conta=${d.contaId} ${d.prov}: ${recusa}`);
      responder(res, 401, { erro: 'Assinatura inválida.' });
      return true;
    }
  }
  let corpo;
  try { corpo = JSON.parse(bruto.toString('utf8') || '{}'); } catch { responder(res, 400, { erro: 'JSON inválido.' }); return true; }
  const mensagens = lerWebhook(d.prov, corpo).slice(0, MAX_MENSAGENS);
  // o provedor quer o 200 logo (a Meta reenvia se demorar); o atendimento (IA, resposta) segue depois
  responder(res, 200, { ok: true, recebidas: mensagens.length });
  for (const msg of mensagens) {
    await receber(d.contaId, msg, { numeroId: d.numeroId ?? null }).catch((e) => console.error(`WhatsApp (webhook ${d.prov}, conta ${d.contaId}):`, e.message));
  }
  return true;
}

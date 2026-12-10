// Provedores de WhatsApp por HTTP: API oficial da Meta (Cloud API) e gateways (Evolution, WAHA, Z-API, UAZAPI).
// Cada escritório escolhe o seu na tela de Conexões (src/rotas-conexoes.js); src/whatsapp.js chama daqui para
// enviar, ver a situação e pegar o QR, e o webhook público (lerWebhook) traduz o que cada um manda para o formato
// do Rito: { jid, numero, nome, texto, waId }.
//
// Segurança:
//  - a URL do gateway é do escritório: a conexão passa pela mesma trava dos webhooks (nada de IP interno, conferido na
//    hora de conectar). Gateway na mesma máquina (localhost) só com WA_GATEWAY_PERMITIR_LOCAL=1 no .env;
//  - resposta limitada a 2 MB e prazo total de 15 s;
//  - credenciais chegam já decifradas só aqui e nunca vão para log nem para a resposta da API.
import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import crypto from 'node:crypto';
import { ipInterno } from './webhooks.js';
import { decifrar, CONTEXTO } from './segredos.js';
export const contextoProvedor = (contaId, provedor) => CONTEXTO.waProvedor(contaId, provedor);

export const GATEWAYS = ['meta', 'evolution', 'waha', 'zapi', 'uazapi'];
const NOMES = { meta: 'API oficial da Meta', evolution: 'Evolution API', waha: 'WAHA', zapi: 'Z-API', uazapi: 'UAZAPI' };

const modoTeste = () => process.env.NODE_ENV !== 'production' && process.env.WA_PROVEDORES_TESTE === '1';
// Gateway na mesma máquina: WA_GATEWAY_PERMITIR_LOCAL=1 libera SÓ o loopback (127.0.0.0/8, ::1). Outro endereço interno
// (rede do servidor, 169.254.169.254 do provedor de nuvem...) continua bloqueado, a menos que esteja em
// WA_GATEWAY_LOCAIS=ip:porta,ip:porta (lista exata). Antes, o flag desligava a trava inteira, para todos os escritórios.
const loopback = (ip) => /^(::ffff:)?127\./.test(ip) || ip === '::1';
const locaisLiberados = () => new Set(String(process.env.WA_GATEWAY_LOCAIS || '').split(',').map((x) => x.trim()).filter(Boolean));
// WA_GATEWAY_PORTAS_LOCAIS=8080,3000: com o loopback liberado, só estas portas (sem a lista, qualquer porta da máquina,
// inclusive banco e a própria API, ficava ao alcance de qualquer escritório; o aviso abaixo sai uma vez no log)
const portasLocais = () => new Set(String(process.env.WA_GATEWAY_PORTAS_LOCAIS || '').split(',').map((x) => Number(x.trim())).filter((n) => n > 0));
let avisouPortas = false;
function enderecoLiberado(ip, porta) {
  if (modoTeste()) return true;
  if (process.env.WA_GATEWAY_PERMITIR_LOCAL === '1' && loopback(ip)) {
    const portas = portasLocais();
    if (portas.size) return portas.has(Number(porta));
    if (!avisouPortas) { avisouPortas = true; console.warn('[whatsapp] WA_GATEWAY_PERMITIR_LOCAL=1 sem WA_GATEWAY_PORTAS_LOCAIS: qualquer porta da máquina fica ao alcance dos escritórios. Liste a porta do gateway.'); }
    return true;
  }
  const ipLimpo = String(ip).replace(/^::ffff:/, '');
  const lista = locaisLiberados();
  return lista.has(`${ipLimpo}:${porta}`) || lista.has(`[${ipLimpo}]:${porta}`);
}
const algumLocalLiberado = () => modoTeste() || process.env.WA_GATEWAY_PERMITIR_LOCAL === '1' || locaisLiberados().size > 0;
// interno e não liberado: recusa
const bloqueado = (ip, porta) => ipInterno(ip) && !enderecoLiberado(ip, porta);
// endereços fixos (Meta e Z-API); trocados só em teste, para o provedor simulado
const META_URL = () => (modoTeste() && process.env.WA_META_URL) || 'https://graph.facebook.com';
const META_VERSAO = () => (/^v\d{1,3}\.\d$/.test(process.env.WA_META_VERSAO || '') ? process.env.WA_META_VERSAO : 'v23.0');
const ZAPI_URL = () => (modoTeste() && process.env.WA_ZAPI_URL) || 'https://api.z-api.io';

export class ErroProvedor extends Error {
  constructor(msg, status = 502) { super(msg); this.status = status; }
}

// campos guardados (cifrados ou não) → valores para usar agora
export function camposDecifrados(salvo = {}, contexto) {
  const out = {};
  for (const [k, v] of Object.entries(salvo || {})) {
    if (k.endsWith('_fim')) continue;
    if (k.endsWith('_cifrado')) { try { out[k.slice(0, -8)] = decifrar(v, contexto); } catch { /* chave trocada: fica sem o campo */ } } else out[k] = v;
  }
  return out;
}

// ---------- HTTP com trava de endereço interno ----------
const erroInterno = () => Object.assign(new Error('Endereço interno não é permitido.'), { code: 'EINTERNO' });
const lookupSeguro = (host, opts, cb) => dns.lookup(host, { ...opts, all: true }, (e, lista) => {
  if (e) return cb(e);
  // a porta só é conferida na conexão; aqui basta que o IP possa ser liberado por alguma regra
  // sem nenhuma exceção configurada, IP interno já é recusado aqui; com exceção, quem decide é a conferência na
  // conexão (IP E porta de fato conectados: bloqueado()), que pega também o rebinding de DNS
  if (!algumLocalLiberado() && lista.some((a) => ipInterno(a.address))) return cb(erroInterno());
  return opts.all ? cb(null, lista) : cb(null, lista[0].address, lista[0].family);
});
const LIMITE_RESPOSTA = 2 * 1024 * 1024;
const PRAZO_MS = 15000;

const MSG_HTTPS = 'O endereço do provedor precisa ser https:// (http:// só para gateway na mesma máquina ou liberado em WA_GATEWAY_LOCAIS).';
export function requisitar(url, { method = 'GET', headers = {}, corpo, prazoMs = PRAZO_MS } = {}) {
  const u = new URL(url);
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && algumLocalLiberado())) {
    return Promise.reject(new ErroProvedor(MSG_HTTPS, 400));
  }
  // http: só chega ao IP liberado (loopback com WA_GATEWAY_PERMITIR_LOCAL ou a lista exata); host externo, mesmo com o
  // flag ligado, continua exigindo https (a chave do gateway e as mensagens não passam em texto claro pela internet)
  const soLiberado = u.protocol === 'http:';
  // Buffer = corpo pronto (multipart do upload de mídia da Meta, com o Content-Type nos headers)
  const dados = corpo === undefined ? null : Buffer.isBuffer(corpo) ? corpo : Buffer.from(typeof corpo === 'string' ? corpo : JSON.stringify(corpo));
  return new Promise((ok, erro) => {
    let feito = false;
    const fim = (fn, v) => { if (!feito) { feito = true; clearTimeout(prazo); fn(v); } };
    const req = (u.protocol === 'https:' ? https : http).request(u, {
      method, lookup: lookupSeguro, timeout: 10000,
      headers: { Accept: 'application/json', 'User-Agent': 'Rito-WhatsApp/1', ...(dados ? { 'Content-Type': 'application/json', 'Content-Length': dados.length } : {}), ...headers },
    }, (res) => {
      const partes = [];
      let tam = 0;
      res.on('data', (p) => { tam += p.length; if (tam > LIMITE_RESPOSTA) { req.destroy(new ErroProvedor('Resposta do provedor grande demais.')); return; } partes.push(p); });
      res.on('end', () => {
        const texto = Buffer.concat(partes).toString('utf8');
        let json = null;
        try { json = texto ? JSON.parse(texto) : null; } catch { /* nem todo provedor responde JSON */ }
        fim(ok, { status: res.statusCode, json, texto, tipo: String(res.headers['content-type'] || ''), bruto: Buffer.concat(partes) });
      });
      res.on('aborted', () => fim(erro, new ErroProvedor('O provedor cortou a resposta.')));
      res.on('error', () => fim(erro, new ErroProvedor('O provedor cortou a resposta.')));
    });
    const prazo = setTimeout(() => req.destroy(new ErroProvedor('O provedor não respondeu a tempo.', 504)), prazoMs);
    // socket reaproveitado (keep-alive) já vem conectado: o 'connect' não dispara de novo (e o listener acumulava)
    req.on('socket', (s) => {
      const conferirIp = () => {
        if (bloqueado(s.remoteAddress, s.remotePort)) req.destroy(erroInterno());
        else if (soLiberado && !enderecoLiberado(s.remoteAddress, s.remotePort)) req.destroy(Object.assign(new ErroProvedor(MSG_HTTPS, 400), { code: 'EHTTP' }));
      };
      if (s.connecting) s.once('connect', conferirIp); else conferirIp();
    });
    req.on('timeout', () => req.destroy(new ErroProvedor('O provedor não respondeu a tempo.', 504)));
    req.on('error', (e) => fim(erro, e instanceof ErroProvedor ? e : new ErroProvedor(e.code === 'EINTERNO'
      ? 'O endereço do provedor aponta para a rede interna (use WA_GATEWAY_PERMITIR_LOCAL=1 se o gateway roda na mesma máquina).'
      : 'Sem conexão com o provedor.', e.code === 'EINTERNO' ? 400 : 502)));
    req.on('close', () => fim(erro, new ErroProvedor('A conexão com o provedor caiu.')));
    req.end(dados || undefined);
  });
}

// erro HTTP do provedor → mensagem que o escritório entende (sem repetir o corpo, que pode ecoar a chave)
function conferir(prov, r) {
  if (r.status >= 200 && r.status < 300) return r;
  if (r.status === 401 || r.status === 403) throw new ErroProvedor(`${NOMES[prov]} recusou a credencial (confira token/chave na tela de Conexões).`, 502);
  if (r.status === 404) throw new ErroProvedor(`${NOMES[prov]} não encontrou a instância/sessão (confira o nome e a URL).`, 502);
  const msg = String(r.json?.error?.message || r.json?.message || r.json?.error || '').slice(0, 160);
  throw new ErroProvedor(`${NOMES[prov]} respondeu HTTP ${r.status}${msg && typeof msg === 'string' ? `: ${msg}` : ''}.`, r.status === 429 ? 429 : 502);
}

const base = (cfg) => String(cfg.url || '').replace(/\/+$/, '');
const enc = encodeURIComponent;
const soDigitos = (s) => String(s || '').replace(/\D/g, '');
const pngDataUrl = (v) => (!v ? null : String(v).startsWith('data:image') ? String(v) : /^[A-Za-z0-9+/=\s]{200,}$/.test(String(v)) ? `data:image/png;base64,${String(v).replace(/\s/g, '')}` : null);

// ---------- envio ----------
// numero: só dígitos com DDI (5511987654321). Devolve { wa_id }.
export async function enviar(prov, cfg, numero, texto) {
  const n = soDigitos(numero);
  if (!n) throw new ErroProvedor('Número de destino inválido.', 400);
  let r;
  if (prov === 'meta') {
    r = conferir(prov, await requisitar(`${META_URL()}/${META_VERSAO()}/${enc(cfg.phoneNumberId)}/messages`, {
      method: 'POST', headers: { Authorization: `Bearer ${cfg.token}` },
      corpo: { messaging_product: 'whatsapp', recipient_type: 'individual', to: n, type: 'text', text: { preview_url: false, body: texto } },
    }));
    return { wa_id: r.json?.messages?.[0]?.id || null };
  }
  if (prov === 'evolution') {
    r = conferir(prov, await requisitar(`${base(cfg)}/message/sendText/${enc(cfg.instancia)}`, {
      method: 'POST', headers: { apikey: cfg.apiKey }, corpo: { number: n, text: texto },
    }));
    return { wa_id: r.json?.key?.id || null };
  }
  if (prov === 'waha') {
    r = conferir(prov, await requisitar(`${base(cfg)}/api/sendText`, {
      method: 'POST', headers: cfg.apiKey ? { 'X-Api-Key': cfg.apiKey } : {}, corpo: { session: cfg.session || 'default', chatId: `${n}@c.us`, text: texto },
    }));
    const id = r.json?.id;
    return { wa_id: (typeof id === 'string' ? id : id?._serialized || id?.id) || null };
  }
  if (prov === 'zapi') {
    r = conferir(prov, await requisitar(`${ZAPI_URL()}/instances/${enc(cfg.instancia)}/token/${enc(cfg.token)}/send-text`, {
      method: 'POST', headers: cfg.clientToken ? { 'Client-Token': cfg.clientToken } : {}, corpo: { phone: n, message: texto },
    }));
    return { wa_id: r.json?.messageId || r.json?.id || null };
  }
  if (prov === 'uazapi') {
    r = conferir(prov, await requisitar(`${base(cfg)}/send/text`, { method: 'POST', headers: { token: cfg.token }, corpo: { number: n, text: texto } }));
    return { wa_id: r.json?.messageid || r.json?.id || r.json?.key?.id || null };
  }
  throw new ErroProvedor('Provedor desconhecido.', 400);
}

// ---------- envio de mídia ----------
// midia: { tipo: imagem|video|audio|documento, mime, nome, buf, legenda, voz }. Voz = áudio OGG/Opus gravado na hora.
// Formatos conferidos na documentação de cada provedor (Meta: upload + id; gateways: base64). Prazo maior (arquivo grande).
const PRAZO_MIDIA_MS = 60000;
const voz = (m) => !!m.voz && m.mime.startsWith('audio/ogg');
const b64 = (m) => m.buf.toString('base64');
const dataUrl = (m) => `data:${m.mime.split(';')[0]};base64,${b64(m)}`;

function multipart(campos, arquivo) {
  const fronteira = `----rito${crypto.randomBytes(12).toString('hex')}`;
  const partes = [];
  for (const [k, v] of Object.entries(campos)) partes.push(Buffer.from(`--${fronteira}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  partes.push(Buffer.from(`--${fronteira}\r\nContent-Disposition: form-data; name="file"; filename="${arquivo.nome.replace(/["\r\n]/g, '')}"\r\nContent-Type: ${arquivo.mime.split(';')[0]}\r\n\r\n`));
  partes.push(arquivo.buf, Buffer.from(`\r\n--${fronteira}--\r\n`));
  return { corpo: Buffer.concat(partes), tipo: `multipart/form-data; boundary=${fronteira}` };
}

export async function enviarMidia(prov, cfg, numero, m) {
  const n = soDigitos(numero);
  if (!n) throw new ErroProvedor('Número de destino inválido.', 400);
  const legenda = m.legenda || undefined;
  let r;
  if (prov === 'meta') {
    // 1) sobe o arquivo; 2) manda a mensagem com o id
    const mp = multipart({ messaging_product: 'whatsapp', type: m.mime.split(';')[0] }, m);
    r = conferir(prov, await requisitar(`${META_URL()}/${META_VERSAO()}/${enc(cfg.phoneNumberId)}/media`, {
      method: 'POST', headers: { Authorization: `Bearer ${cfg.token}`, 'Content-Type': mp.tipo, 'Content-Length': mp.corpo.length }, corpo: mp.corpo, prazoMs: PRAZO_MIDIA_MS }));
    const id = r.json?.id;
    if (!id) throw new ErroProvedor('A Meta não devolveu o id do arquivo enviado.');
    const tipo = { imagem: 'image', video: 'video', audio: 'audio', documento: 'document' }[m.tipo];
    const objeto = m.tipo === 'audio' ? { id, ...(voz(m) ? { voice: true } : {}) } : m.tipo === 'documento' ? { id, caption: legenda, filename: m.nome } : { id, caption: legenda };
    r = conferir(prov, await requisitar(`${META_URL()}/${META_VERSAO()}/${enc(cfg.phoneNumberId)}/messages`, {
      method: 'POST', headers: { Authorization: `Bearer ${cfg.token}` },
      corpo: { messaging_product: 'whatsapp', recipient_type: 'individual', to: n, type: tipo, [tipo]: objeto } }));
    return { wa_id: r.json?.messages?.[0]?.id || null };
  }
  if (prov === 'evolution') {
    // voz: endpoint próprio (manda como PTT); o resto: sendMedia com base64 puro
    r = m.tipo === 'audio' && voz(m)
      ? conferir(prov, await requisitar(`${base(cfg)}/message/sendWhatsAppAudio/${enc(cfg.instancia)}`, {
        method: 'POST', headers: { apikey: cfg.apiKey }, corpo: { number: n, audio: b64(m) }, prazoMs: PRAZO_MIDIA_MS }))
      : conferir(prov, await requisitar(`${base(cfg)}/message/sendMedia/${enc(cfg.instancia)}`, {
        method: 'POST', headers: { apikey: cfg.apiKey }, prazoMs: PRAZO_MIDIA_MS,
        corpo: { number: n, mediatype: { imagem: 'image', video: 'video', audio: 'audio', documento: 'document' }[m.tipo], mimetype: m.mime.split(';')[0], caption: legenda, fileName: m.nome, media: b64(m) } }));
    return { wa_id: r.json?.key?.id || null };
  }
  if (prov === 'waha') {
    const rota = m.tipo === 'imagem' ? 'sendImage' : m.tipo === 'video' ? 'sendVideo' : m.tipo === 'audio' && voz(m) ? 'sendVoice' : 'sendFile';
    r = conferir(prov, await requisitar(`${base(cfg)}/api/${rota}`, {
      method: 'POST', headers: cfg.apiKey ? { 'X-Api-Key': cfg.apiKey } : {}, prazoMs: PRAZO_MIDIA_MS,
      corpo: { session: cfg.session || 'default', chatId: `${n}@c.us`, file: { mimetype: m.mime, filename: m.nome, data: b64(m) }, ...(rota === 'sendVoice' ? {} : { caption: legenda }) } }));
    const id = r.json?.id;
    return { wa_id: (typeof id === 'string' ? id : id?._serialized || id?.id) || null };
  }
  if (prov === 'zapi') {
    const ext = (m.nome.match(/\.([a-z0-9]{1,5})$/i) || [])[1]?.toLowerCase() || 'pdf';
    const rota = m.tipo === 'imagem' ? 'send-image' : m.tipo === 'video' ? 'send-video' : m.tipo === 'audio' ? 'send-audio' : `send-document/${enc(ext)}`;
    const corpo = m.tipo === 'imagem' ? { phone: n, image: dataUrl(m), caption: legenda } : m.tipo === 'video' ? { phone: n, video: dataUrl(m), caption: legenda }
      : m.tipo === 'audio' ? { phone: n, audio: dataUrl(m) } : { phone: n, document: dataUrl(m), fileName: m.nome, caption: legenda };
    r = conferir(prov, await requisitar(`${ZAPI_URL()}/instances/${enc(cfg.instancia)}/token/${enc(cfg.token)}/${rota}`, {
      method: 'POST', headers: cfg.clientToken ? { 'Client-Token': cfg.clientToken } : {}, corpo, prazoMs: PRAZO_MIDIA_MS }));
    return { wa_id: r.json?.messageId || r.json?.id || null };
  }
  if (prov === 'uazapi') {
    const type = m.tipo === 'imagem' ? 'image' : m.tipo === 'video' ? 'video' : m.tipo === 'audio' ? (voz(m) ? 'ptt' : 'audio') : 'document';
    r = conferir(prov, await requisitar(`${base(cfg)}/send/media`, {
      method: 'POST', headers: { token: cfg.token }, prazoMs: PRAZO_MIDIA_MS,
      corpo: { number: n, type, file: dataUrl(m), mimetype: m.mime.split(';')[0], text: legenda, ...(type === 'document' ? { docName: m.nome } : {}) } }));
    return { wa_id: r.json?.messageid || r.json?.id || r.json?.key?.id || null };
  }
  throw new ErroProvedor('Provedor desconhecido.', 400);
}

// ---------- situação da conexão ----------
// { conectado, numero?, nome?, detalhe? }
export async function situacao(prov, cfg) {
  if (prov === 'meta') {
    const r = conferir(prov, await requisitar(`${META_URL()}/${META_VERSAO()}/${enc(cfg.phoneNumberId)}?fields=display_phone_number,verified_name`, {
      headers: { Authorization: `Bearer ${cfg.token}` } }));
    return { conectado: true, numero: soDigitos(r.json?.display_phone_number) || null, nome: r.json?.verified_name || null };
  }
  if (prov === 'evolution') {
    const r = conferir(prov, await requisitar(`${base(cfg)}/instance/connectionState/${enc(cfg.instancia)}`, { headers: { apikey: cfg.apiKey } }));
    const st = r.json?.instance?.state || r.json?.state;
    return { conectado: st === 'open', detalhe: st || null };
  }
  if (prov === 'waha') {
    const r = conferir(prov, await requisitar(`${base(cfg)}/api/sessions/${enc(cfg.session || 'default')}`, { headers: cfg.apiKey ? { 'X-Api-Key': cfg.apiKey } : {} }));
    const me = r.json?.me;
    return { conectado: r.json?.status === 'WORKING', numero: soDigitos(String(me?.id || '').split('@')[0]) || null, nome: me?.pushName || null, detalhe: r.json?.status || null };
  }
  if (prov === 'zapi') {
    const r = conferir(prov, await requisitar(`${ZAPI_URL()}/instances/${enc(cfg.instancia)}/token/${enc(cfg.token)}/status`, {
      headers: cfg.clientToken ? { 'Client-Token': cfg.clientToken } : {} }));
    return { conectado: r.json?.connected === true, detalhe: r.json?.error || null };
  }
  if (prov === 'uazapi') {
    const r = conferir(prov, await requisitar(`${base(cfg)}/instance/status`, { headers: { token: cfg.token } }));
    const st = r.json?.instance?.status || r.json?.status;
    const conectado = r.json?.status?.connected === true || st === 'connected';
    return { conectado, nome: r.json?.instance?.profileName || null, numero: soDigitos(r.json?.instance?.owner) || null, detalhe: typeof st === 'string' ? st : null };
  }
  throw new ErroProvedor('Provedor desconhecido.', 400);
}

// ---------- QR para parear (gateways; a Meta não usa QR) ----------
// { conectado } ou { qr_png } (data URL) ou { qr_texto } (o painel desenha)
export async function pegarQr(prov, cfg) {
  if (prov === 'meta') throw new ErroProvedor('A API oficial da Meta não usa QR: o número é ligado no painel da Meta.', 409);
  const st = await situacao(prov, cfg).catch(() => null);
  if (st?.conectado) return { conectado: true };
  let r;
  if (prov === 'evolution') {
    r = conferir(prov, await requisitar(`${base(cfg)}/instance/connect/${enc(cfg.instancia)}`, { headers: { apikey: cfg.apiKey } }));
    return { qr_png: pngDataUrl(r.json?.base64), qr_texto: r.json?.code || null };
  }
  if (prov === 'waha') {
    r = conferir(prov, await requisitar(`${base(cfg)}/api/${enc(cfg.session || 'default')}/auth/qr?format=raw`, { headers: cfg.apiKey ? { 'X-Api-Key': cfg.apiKey } : {} }));
    return { qr_png: null, qr_texto: r.json?.value || null };
  }
  if (prov === 'zapi') {
    r = conferir(prov, await requisitar(`${ZAPI_URL()}/instances/${enc(cfg.instancia)}/token/${enc(cfg.token)}/qr-code`, {
      headers: cfg.clientToken ? { 'Client-Token': cfg.clientToken } : {} }));
    const v = r.json?.value;
    return { qr_png: pngDataUrl(v), qr_texto: pngDataUrl(v) ? null : (typeof v === 'string' ? v : null) };
  }
  if (prov === 'uazapi') {
    r = conferir(prov, await requisitar(`${base(cfg)}/instance/connect`, { method: 'POST', headers: { token: cfg.token }, corpo: {} }));
    const q = r.json?.instance?.qrcode || r.json?.qrcode;
    return { qr_png: pngDataUrl(q), qr_texto: pngDataUrl(q) ? null : q || null };
  }
  throw new ErroProvedor('Provedor desconhecido.', 400);
}

// ---------- cadastrar o webhook do Rito no provedor (botão em Conexões) ----------
// Evolution, Z-API e UAZAPI aceitam pela API. WAHA (config da sessão inteira) e Meta (painel do app) ficam com o passo
// a passo na tela, para não sobrescrever configuração que o escritório já tenha lá.
// segredo: só do webhook (não é a credencial do gateway). A Evolution manda de volta no cabeçalho; Z-API e UAZAPI não
// aceitam cabeçalho próprio, então vai na URL (?s=). O webhook público confere em tempo constante.
export const CABECALHO_SEGREDO = 'x-rito-segredo';
export const PROVEDORES_COM_SEGREDO = ['evolution', 'zapi', 'uazapi'];
export async function configurarWebhook(prov, cfg, url, { segredo = null } = {}) {
  const urlComSegredo = segredo ? `${url}${url.includes('?') ? '&' : '?'}s=${enc(segredo)}` : url;
  if (prov === 'evolution') {
    conferir(prov, await requisitar(`${base(cfg)}/webhook/set/${enc(cfg.instancia)}`, { method: 'POST', headers: { apikey: cfg.apiKey },
      corpo: { webhook: { enabled: true, url, headers: segredo ? { [CABECALHO_SEGREDO]: segredo } : {}, byEvents: false, base64: false, events: ['MESSAGES_UPSERT'] } } }));
    return { ok: true };
  }
  if (prov === 'zapi') {
    conferir(prov, await requisitar(`${ZAPI_URL()}/instances/${enc(cfg.instancia)}/token/${enc(cfg.token)}/update-webhook-received`, {
      method: 'PUT', headers: cfg.clientToken ? { 'Client-Token': cfg.clientToken } : {}, corpo: { value: urlComSegredo } }));
    return { ok: true };
  }
  if (prov === 'uazapi') {
    conferir(prov, await requisitar(`${base(cfg)}/webhook`, { method: 'POST', headers: { token: cfg.token },
      corpo: { url: urlComSegredo, events: ['messages'], excludeMessages: ['wasSentByApi'] } }));
    return { ok: true };
  }
  throw new ErroProvedor(prov === 'meta' ? 'Na Meta, cole a URL e o verify token no painel do app (WhatsApp → Configuração → Webhook) e assine o campo "messages".'
    : 'No WAHA, coloque a URL nos webhooks da sessão (evento "message") ou em WHATSAPP_HOOK_URL, com a chave HMAC (hmac.key) igual à cadastrada aqui em Conexões.', 409);
}

// ---------- webhook de entrada ----------
// assinatura da Meta: X-Hub-Signature-256 = "sha256=" + HMAC-SHA256(App Secret, corpo bruto)
export function assinaturaMetaValida(appSecret, bruto, cabecalho) {
  const m = /^sha256=([0-9a-f]{64})$/i.exec(String(cabecalho || ''));
  if (!appSecret || !m) return false;
  const esperado = crypto.createHmac('sha256', appSecret).update(bruto).digest();
  const recebido = Buffer.from(m[1], 'hex');
  return recebido.length === esperado.length && crypto.timingSafeEqual(recebido, esperado);
}

// WAHA com webhooks[].hmac.key: X-Webhook-Hmac = HMAC-SHA512(chave, corpo bruto) em hex
export function hmacWahaValido(chave, bruto, cabecalho) {
  const m = /^([0-9a-f]{128})$/i.exec(String(cabecalho || '').trim());
  if (!chave || !m) return false;
  const esperado = crypto.createHmac('sha512', chave).update(bruto).digest();
  const recebido = Buffer.from(m[1], 'hex');
  return recebido.length === esperado.length && crypto.timingSafeEqual(recebido, esperado);
}

// comparação de segredo em tempo constante (o hash iguala os tamanhos)
export function segredoIgual(esperado, recebido) {
  if (!esperado || !recebido) return false;
  const h = (s) => crypto.createHash('sha256').update(String(s), 'utf8').digest();
  return crypto.timingSafeEqual(h(esperado), h(recebido));
}

const jidDe = (numero) => (numero ? `${numero}@s.whatsapp.net` : null);
const grupo = (id) => /@g\.us$|@broadcast$|@newsletter$/.test(String(id || ''));
const corte = (t) => (typeof t === 'string' && t.trim() ? t.slice(0, 4000) : null);
const semTexto = '(mensagem sem texto: áudio, foto, vídeo ou arquivo)';

// Mensagem do WhatsApp no formato do Baileys (Evolution repassa assim)
function textoBaileys(msg) {
  if (!msg) return null;
  const m = msg.ephemeralMessage?.message || msg.viewOnceMessage?.message || msg.viewOnceMessageV2?.message || msg;
  const t = m.conversation || m.extendedTextMessage?.text || m.imageMessage?.caption || m.videoMessage?.caption || m.documentMessage?.caption;
  if (t) return t;
  if (m.audioMessage || m.imageMessage || m.videoMessage || m.documentMessage || m.stickerMessage) return semTexto;
  return null;
}

// Devolve a lista de mensagens recebidas (só conversa individual, só de quem não é o escritório, só com texto).
export function lerWebhook(prov, corpo) {
  const out = [];
  const add = (numero, nome, texto, waId) => {
    const n = soDigitos(numero);
    const t = corte(texto);
    if (n.length >= 10 && n.length <= 15 && t) out.push({ jid: jidDe(n), numero: n, nome: corte(nome)?.slice(0, 100) || null, texto: t, waId: waId ? String(waId).slice(0, 200) : null });
  };
  if (!corpo || typeof corpo !== 'object') return out;
  if (prov === 'meta') {
    for (const e of Array.isArray(corpo.entry) ? corpo.entry : []) {
      for (const ch of Array.isArray(e?.changes) ? e.changes : []) {
        const v = ch?.value || {};
        const nomes = new Map((Array.isArray(v.contacts) ? v.contacts : []).map((c) => [c?.wa_id, c?.profile?.name]));
        for (const m of Array.isArray(v.messages) ? v.messages : []) {
          const texto = m?.type === 'text' ? m.text?.body : m?.type === 'button' ? m.button?.text
            : m?.type === 'interactive' ? (m.interactive?.button_reply?.title || m.interactive?.list_reply?.title)
              : ['image', 'video', 'document'].includes(m?.type) ? (m[m.type]?.caption || semTexto) : ['audio', 'sticker'].includes(m?.type) ? semTexto : null;
          add(m?.from, nomes.get(m?.from), texto, m?.id);
        }
      }
    }
    return out;
  }
  if (prov === 'evolution') {
    const ev = String(corpo.event || '').toLowerCase().replace(/_/g, '.');
    if (ev !== 'messages.upsert') return out;
    for (const d of Array.isArray(corpo.data) ? corpo.data : [corpo.data]) {
      const k = d?.key || {};
      if (k.fromMe || grupo(k.remoteJid)) continue;
      const jid = String(k.remoteJid || '');
      const numero = jid.endsWith('@s.whatsapp.net') ? jid.split('@')[0].split(':')[0] : String(k.remoteJidAlt || k.senderPn || '').split('@')[0];
      add(numero, d?.pushName, textoBaileys(d?.message), k.id);
    }
    return out;
  }
  if (prov === 'waha') {
    if (corpo.event !== 'message') return out; // "message.any" também traz as enviadas pelo próprio número
    const p = corpo.payload || {};
    if (p.fromMe || grupo(p.from)) return out;
    const from = String(p.from || '');
    const numero = from.endsWith('@c.us') || from.endsWith('@s.whatsapp.net') ? from.split('@')[0] : null;
    add(numero, p._data?.notifyName || p.notifyName, p.body || (p.hasMedia ? semTexto : null), p.id);
    return out;
  }
  if (prov === 'zapi') {
    if (corpo.type && corpo.type !== 'ReceivedCallback') return out;
    if (corpo.fromMe || corpo.isGroup || corpo.isNewsletter || corpo.broadcast) return out;
    const texto = corpo.text?.message || corpo.image?.caption || corpo.video?.caption || corpo.document?.caption
      || (corpo.audio || corpo.image || corpo.video || corpo.document || corpo.sticker ? semTexto : null);
    add(corpo.phone, corpo.senderName || corpo.chatName, texto, corpo.messageId);
    return out;
  }
  if (prov === 'uazapi') {
    const ev = String(corpo.EventType || corpo.event || corpo.type || '').toLowerCase();
    if (ev && ev !== 'messages') return out;
    const m = corpo.message || {};
    if (m.fromMe || m.wasSentByApi || m.isGroup || grupo(m.chatid)) return out;
    const numero = String(m.sender_pn || m.chatid || m.sender || '').split('@')[0];
    const texto = m.text || m.content?.text || (typeof m.content === 'string' ? m.content : null) || (m.mediaType || m.messageType?.includes?.('Media') ? semTexto : null);
    add(numero, m.senderName || corpo.chat?.name, texto, m.messageid || m.id);
    return out;
  }
  return out;
}

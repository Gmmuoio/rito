// Utilidades HTTP: respostas JSON, leitura do corpo, erros com status e validação simples.
import crypto from 'node:crypto';

export class ErroHttp extends Error {
  constructor(status, mensagem, extra = {}) { super(mensagem); this.status = status; this.extra = extra; }
}
export const falha = (status, mensagem, extra) => { throw new ErroHttp(status, mensagem, extra); };

export function cabecalhosSeguranca() {
  const h = {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
    'Cache-Control': 'no-store',
  };
  if (process.env.COOKIE_SECURE === '1') {
    h['Strict-Transport-Security'] = 'max-age=31536000; includeSubDomains';
  }
  return h;
}

export function verificarSetupTokenCadastro(req, corpo) {
  const esperado = String(process.env.RITO_SETUP_TOKEN || '').trim();
  if (!esperado) return;
  const enviado = String(req.headers['x-setup-token'] || corpo?.setup_token || '').trim();
  const a = Buffer.from(esperado, 'utf8');
  const b = Buffer.from(enviado, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    falha(403, 'Código de instalação (RITO_SETUP_TOKEN) obrigatório ou inválido para criar novo escritório.');
  }
}

export function enviar(res, status, corpo, cabecalhos = {}) {
  if (status >= 400 && corpo?.erro) res.motivoRecusa = String(corpo.erro).slice(0, 200); // para o registro (server.js)
  const texto = corpo === undefined ? '' : JSON.stringify(corpo);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    ...cabecalhosSeguranca(),
    ...cabecalhos,
  });
  res.end(texto);
}

const LIMITE_CORPO = 256 * 1024;
export async function lerJson(req, limite = LIMITE_CORPO) {
  if (req.method === 'GET' || req.method === 'HEAD') return {};
  let tamanho = 0;
  const partes = [];
  // passou do limite: lê o resto e joga fora (sem guardar), para responder 413 numa conexão limpa; quem manda
  // muito além disso (16 MB) tem a conexão cortada
  const DESCARTE = 16 * 1024 * 1024;
  for await (const p of req) {
    tamanho += p.length;
    if (tamanho > limite + DESCARTE) { req.destroy(); falha(413, 'Conteúdo grande demais.'); }
    if (tamanho <= limite) partes.push(p);
  }
  if (tamanho > limite) falha(413, 'Conteúdo grande demais.');
  if (!tamanho) return {};
  try {
    const v = JSON.parse(Buffer.concat(partes).toString('utf8'));
    if (!v || typeof v !== 'object' || Array.isArray(v)) falha(400, 'Envie um objeto JSON.');
    return v;
  } catch (e) {
    if (e instanceof ErroHttp) throw e;
    falha(400, 'JSON inválido.');
  }
}

// ---------- validação ----------
export function texto(v, { campo, max = 500, obrigatorio = false } = {}) {
  if (v === undefined || v === null || v === '') {
    if (obrigatorio) falha(400, `Preencha ${campo}.`);
    return null;
  }
  if (typeof v !== 'string') falha(400, `${campo} precisa ser texto.`);
  const t = v.trim();
  if (!t && obrigatorio) falha(400, `Preencha ${campo}.`);
  if (t.length > max) falha(400, `${campo} passa do limite de ${max} caracteres.`);
  return t || null;
}
export function inteiro(v, { campo, min = 1, max = 2147483647, obrigatorio = false } = {}) {
  if (v === undefined || v === null || v === '') {
    if (obrigatorio) falha(400, `Informe ${campo}.`);
    return null;
  }
  const n = typeof v === 'string' && /^-?\d+$/.test(v) ? Number(v) : v;
  if (!Number.isInteger(n) || n < min || n > max) falha(400, `${campo} inválido.`);
  return n;
}
export function opcao(v, opcoes, { campo, padrao = null } = {}) {
  if (v === undefined || v === null || v === '') return padrao;
  if (!opcoes.includes(v)) falha(400, `${campo} inválido (use: ${opcoes.join(', ')}).`);
  return v;
}
export function data(v, { campo, obrigatorio = false } = {}) {
  if (v === undefined || v === null || v === '') {
    if (obrigatorio) falha(400, `Informe ${campo} (AAAA-MM-DD).`);
    return null;
  }
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(`${v}T00:00:00Z`))
    || new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) !== v) falha(400, `${campo} inválida (use AAAA-MM-DD).`);
  return v;
}
export const booleano = (v, padrao = null) => (v === undefined || v === null ? padrao : v === true || v === 'true' || v === 1 || v === '1');

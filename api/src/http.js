// Utilidades HTTP: respostas JSON, leitura do corpo, erros com status e validação simples.

export class ErroHttp extends Error {
  constructor(status, mensagem, extra = {}) { super(mensagem); this.status = status; this.extra = extra; }
}
export const falha = (status, mensagem, extra) => { throw new ErroHttp(status, mensagem, extra); };

export function enviar(res, status, corpo, cabecalhos = {}) {
  const texto = corpo === undefined ? '' : JSON.stringify(corpo);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    ...cabecalhos,
  });
  res.end(texto);
}

const LIMITE_CORPO = 256 * 1024;
export async function lerJson(req, limite = LIMITE_CORPO) {
  if (req.method === 'GET' || req.method === 'HEAD') return {};
  let tamanho = 0;
  const partes = [];
  for await (const p of req) {
    tamanho += p.length;
    if (tamanho > limite) falha(413, 'Conteúdo grande demais.');
    partes.push(p);
  }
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

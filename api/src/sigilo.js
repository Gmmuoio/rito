// Sigilo antes da IA (na linha do Presidio, da Microsoft): antes de o texto sair para um provedor de IA na nuvem, os
// dados pessoais viram marcadores ([CPF_1], [EMAIL_2]...); a resposta volta com os dados no lugar. O provedor nunca
// vê CPF, CNPJ, RG, OAB, e-mail, telefone, CEP, cartão, conta bancária nem chave Pix. O mesmo dado vira sempre o
// mesmo marcador numa chamada, para a IA continuar entendendo que é a mesma pessoa.
//
// Fica de fora de propósito: o número CNJ do processo (público, e as conferências da resposta dependem dele) e datas e
// valores (são o conteúdo que a IA precisa). Nomes de pessoas não são detectados por padrão (sem modelo de linguagem
// aqui): quem chama pode passar `nomes` para ocultar também.
//
// Só por padrão de texto, com dígito verificador onde existe (CPF, CNPJ, cartão): número solto que não confere não é
// tratado como documento. É uma camada de proteção, não uma garantia: o aviso na tela diz isso.

const so = (s) => String(s).replace(/\D/g, '');

export function cpfValido(d) {
  d = so(d);
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
  const dv = (n) => { let s = 0; for (let i = 0; i < n; i++) s += Number(d[i]) * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  return dv(9) === Number(d[9]) && dv(10) === Number(d[10]);
}
export function cnpjValido(d) {
  d = so(d);
  if (d.length !== 14 || /^(\d)\1{13}$/.test(d)) return false;
  const dv = (n) => { const pesos = n === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]; const s = pesos.reduce((a, p, i) => a + p * Number(d[i]), 0); const r = s % 11; return r < 2 ? 0 : 11 - r; };
  return dv(12) === Number(d[12]) && dv(13) === Number(d[13]);
}
const luhn = (d) => { let s = 0; for (let i = 0; i < d.length; i++) { let n = Number(d[d.length - 1 - i]); if (i % 2) { n *= 2; if (n > 9) n -= 9; } s += n; } return s % 10 === 0; };

// número que não encosta em outro dígito (não pega pedaço do número do processo nem de um valor maior)
const N = (corpo) => new RegExp(`(?<![\\d.\\-/])${corpo}(?![\\d]|[.\\-/]\\d)`, 'g');

// ordem importa: o mais específico primeiro (cartão antes de telefone, CNPJ antes de CPF)
const REGRAS = [
  { tipo: 'EMAIL', re: /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g },
  { tipo: 'PIX', re: /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi },
  { tipo: 'CARTAO', re: N('\\d{4}(?:[ -]?\\d{4}){2}[ -]?\\d{1,7}'), aceitar: (m) => { const d = so(m); return d.length >= 13 && d.length <= 19 && luhn(d); } },
  { tipo: 'CNPJ', re: N('\\d{2}\\.?\\d{3}\\.?\\d{3}/?\\d{4}-?\\d{2}'), aceitar: cnpjValido },
  // CPF formatado (com pontos e traço) vale sempre; só dígitos, só se o dígito verificador conferir
  { tipo: 'CPF', re: N('\\d{3}\\.?\\d{3}\\.?\\d{3}-?\\d{2}'), aceitar: (m) => /\d{3}\.\d{3}\.\d{3}-\d{2}/.test(m) || cpfValido(m) },
  { tipo: 'OAB', re: /\bOAB\s*(?:\/\s*)?[A-Z]{2}\s*(?:n[º°o.]?\s*)?\d{1,3}(?:\.?\d{3})*(?:-?[A-Z])?\b|\bOAB\s*(?:n[º°o.]?\s*)?\d{1,3}(?:\.?\d{3})*\s*\/\s*[A-Z]{2}\b/gi },
  { tipo: 'RG', re: /\b(?:RG|R\.G\.|registro geral|identidade)\s*(?:n[º°o.]?\s*|sob o n[º°o.]?\s*)?[:]?\s*[\dXx][\dXx.\-/]{4,14}[\dXx](?:\s*[-/]?\s*[A-Z]{2,3}(?:\/[A-Z]{2})?)?/gi },
  { tipo: 'CONTA', re: /\b(?:ag[êe]ncia|ag\.|conta(?:\s+corrente|\s+poupan[çc]a)?|c\/c|cc)\s*(?:n[º°o.]?\s*)?[:]?\s*\d[\d.\-]{2,14}\d(?:-[\dXx])?/gi },
  { tipo: 'CEP', re: N('\\d{5}-\\d{3}') },
  // telefone: com DDD entre parênteses, com +55, ou 10/11 dígitos com traço/espaço; celular começa com 9
  { tipo: 'TELEFONE', re: /(?<![\d.\-/])(?:\+?55\s?)?(?:\(\d{2}\)\s?|\d{2}[\s-])9?\d{4}[\s-]?\d{4}(?![\d]|[.\-/]\d)|(?<![\d.\-/])\+?55\d{10,11}(?!\d)/g },
];

/** Novo mapa de uma chamada (marcador ↔ dado). */
export const novoMapa = () => ({ porDado: new Map(), porMarcador: new Map(), contagem: {} });

function marcar(mapa, tipo, dado) {
  const chave = `${tipo}:${tipo === 'NOME' ? dado.toLocaleLowerCase('pt-BR') : so(dado) || dado.toLowerCase()}`;
  const ja = mapa.porDado.get(chave);
  if (ja) return ja;
  mapa.contagem[tipo] = (mapa.contagem[tipo] || 0) + 1;
  const m = `[${tipo}_${mapa.contagem[tipo]}]`;
  mapa.porDado.set(chave, m);
  mapa.porMarcador.set(m, dado);
  return m;
}

/** Troca os dados pessoais por marcadores. `nomes`: nomes de pessoas a ocultar também (ex.: o do cliente). */
export function ocultar(texto, mapa = novoMapa(), { nomes = [] } = {}) {
  let s = String(texto ?? '');
  for (const { tipo, re, aceitar } of REGRAS) {
    s = s.replace(re, (m) => (m.startsWith('[') || (aceitar && !aceitar(m)) ? m : marcar(mapa, tipo, m)));
  }
  // nomes conhecidos (mais longos primeiro: "Maria da Silva" antes de "Maria"), sem diferenciar maiúsculas
  for (const nome of [...new Set(nomes.map((n) => String(n || '').trim()).filter((n) => n.length >= 3))].sort((a, b) => b.length - a.length)) {
    const re = new RegExp(`(?<![\\p{L}])${nome.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')}(?![\\p{L}])`, 'giu');
    s = s.replace(re, (m) => marcar(mapa, 'NOME', m));
  }
  return s;
}

/** Devolve os dados no lugar dos marcadores (aceita o marcador sem colchetes, que a IA às vezes devolve assim). */
export function revelar(texto, mapa) {
  if (!texto || !mapa?.porMarcador.size) return texto;
  return String(texto).replace(/\[?\b(EMAIL|PIX|CARTAO|CNPJ|CPF|OAB|RG|CONTA|CEP|TELEFONE|NOME)_(\d{1,4})\b\]?/g, (todo, tipo, n) => mapa.porMarcador.get(`[${tipo}_${n}]`) ?? todo);
}

/** Quantos dados de cada tipo foram ocultados (para o registro, sem os dados). */
export const resumoDoMapa = (mapa) => ({ ...mapa.contagem });

// instrução para a IA: não tentar "adivinhar" o que há atrás do marcador
export const AVISO_MARCADORES = 'Alguns dados pessoais foram trocados por marcadores como [CPF_1], [NOME_1] ou [TELEFONE_1]. Mantenha os marcadores exatamente como estão quando precisar se referir a esses dados e não tente adivinhar o conteúdo.';

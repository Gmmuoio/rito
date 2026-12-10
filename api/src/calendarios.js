// Calendário forense oficial do tribunal do processo (tabela calendarios_forenses, migração 013).
//
// O calendário de um tribunal vale por ANO: nos anos em que ele tem linhas, substitui a lista genérica de feriados
// nacionais (cada tribunal publica o seu e há diferenças: Corpus Christi transferido, recesso de junho em Pernambuco,
// feriado forense de 11/08 e 08/12, Semana Santa de quarta a domingo no DF). Nos outros anos, e nos tribunais sem
// calendário cadastrado, a contagem segue com a lista genérica e a resposta avisa.
import { linhas } from './db.js';

const dia = (v) => (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10);

// A tabela é global e só muda por migração: o calendário inteiro de cada tribunal fica em memória por 1 h (antes era
// uma consulta ao banco a cada prazo calculado e a cada lote de intimações gravado).
const CACHE_MS = 3600000;
const cache = new Map(); // tribunal → { linhas, ate }
async function linhasDoTribunal(t) {
  const c = cache.get(t);
  if (c && c.ate > Date.now()) return c.linhas;
  const rs = (await linhas(`SELECT data, tipo, descricao, base_legal, fonte_url, conferido_em
     FROM calendarios_forenses WHERE tribunal = $1 AND comarca IS NULL ORDER BY data`, [t]))
    .map((r) => ({ data: dia(r.data), tipo: r.tipo, descricao: r.descricao, base_legal: r.base_legal, fonte_url: r.fonte_url, conferido_em: dia(r.conferido_em) }));
  cache.set(t, { linhas: rs, ate: Date.now() + CACHE_MS });
  return rs;
}
export const _limparCacheCalendarios = () => cache.clear();

// calendário do tribunal para os anos pedidos; null se não houver nenhum
export async function calendarioDoTribunal(tribunal, anos) {
  const t = String(tribunal || '').toLowerCase().trim();
  if (!/^[a-z0-9-]{2,12}$/.test(t) || !anos.length) return null;
  const de = `${Math.min(...anos)}-01-01`, ate = `${Math.max(...anos) + 1}-01-01`;
  const rs = (await linhasDoTribunal(t)).filter((r) => r.data >= de && r.data < ate);
  if (!rs.length) return null;
  const mapa = new Map();
  const cobertos = new Set();
  const fontes = new Set();
  let conferido = null;
  for (const r of rs) {
    mapa.set(r.data, { tipo: r.tipo, descricao: r.descricao, base_legal: r.base_legal });
    cobertos.add(Number(r.data.slice(0, 4)));
    fontes.add(r.fonte_url);
    if (!conferido || r.conferido_em < conferido) conferido = r.conferido_em;
  }
  // fonte_url: a do primeiro ano (como antes); fontes: todas as usadas (ex.: TJRS tem um ato para 2026 e outro para 2027)
  return { tribunal: t, mapa, anos: cobertos, fonte_url: rs[0].fonte_url, fontes: [...fontes], conferido_em: conferido };
}

// anos que a contagem pode atravessar a partir da data de início
export const anosDoPrazo = (inicio, dias) => {
  const a = Number(String(inicio).slice(0, 4));
  const ate = a + Math.ceil(Number(dias) / 365) + 1;
  const r = [];
  for (let x = a; x <= Math.min(ate, a + 12); x++) r.push(x);
  return r;
};

// o que mostrar ao advogado sobre a fonte do calendário usada no cálculo
export function avisosDoCalendario(cal, tribunal, inicio, vencimento) {
  if (!tribunal) return ['Tribunal não informado: a contagem usou só os feriados nacionais e os cadastrados pelo escritório.'];
  const nome = String(tribunal).toUpperCase();
  if (!cal) return [`Calendário forense do ${nome} ainda não está cadastrado no Rito: a contagem usou só os feriados nacionais e os cadastrados pelo escritório. Confira feriados locais e recesso no tribunal.`];
  const avisos = [];
  const anoFim = Number(String(vencimento).slice(0, 4));
  for (let a = Number(String(inicio).slice(0, 4)); a <= anoFim; a++) {
    if (!cal.anos.has(a)) avisos.push(`Sem calendário do ${nome} para ${a}: nesse ano a contagem usou só os feriados nacionais.`);
  }
  const pontos = [...cal.mapa].filter(([d, v]) => v.tipo === 'ponto_facultativo' && d > inicio && d <= vencimento);
  if (pontos.length) {
    avisos.push(`Pontos facultativos no período (não alteram o vencimento; confira se o tribunal suspendeu o expediente): ${pontos.map(([d]) => d).join(', ')}.`);
  }
  avisos.push('Feriados municipais da comarca não entram na contagem: cadastre-os em ajustes se houver.');
  return avisos;
}

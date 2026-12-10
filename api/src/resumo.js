// Resumo do processo para o cliente: os fatos vêm do banco (DataJud + DJEN); o texto-modelo é montado aqui, sem IA.
// A IA (src/ia.js) só deixa a linguagem mais simples, e é descartada se inventar algo.
import { linha, linhas } from './db.js';
import { classificar } from './movimentos.js';
import { reescreverParaCliente, lerIa } from './ia.js';
import { CONHECIMENTO } from './cerebro-conhecimento.js';

const LEIGO = {
  transito: 'o processo terminou: não cabe mais recurso (trânsito em julgado)',
  sentenca: 'o juiz deu a sentença (a decisão final desta fase)',
  acordao: 'o tribunal julgou o recurso (acórdão)',
  decisao: 'o juiz tomou uma decisão no processo',
  citacao: 'a outra parte foi chamada oficialmente ao processo (citação)',
  intimacao: 'as partes foram comunicadas oficialmente de um ato do processo (intimação)',
  despacho: 'o juiz deu um despacho (um andamento simples do processo)',
  audiencia: 'foi marcada uma audiência',
  decurso: 'terminou um prazo do processo',
  baixa: 'o processo foi arquivado',
};
const LEIGO_DOC = { sentença: 'sentenca', sentenca: 'sentenca', decisão: 'decisao', decisao: 'decisao', despacho: 'despacho', acórdão: 'acordao', acordao: 'acordao', notificação: 'intimacao', notificacao: 'intimacao', intimação: 'intimacao', intimacao: 'intimacao', citação: 'citacao', citacao: 'citacao' };

const dm = (d) => { const s = typeof d === 'string' ? d : new Date(d).toISOString(); return `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}`; };
const dataLocal = (ts) => new Date(ts).toLocaleDateString('en-CA', { timeZone: process.env.APP_TIMEZONE || 'America/Sao_Paulo' });

export async function fatosDoProcesso(processoId) {
  const p = await linha(`SELECT id, numero_cnj, tribunal, classe, orgao_julgador, nivel_sigilo, arquivado_em FROM processos WHERE id = $1`, [processoId]);
  if (!p) return null;
  const movs = await linhas(`SELECT data_hora, nome, complementos FROM movimentacoes WHERE processo_id = $1 ORDER BY data_hora DESC LIMIT 30`, [processoId]);
  const ints = await linhas(`SELECT data_publicacao, tipo_documento, tipo_comunicacao FROM intimacoes
    WHERE processo_id = $1 AND NOT cancelada AND principal_id IS NULL ORDER BY data_disponibilizacao DESC LIMIT 5`, [processoId]);
  const eventos = [];
  for (const m of movs) {
    const { relevante, tipo } = classificar(m);
    if (relevante) eventos.push({ data: dataLocal(m.data_hora), texto: LEIGO[tipo] || m.nome, tipo });
  }
  for (const i of ints) {
    const t = LEIGO_DOC[String(i.tipo_documento || '').toLowerCase()];
    if (!/distribui/i.test(i.tipo_comunicacao || '')) eventos.push({ data: String(i.data_publicacao).slice(0, 10), texto: `publicação no Diário de Justiça: ${t ? LEIGO[t] : (i.tipo_documento || 'comunicação do juízo').toLowerCase()}` });
  }
  // mais recentes primeiro, sem repetir o mesmo fato no mesmo dia
  const vistos = new Set();
  const unicos = eventos.sort((a, b) => b.data.localeCompare(a.data)).filter((e) => { const k = `${e.data}|${e.texto}`; if (vistos.has(k)) return false; vistos.add(k); return true; });
  return { processo: p, eventos: unicos.slice(0, 4), sigilo: Number(p.nivel_sigilo) > 0 };
}

export function textoModelo(fatos) {
  const p = fatos.processo;
  const cab = `Processo ${p.numero_cnj} (${String(p.tribunal || '').toUpperCase()}${p.classe ? ` · ${p.classe}` : ''})`;
  if (fatos.sigilo) return `${cab}\nEste processo corre em segredo de justiça. Por segurança, um advogado do escritório vai falar com você.`;
  if (p.arquivado_em && !fatos.eventos.length) return `${cab}\nO escritório não acompanha mais este processo pelo sistema. Um advogado pode dar detalhes.`;
  if (!fatos.eventos.length) return `${cab}\nAinda não há novidades registradas neste processo. O escritório está acompanhando e avisa você quando houver.`;
  // o que vem depois do ato mais recente (base de conhecimento do cérebro); sem ela, só a frase genérica
  const proximo = CONHECIMENTO[fatos.eventos[0].tipo]?.cliente?.proximo;
  return `${cab}\nÚltimas novidades:\n${fatos.eventos.map((e) => `• ${dm(e.data)}: ${e.texto}.`).join('\n')}\n${proximo ? `${proximo} ` : ''}O escritório está acompanhando e avisa você se precisar fazer alguma coisa.`;
}

export const RODAPE = 'Para falar com um advogado, responda ATENDENTE.';

// Resumo pronto para mandar ao cliente. { texto, fonte: 'ia'|'modelo', sigilo }
export async function resumoParaCliente(processoId, { primeiroNome, fetchFn } = {}) {
  const fatos = await fatosDoProcesso(processoId);
  if (!fatos) return null;
  const modelo = textoModelo(fatos);
  if (fatos.sigilo) return { texto: modelo, fonte: 'modelo', sigilo: true, numero_cnj: fatos.processo.numero_cnj };
  const r = await reescreverParaCliente(modelo, { primeiroNome, fetchFn, cfg: await lerIa() });
  return { ...r, sigilo: false, numero_cnj: fatos.processo.numero_cnj };
}

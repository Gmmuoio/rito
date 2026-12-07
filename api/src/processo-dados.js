// Dados de um processo no formato de uma API jurídica completa, com o que as fontes gratuitas e oficiais dão:
//   capa (DataJud + contagens), partes e advogados (das publicações do DJEN: o DataJud público não traz partes),
//   resumo técnico para o advogado (com o que foi usado para montá-lo) e a lista de tribunais cobertos.
import { linha, linhas } from './db.js';
import { SEGMENTOS, indiceDataJud } from './cnj.js';
import { fatosDoProcesso, textoModelo } from './resumo.js';
import { reescreverParaCliente, lerIa } from './ia.js';

// situação pela última movimentação de arquivamento / desarquivamento (DataJud não informa "ativo" direto)
const ARQUIVOU = /baixa definitiva|arquivamento definitivo|arquivado definitivamente|^arquivamento$/i;
const REABRIU = /desarquivamento|reativa[cç][aã]o|recebimento dos autos|retorno dos autos/i;

export async function capaDoProcesso(p) {
  const est = await linha(`SELECT count(*)::int AS quantidade, max(data_hora) AS ultima,
      (SELECT max(data_hora) FROM movimentacoes m WHERE m.processo_id = $1 AND m.nome ~* $2) AS arquivou_em,
      (SELECT max(data_hora) FROM movimentacoes m WHERE m.processo_id = $1 AND m.nome ~* $3) AS reabriu_em
    FROM movimentacoes WHERE processo_id = $1`, [p.id, ARQUIVOU.source, REABRIU.source]);
  const intim = await linha(`SELECT count(*)::int AS quantidade, max(data_disponibilizacao) AS ultima
    FROM intimacoes WHERE processo_id = $1 AND principal_id IS NULL AND NOT cancelada`, [p.id]);
  const situacao = !est.quantidade ? 'desconhecida'
    : est.arquivou_em && (!est.reabriu_em || est.reabriu_em < est.arquivou_em) ? 'arquivado' : 'ativo';
  return {
    numero_cnj: p.numero_cnj,
    tribunal: p.tribunal, segmento: SEGMENTOS[p.segmento] || null,
    classe: p.classe ? { codigo: p.classe_codigo ?? null, nome: p.classe } : null,
    assuntos: p.assuntos || [],                // [{ codigo, nome }] da Tabela Processual Unificada do CNJ
    orgao_julgador: p.orgao_julgador, grau: p.grau, instancias: p.graus || [],
    sistema: p.sistema || null, formato: p.formato || null,
    data_ajuizamento: p.data_ajuizamento, segredo_justica: Number(p.nivel_sigilo) > 0,
    situacao,                                   // ativo | arquivado | desconhecida (estimada pelas movimentações)
    movimentacoes: { quantidade: est.quantidade, ultima_em: est.ultima },
    publicacoes_djen: { quantidade: intim.quantidade, ultima_em: intim.ultima },
    fontes: ['DataJud (CNJ)', ...(intim.quantidade ? ['DJEN (CNJ)'] : [])],
    nao_disponivel: ['valor da causa', 'íntegra dos autos', 'CPF/CNPJ das partes'], // fora das fontes públicas gratuitas
  };
}

// Partes e advogados, juntados das publicações do DJEN deste processo (destinatários e advogados intimados)
export async function envolvidosDoProcesso(processoId) {
  const pubs = await linhas(`SELECT destinatarios, advogados, data_disponibilizacao FROM intimacoes
    WHERE processo_id = $1 AND NOT cancelada ORDER BY data_disponibilizacao DESC LIMIT 200`, [processoId]);
  const partes = new Map(), advs = new Map();
  for (const p of pubs) {
    for (const d of p.destinatarios || []) {
      const nome = String(d.nome || '').trim();
      if (!nome) continue;
      const k = `${nome.toUpperCase()}|${d.polo || ''}`;
      const atual = partes.get(k) || { nome, polo: d.polo === 'A' ? 'ativo' : d.polo === 'P' ? 'passivo' : d.polo || null, publicacoes: 0, ultima_em: p.data_disponibilizacao };
      atual.publicacoes++;
      partes.set(k, atual);
    }
    for (const a of p.advogados || []) {
      const x = a.advogado || a;
      const oab = x.numero_oab && x.uf_oab ? `${x.numero_oab}/${x.uf_oab}` : null;
      const k = oab || String(x.nome || '').toUpperCase();
      if (!k) continue;
      const atual = advs.get(k) || { nome: x.nome || null, oab, publicacoes: 0, ultima_em: p.data_disponibilizacao };
      atual.publicacoes++;
      advs.set(k, atual);
    }
  }
  return {
    partes: [...partes.values()].sort((a, b) => b.publicacoes - a.publicacoes),
    advogados: [...advs.values()].sort((a, b) => b.publicacoes - a.publicacoes),
    fonte: 'publicações do DJEN deste processo',
    aviso: pubs.length ? null : 'Sem publicações no DJEN ainda: as partes aparecem quando houver a primeira intimação.',
  };
}

// Resumo técnico para o advogado, dizendo o que entrou nele (como o "resumo inteligente" das APIs comerciais)
export async function resumoTecnico(p, { fetchFn } = {}) {
  const fatos = await fatosDoProcesso(p.id);
  const modelo = textoModelo(fatos);
  const r = fatos.sigilo ? { texto: modelo, fonte: 'modelo' } : await reescreverParaCliente(modelo, { fetchFn, cfg: await lerIa() });
  const horas = p.sincronizado_em ? (Date.now() - new Date(p.sincronizado_em).getTime()) / 3600000 : null;
  return {
    numero_cnj: p.numero_cnj, texto: r.texto, fonte: r.fonte, gerado_em: new Date().toISOString(),
    qualidade: {
      usou_movimentacoes: fatos.eventos.some((e) => !e.texto.startsWith('publicação')),
      usou_publicacoes: fatos.eventos.some((e) => e.texto.startsWith('publicação')),
      eventos: fatos.eventos.length,
      processo_atualizado: horas != null && horas < 26,
      atualizado_em: p.sincronizado_em,
      usou_documentos: false, // íntegra dos autos não está nas fontes públicas
    },
  };
}

// Tribunais que o Rito cobre (índices do DataJud + DJEN)
export function tribunaisCobertos() {
  const lista = [];
  const add = (seg, tr, nome) => { const indice = indiceDataJud(seg, tr); if (indice) lista.push({ indice, segmento: SEGMENTOS[seg], codigo_cnj: `${seg}.${String(tr).padStart(2, '0')}`, nome }); };
  add(3, 0, 'STJ');
  for (let t = 1; t <= 6; t++) add(4, t, `TRF da ${t}ª Região`);
  add(5, 0, 'TST');
  for (let t = 1; t <= 24; t++) add(5, t, `TRT da ${t}ª Região`);
  add(6, 0, 'TSE');
  for (let t = 1; t <= 27; t++) add(6, t, 'TRE');
  add(7, 0, 'STM');
  for (let t = 1; t <= 27; t++) add(8, t, 'Tribunal de Justiça');
  for (const t of [13, 21, 26]) add(9, t, 'Tribunal de Justiça Militar');
  return { tribunais: lista, fora: ['STF', 'CNJ (não estão na API pública do DataJud)'], intimacoes: 'DJEN cobre os tribunais que publicam no Diário de Justiça Eletrônico Nacional' };
}

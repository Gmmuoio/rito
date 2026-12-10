// Análise do processo para a equipe jurídica: tudo o que o Rito sabe dele (DataJud + DJEN + prazos), já classificado.
//
// Primeiro vêm as REGRAS (sem IA): linha do tempo, fase atual, há quanto tempo está parado, o que pede atenção (ato
// relevante sem prazo aberto, intimação não lida, audiência designada) e um resumo factual. Com ?ia=1 e a IA do
// escritório configurada, a IA reescreve o resumo no formato "resumo de movimentação" (o que aconteceu, o que exige
// ação, o que é só andamento); se a resposta trouxer número que não está nos dados, é descartada e fica o das regras.
// A IA não calcula prazo nem dá opinião: o prazo sugerido é das regras do CPC/CLT e é só sugestão.
import { linha, linhas } from './db.js';
import { classificar, sugerirPrazo } from './movimentos.js';
import { gerarTexto, lerIa, PROVEDORES } from './ia.js';
import { sincronizando } from './monitor.js';

const FUSO = () => process.env.APP_TIMEZONE || 'America/Sao_Paulo';
const diaLocal = (ts) => new Date(ts).toLocaleDateString('en-CA', { timeZone: FUSO() });
const dm = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const diasDesde = (iso, hoje) => Math.round((Date.parse(`${hoje}T12:00:00Z`) - Date.parse(`${iso}T12:00:00Z`)) / 86400000);

export const ROTULO_TIPO = {
  transito: 'Trânsito em julgado', sentenca: 'Sentença', acordao: 'Acórdão', decisao: 'Decisão', citacao: 'Citação',
  intimacao: 'Intimação/publicação', despacho: 'Despacho', audiencia: 'Audiência designada', decurso: 'Decurso de prazo', baixa: 'Baixa/arquivamento',
};
// o que costuma pedir providência do advogado quando não há prazo aberto
const PEDE_ACAO = new Set(['sentenca', 'acordao', 'decisao', 'citacao', 'intimacao', 'despacho', 'audiencia']);
const PARADO_DIAS = 90;

export const _faseParaTeste = (eventos, p) => fase(eventos, p);
function fase(eventos, p) {
  if (p.arquivado_em) return { codigo: 'arquivado', rotulo: 'Arquivado no Rito (não é mais monitorado)' };
  // a ordem importa: processo baixado e depois reaberto (cumprimento de sentença) não está "baixado"
  const rel = eventos.filter((e) => e.relevante); // mais recente primeiro
  const pos = (t) => rel.findIndex((e) => e.tipo === t);
  if (rel[0]?.tipo === 'baixa') return { codigo: 'baixado', rotulo: 'Baixado / arquivado no tribunal' };
  if (pos('transito') === 0) return { codigo: 'transitado', rotulo: 'Transitado em julgado' };
  if (pos('transito') > 0 || /cumprimento|execu/i.test(p.classe || '')) return { codigo: 'cumprimento', rotulo: 'Cumprimento de sentença / execução' };
  if (pos('baixa') > 0) return { codigo: 'reaberto', rotulo: 'Em andamento (reaberto depois de baixa)' };
  if (pos('acordao') >= 0) return { codigo: 'recurso_julgado', rotulo: 'Recurso julgado (há acórdão)' };
  if (pos('sentenca') >= 0) return { codigo: 'sentenciado', rotulo: 'Sentenciado' };
  if (pos('citacao') >= 0) return { codigo: 'citado', rotulo: 'Em andamento (citação feita ou em curso)' };
  if (!eventos.length) return { codigo: 'sem_dados', rotulo: p.encontrado === false ? 'Não encontrado no DataJud' : 'Sem andamentos registrados ainda' };
  return { codigo: 'andamento', rotulo: 'Em andamento' };
}

/** Junta os fatos do processo (só o que a RLS deixa a pessoa ver). null se o processo não existe/não é visível. */
export async function analisarProcesso(processoId, { hoje = diaLocal(Date.now()) } = {}) {
  const p = await linha(`SELECT id, numero_cnj, tribunal, segmento, classe, assuntos, orgao_julgador, grau, data_ajuizamento, nivel_sigilo,
      monitorar, arquivado_em, encontrado, sincronizado_em, proxima_sincronizacao, falhas_seguidas, ultimo_erro, conta_id
    FROM processos WHERE id = $1`, [processoId]);
  if (!p) return null;
  // uma consulta depois da outra: dentro de comConta() é a mesma conexão, e o pg não aceita consultas em paralelo nela
  const movs = await linhas(`SELECT m.id, m.data_hora, m.codigo, m.nome, m.complementos, m.grau, m.orgao, m.vista_em,
        EXISTS (SELECT 1 FROM prazos z WHERE z.movimentacao_id = m.id) AS tem_prazo
      FROM movimentacoes m WHERE m.processo_id = $1 ORDER BY m.data_hora DESC, m.id DESC LIMIT 400`, [processoId]);
  const ints = await linhas(`SELECT i.id, i.data_disponibilizacao, i.data_publicacao, i.tipo_comunicacao, i.tipo_documento, i.nome_orgao, i.link,
        left(i.texto, 600) AS texto, i.lida_em,
        EXISTS (SELECT 1 FROM prazos z WHERE z.intimacao_id = i.id) AS tem_prazo
      FROM intimacoes i WHERE i.processo_id = $1 AND NOT i.cancelada AND i.principal_id IS NULL
      ORDER BY i.data_disponibilizacao DESC, i.id DESC LIMIT 100`, [processoId]);
  const prazos = await linhas(`SELECT id, descricao, vencimento, situacao, movimentacao_id, intimacao_id FROM prazos WHERE processo_id = $1
      ORDER BY (situacao = 'aberto') DESC, vencimento`, [processoId]);

  const linhaDoTempo = [];
  for (const m of movs) {
    const { relevante, tipo } = classificar(m);
    const ev = {
      origem: 'datajud', id: m.id, data: diaLocal(m.data_hora), data_hora: m.data_hora, nome: m.nome, codigo: m.codigo,
      complementos: (m.complementos || []).map((c) => [c.nome, c.valor].filter(Boolean).join(': ')).filter(Boolean),
      grau: m.grau, orgao: m.orgao, relevante, tipo, rotulo: tipo ? ROTULO_TIPO[tipo] : null, nova: !m.vista_em, tem_prazo: m.tem_prazo,
    };
    if (relevante && !m.tem_prazo) ev.prazo_sugerido = sugerirPrazo(m, { segmento: p.segmento, grau: m.grau || p.grau });
    linhaDoTempo.push(ev);
  }
  for (const i of ints) {
    linhaDoTempo.push({
      origem: 'djen', id: i.id, data: String(i.data_disponibilizacao).slice(0, 10), publicacao: i.data_publicacao ? String(i.data_publicacao).slice(0, 10) : null,
      nome: [i.tipo_comunicacao, i.tipo_documento].filter(Boolean).join(' · ') || 'Comunicação no DJEN', orgao: i.nome_orgao,
      resumo: String(i.texto || '').replace(/\s+/g, ' ').trim().slice(0, 400), link: /^https?:\/\//.test(i.link || '') ? i.link : null,
      relevante: !/distribui/i.test(i.tipo_comunicacao || ''), tipo: 'intimacao', rotulo: 'Publicação no DJEN', nova: !i.lida_em, tem_prazo: i.tem_prazo,
    });
  }
  linhaDoTempo.sort((a, b) => b.data.localeCompare(a.data) || (a.origem === b.origem ? 0 : a.origem === 'djen' ? -1 : 1));

  const relevantes = linhaDoTempo.filter((e) => e.relevante);
  const ultima = linhaDoTempo[0]?.data ?? null;
  const parado = ultima ? diasDesde(ultima, hoje) : null;

  // pede atenção: ato relevante dos últimos 60 dias sem prazo, intimação não lida, audiência designada
  const pedeAtencao = [];
  for (const e of relevantes) {
    if (!PEDE_ACAO.has(e.tipo)) continue;
    const recente = diasDesde(e.data, hoje) <= 60;
    if (e.origem === 'djen' && e.nova) pedeAtencao.push({ ...e, motivo: 'Intimação ainda não lida' + (e.tem_prazo ? '' : ' e sem prazo cadastrado') });
    else if (e.tipo === 'audiencia' && recente) pedeAtencao.push({ ...e, motivo: 'Audiência designada: confira a data no complemento e marque na agenda' });
    else if (recente && !e.tem_prazo) pedeAtencao.push({ ...e, motivo: e.nova ? 'Andamento novo sem prazo cadastrado' : 'Ato relevante sem prazo cadastrado' });
  }

  const f = fase(linhaDoTempo, p);
  const prazosAbertos = prazos.filter((z) => z.situacao === 'aberto');
  const alertas = [];
  if (p.ultimo_erro) alertas.push(`Última consulta ao DataJud falhou: ${p.ultimo_erro}`);
  if (p.encontrado === false) alertas.push('O DataJud ainda não tem este processo (processo novo ou em segredo de justiça). As publicações do DJEN continuam chegando.');
  if (parado !== null && parado >= PARADO_DIAS && !['transitado', 'baixado', 'arquivado'].includes(f.codigo)) alertas.push(`Sem movimentação há ${parado} dias.`);
  if (Number(p.nivel_sigilo) > 0) alertas.push('Processo com nível de sigilo: o DataJud pode não mostrar todos os atos.');

  const resumo = resumoRegras({ p, fase: f, relevantes, pedeAtencao, prazosAbertos, ultima, parado });
  return {
    processo: { id: p.id, numero_cnj: p.numero_cnj, tribunal: p.tribunal, classe: p.classe, orgao_julgador: p.orgao_julgador, grau: p.grau,
      assuntos: (p.assuntos || []).map((a) => (typeof a === 'string' ? a : a?.nome)).filter(Boolean), data_ajuizamento: p.data_ajuizamento },
    situacao: {
      fase: f, ultima_movimentacao: ultima, dias_sem_movimentacao: parado, monitorado: p.monitorar && !p.arquivado_em,
      sincronizando: sincronizando(p.conta_id, p.id), sincronizado_em: p.sincronizado_em, proxima_sincronizacao: p.proxima_sincronizacao,
      falhas_seguidas: p.falhas_seguidas, ultimo_erro: p.ultimo_erro, encontrado: p.encontrado,
    },
    contagem: { andamentos: movs.length, publicacoes: ints.length, relevantes: relevantes.length, novos: linhaDoTempo.filter((e) => e.nova).length, prazos_abertos: prazosAbertos.length },
    pede_atencao: pedeAtencao.slice(0, 20),
    alertas,
    prazos,
    linha_do_tempo: linhaDoTempo,
    resumo: { texto: resumo, fonte: 'regras' },
  };
}

// resumo factual (o que a IA pode reescrever, sem acrescentar nada)
export function resumoRegras({ p, fase: f, relevantes, pedeAtencao, prazosAbertos, ultima, parado }) {
  const linhas = [`Processo ${p.numero_cnj}${p.classe ? ` (${p.classe})` : ''}${p.orgao_julgador ? `, ${p.orgao_julgador}` : ''}.`, `Fase: ${f.rotulo}.`];
  if (ultima) linhas.push(`Última movimentação em ${dm(ultima)}${parado ? ` (${parado} dias atrás)` : ' (hoje)'}.`);
  const recentes = relevantes.slice(0, 5).map((e) => `${dm(e.data)}: ${e.rotulo || e.nome}${e.origem === 'datajud' && e.rotulo && e.nome !== e.rotulo ? ` (${e.nome})` : ''}`);
  if (recentes.length) linhas.push(`Atos relevantes mais recentes: ${recentes.join('; ')}.`);
  if (pedeAtencao.length) linhas.push(`Pede atenção: ${pedeAtencao.slice(0, 4).map((e) => `${dm(e.data)} ${e.rotulo || e.nome} (${e.motivo.toLowerCase()})`).join('; ')}.`);
  else linhas.push('Nada pendente de providência identificado pelas regras.');
  linhas.push(prazosAbertos.length ? `Prazos abertos: ${prazosAbertos.map((z) => `${z.descricao} até ${dm(String(z.vencimento).slice(0, 10))}`).join('; ')}.` : 'Nenhum prazo aberto ligado ao processo.');
  return linhas.join('\n');
}

export const SISTEMA_ANALISE = [
  'Você ajuda um advogado brasileiro a ler o andamento de um processo judicial. Receberá os fatos já levantados pelo sistema.',
  'Escreva em português do Brasil, para o advogado, sem markdown, em três partes curtas com estes títulos exatos:',
  'O que aconteceu: até 5 linhas.',
  'O que exige ação: lista com o ato e a data do ato (ou "nada identificado").',
  'Só andamento: o que não exige ação.',
  'Regras obrigatórias: use SOMENTE os fatos recebidos; não invente datas, números, prazos, valores, partes ou próximos passos;',
  'não calcule prazo nem dia final (o advogado confere); não dê opinião sobre chances; se algo estiver ambíguo, escreva "ambíguo" em vez de supor;',
  'mantenha o número do processo e as datas exatamente como estão.',
].join('\n');

/** Reescreve o resumo com a IA do escritório. Devolve { texto, fonte: 'ia' } ou { texto: resumo das regras, fonte: 'regras', aviso }. */
export async function resumoComIa(analise, { fetchFn } = {}) {
  const cfg = await lerIa();
  const base = analise.resumo.texto;
  if (!cfg || cfg.provedor === 'nenhum') return { texto: base, fonte: 'regras', aviso: 'A IA do escritório está desligada (WhatsApp → IA do assistente). Este é o resumo das regras.' };
  // fatos para a IA: o resumo e os andamentos recentes, sem nomes de pessoas (DataJud não traz partes nos andamentos)
  const fatos = [base, '', 'Andamentos recentes (mais novo primeiro):',
    ...analise.linha_do_tempo.slice(0, 25).map((e) => `- ${dm(e.data)} [${e.origem === 'djen' ? 'DJEN' : 'DataJud'}] ${e.nome}${e.complementos?.length ? ` (${e.complementos.join('; ')})` : ''}${e.tem_prazo ? ' [já tem prazo]' : ''}`)].join('\n');
  const gerado = await gerarTexto({ sistema: SISTEMA_ANALISE, usuario: fatos }, { fetchFn, cfg });
  if (!gerado) return { texto: base, fonte: 'regras', aviso: `A IA (${PROVEDORES[cfg.provedor]?.nome ?? cfg.provedor}) não respondeu agora. Este é o resumo das regras.` };
  if (!iaConfiavel(fatos, gerado)) return { texto: base, fonte: 'regras', aviso: 'A resposta da IA trazia dado que não está no processo e foi descartada. Este é o resumo das regras.' };
  return { texto: gerado.trim(), fonte: 'ia', provedor: PROVEDORES[cfg.provedor]?.nome ?? cfg.provedor };
}

// todo número da resposta precisa estar nos fatos (data, prazo, valor inventados derrubam a resposta); sem promessa
export function iaConfiavel(fatos, gerado, { max = 2500 } = {}) {
  if (!gerado || gerado.length > max) return false;
  const nums = (s) => (s.match(/\d+/g) || []).map((n) => String(Number(n)));
  const ok = new Set(nums(fatos));
  if (!nums(gerado).every((n) => ok.has(n))) return false;
  if (/\b(vai ganhar|vai perder|garant|com certeza|recomendo que|aconselho)/i.test(gerado)) return false;
  return true;
}

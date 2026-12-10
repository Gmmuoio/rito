// Cronograma do processo (modelo do Zapflow, server/processos.mjs, adaptado ao processo judicial).
//
// - O processo ganha etapas (petição, citação, audiência, sentença...), cada uma com duração em dias corridos.
// - Cada etapa começa quando a anterior termina (ou junto com ela, se for paralela).
// - 4 datas por etapa: planejada (a do plano inicial, nunca muda), prevista (a esperada agora), realizada (quando
//   concluiu) e prometida ao cliente. Mudar a prevista à mão exige motivo e empurra as seguintes; a prometida só o
//   advogado muda, também com motivo.
// - Quem não vê o processo não vê o cronograma (RLS de processo_etapas, migracoes/053); a secretaria (só a lista) não
//   vê. Estagiário marca andamento e conclusão; montar o plano, mudar datas e apagar etapa é de advogado.
import { linha, linhas, query, transacao } from './db.js';
import { falha, texto, inteiro, booleano, data as dataValida } from './http.js';
import { exigirJuridico, exigirAdvogado } from './auth.js';

export const MODELOS_CRONOGRAMA = [
  { id: 'civel', nome: 'Cível (procedimento comum)', etapas: [
    ['Petição inicial protocolada', 0], ['Citação do réu', 45], ['Contestação', 15], ['Réplica', 15], ['Saneamento e provas', 60],
    ['Audiência de instrução', 90], ['Alegações finais', 15], ['Sentença', 90], ['Prazo de recurso', 15]] },
  { id: 'trabalhista', nome: 'Trabalhista (rito ordinário)', etapas: [
    ['Reclamação distribuída', 0], ['Audiência inicial', 30], ['Perícia', 60], ['Audiência de instrução', 60], ['Razões finais', 10],
    ['Sentença', 45], ['Recurso ordinário', 8]] },
  { id: 'familia', nome: 'Família (divórcio, guarda, alimentos)', etapas: [
    ['Petição inicial protocolada', 0], ['Audiência de mediação', 60], ['Contestação', 15], ['Estudo psicossocial', 60, true],
    ['Audiência de instrução', 60], ['Sentença', 60]] },
  { id: 'inss', nome: 'Previdenciário (INSS administrativo)', etapas: [
    ['Requerimento no INSS', 0], ['Cumprir exigências', 30], ['Perícia médica', 45], ['Decisão do INSS', 45], ['Recurso à Junta', 30]] },
];

const somarDias = (iso, dias) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + Number(dias || 0));
  return d.toISOString().slice(0, 10);
};
const iso = (v) => (v == null ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
const hoje = () => new Date().toISOString().slice(0, 10);

/** Início e fim de cada etapa. modo planejado: só durações; previsto: realizada, prevista fixada e o resto. */
function calcular(etapas, inicio, modo) {
  const out = new Map();
  let fimAnterior = inicio;
  let inicioAnterior = inicio;
  for (const e of etapas) {
    const comeco = e.paralela && out.size ? inicioAnterior : fimAnterior;
    let fim;
    if (modo === 'previsto' && e.status === 'concluida' && e.data_realizada) fim = iso(e.data_realizada);
    else if (modo === 'previsto' && e.prevista_fixada && iso(e.prevista_fixada) >= comeco) fim = iso(e.prevista_fixada);
    else fim = somarDias(comeco, e.duracao_dias);
    out.set(e.id, { inicio: comeco, fim });
    inicioAnterior = comeco;
    fimAnterior = e.paralela ? (fim > fimAnterior ? fim : fimAnterior) : fim;
  }
  return out;
}

async function recalcular(processoId) {
  const p = await linha('SELECT id, cronograma_inicio FROM processos WHERE id = $1', [processoId]);
  const etapas = await linhas('SELECT * FROM processo_etapas WHERE processo_id = $1 ORDER BY ordem, id', [processoId]);
  if (!p?.cronograma_inicio || !etapas.length) return;
  const inicio = iso(p.cronograma_inicio);
  const plan = calcular(etapas, inicio, 'planejado');
  const prev = calcular(etapas, inicio, 'previsto');
  for (const e of etapas) {
    await query('UPDATE processo_etapas SET data_planejada = COALESCE(data_planejada, $2), data_prevista = $3 WHERE id = $1',
      [e.id, plan.get(e.id).fim, prev.get(e.id).fim]);
  }
}

async function ler(processoId) {
  const p = await linha('SELECT id, cronograma_inicio FROM processos WHERE id = $1', [processoId]);
  if (!p) falha(404, 'Processo não encontrado.');
  const etapas = (await linhas('SELECT * FROM processo_etapas WHERE processo_id = $1 ORDER BY ordem, id', [processoId])).map((e) => ({
    id: e.id, ordem: e.ordem, nome: e.nome, duracao_dias: e.duracao_dias, paralela: e.paralela, status: e.status, motivo: e.motivo,
    data_planejada: iso(e.data_planejada), data_prevista: iso(e.data_prevista), data_realizada: iso(e.data_realizada),
    data_prometida: iso(e.data_prometida), prevista_fixada: !!e.prevista_fixada,
    atrasada: e.status !== 'concluida' && !!e.data_prevista && iso(e.data_prevista) < hoje(),
    desvio_dias: e.data_planejada && e.data_prevista ? Math.round((new Date(iso(e.data_prevista)) - new Date(iso(e.data_planejada))) / 864e5) : 0,
  }));
  const abertas = etapas.filter((e) => e.status !== 'concluida');
  return {
    inicio: iso(p.cronograma_inicio), etapas,
    resumo: {
      total: etapas.length, concluidas: etapas.length - abertas.length, atrasadas: etapas.filter((e) => e.atrasada).length,
      atual: abertas[0] || null,
      fim_previsto: etapas.length ? etapas.map((e) => e.data_prevista).filter(Boolean).sort().at(-1) : null,
      fim_planejado: etapas.length ? etapas.map((e) => e.data_planejada).filter(Boolean).sort().at(-1) : null,
    },
    modelos: MODELOS_CRONOGRAMA.map((m) => ({ id: m.id, nome: m.nome, etapas: m.etapas.length })),
  };
}

export async function rotasCronograma(req, caminho, corpo, u) {
  const r = caminho.match(/^\/api\/processos\/(\d+)\/cronograma(?:\/(modelo|etapas)(?:\/(\d+))?)?$/);
  if (!r) return null;
  const m = req.method;
  const processoId = Number(r[1]);
  const parte = r[2];
  const etapaId = r[3] ? Number(r[3]) : null;
  exigirJuridico(u);
  // a RLS esconde o processo de quem não pode vê-lo: daqui em diante, 404
  if (!(await linha('SELECT 1 FROM processos WHERE id = $1', [processoId]))) falha(404, 'Processo não encontrado.');

  if (!parte && m === 'GET') return [200, await ler(processoId)];

  if (!parte && m === 'PATCH') {
    exigirAdvogado(u);
    const inicio = dataValida(corpo.inicio, { campo: 'a data de início', obrigatorio: true });
    await transacao(async () => {
      await query('UPDATE processos SET cronograma_inicio = $2 WHERE id = $1', [processoId, inicio]);
      await query('UPDATE processo_etapas SET data_planejada = NULL WHERE processo_id = $1', [processoId]);
      await recalcular(processoId);
    });
    return [200, await ler(processoId)];
  }

  // aplicar um modelo: troca as etapas que ainda não andaram (as concluídas ficam)
  if (parte === 'modelo' && m === 'POST') {
    exigirAdvogado(u);
    const modelo = MODELOS_CRONOGRAMA.find((x) => x.id === corpo.modelo);
    if (!modelo) falha(400, 'Modelo de cronograma não encontrado.');
    const inicio = dataValida(corpo.inicio, { campo: 'a data de início' }) || hoje();
    await transacao(async () => {
      await query(`DELETE FROM processo_etapas WHERE processo_id = $1 AND status <> 'concluida'`, [processoId]);
      const base = (await linha('SELECT COALESCE(max(ordem), 0) AS o FROM processo_etapas WHERE processo_id = $1', [processoId])).o;
      for (const [i, [nome, dias, paralela]] of modelo.etapas.entries()) {
        await query('INSERT INTO processo_etapas (processo_id, ordem, nome, duracao_dias, paralela) VALUES ($1, $2, $3, $4, $5)',
          [processoId, base + i + 1, nome, dias, !!paralela]);
      }
      await query('UPDATE processos SET cronograma_inicio = COALESCE(cronograma_inicio, $2) WHERE id = $1', [processoId, inicio]);
      await recalcular(processoId);
    });
    return [200, await ler(processoId)];
  }

  if (parte === 'etapas' && !etapaId && m === 'POST') {
    exigirAdvogado(u);
    const nome = texto(corpo.nome, { campo: 'o nome da etapa', max: 120, obrigatorio: true });
    const dias = inteiro(corpo.duracao_dias ?? 30, { campo: 'a duração', min: 0, max: 3650 });
    const total = await linha('SELECT count(*)::int AS n, COALESCE(max(ordem), 0) AS o FROM processo_etapas WHERE processo_id = $1', [processoId]);
    if (total.n >= 80) falha(409, 'No máximo 80 etapas por processo.');
    await transacao(async () => {
      await query('INSERT INTO processo_etapas (processo_id, ordem, nome, duracao_dias, paralela) VALUES ($1, $2, $3, $4, $5)',
        [processoId, total.o + 1, nome, dias, corpo.paralela === undefined ? false : booleano(corpo.paralela)]);
      await query('UPDATE processos SET cronograma_inicio = COALESCE(cronograma_inicio, CURRENT_DATE) WHERE id = $1', [processoId]);
      await recalcular(processoId);
    });
    return [201, await ler(processoId)];
  }

  if (parte === 'etapas' && etapaId && (m === 'PATCH' || m === 'DELETE')) {
    const e = await linha('SELECT * FROM processo_etapas WHERE id = $1 AND processo_id = $2', [etapaId, processoId]);
    if (!e) falha(404, 'Etapa não encontrada.');
    if (m === 'DELETE') {
      exigirAdvogado(u);
      await transacao(async () => { await query('DELETE FROM processo_etapas WHERE id = $1', [etapaId]); await recalcular(processoId); });
      return [200, await ler(processoId)];
    }
    const sets = [];
    const vals = [etapaId];
    const definir = (col, v) => { vals.push(v); sets.push(`${col} = $${vals.length}`); };
    // andamento e conclusão: quem trabalha o processo (estagiário inclusive)
    if (corpo.status !== undefined) {
      if (!['pendente', 'andamento', 'concluida'].includes(corpo.status)) falha(400, 'Situação inválida.');
      definir('status', corpo.status);
      if (corpo.status === 'concluida') definir('data_realizada', dataValida(corpo.data_realizada, { campo: 'a data em que concluiu' }) || hoje());
      else definir('data_realizada', null);
    }
    // o plano e as datas: advogado
    const mudaPlano = ['nome', 'duracao_dias', 'paralela', 'prevista', 'data_prometida'].some((k) => corpo[k] !== undefined);
    if (mudaPlano) exigirAdvogado(u);
    if (corpo.nome !== undefined) definir('nome', texto(corpo.nome, { campo: 'o nome da etapa', max: 120, obrigatorio: true }));
    if (corpo.duracao_dias !== undefined) definir('duracao_dias', inteiro(corpo.duracao_dias, { campo: 'a duração', min: 0, max: 3650 }));
    if (corpo.paralela !== undefined) definir('paralela', booleano(corpo.paralela));
    if (corpo.prevista !== undefined || corpo.data_prometida !== undefined) {
      const motivo = texto(corpo.motivo, { campo: 'o motivo da mudança de data', max: 300, obrigatorio: true });
      definir('motivo', motivo);
      if (corpo.prevista !== undefined) definir('prevista_fixada', corpo.prevista ? dataValida(corpo.prevista, { campo: 'a nova data prevista' }) : null);
      if (corpo.data_prometida !== undefined) definir('data_prometida', corpo.data_prometida ? dataValida(corpo.data_prometida, { campo: 'a data prometida' }) : null);
    }
    if (!sets.length) falha(400, 'Nada para mudar.');
    await transacao(async () => {
      await query(`UPDATE processo_etapas SET ${sets.join(', ')} WHERE id = $1`, vals);
      await recalcular(processoId);
    });
    return [200, await ler(processoId)];
  }
  return null;
}

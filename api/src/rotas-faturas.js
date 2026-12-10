// Pré-fatura e fatura (Issue #58, fase 4).
// Fatura = caso + período. Entram as horas já revisadas (aprovadas ou glosadas) que ainda não foram faturadas.
// Regra única para "faturável": hora marcada como faturável é cobrada pelo valor da hora em qualquer regime.
//   por_hora      horas faturáveis, com teto mensal ou total (o que passa do teto é cortado e aparece no cálculo)
//   fixo          valor fixo (por mês ou uma vez) + horas não faturáveis que passam da franquia, pelo valor da hora
//   por_processo  valor por processo do caso (por mês ou uma vez por processo) + horas faturáveis à parte
// Êxito não entra na fatura (depende do resultado; é lançado em Honorários).
// Ao emitir: horas aprovadas viram "faturado", glosadas ficam presas à fatura, e a fatura vira conta a receber em
// Honorários (modalidade 'fatura', "Fatura nº N"). Cancelar devolve as horas para "aprovado" e cancela a conta,
// desde que não haja pagamento registrado.
// Quem fatura precisa ver todos os processos: senão a RLS esconderia horas e a fatura sairia incompleta.
import { linha, linhas, query, transacao } from './db.js';
import { data, falha, inteiro, opcao, texto } from './http.js';
import { registrarAuditoria } from './auditoria.js';
import { exigirFaturar } from './rotas-cobranca.js';
import { minutosCobrados } from './rotas-apontamentos.js';

const valorHoras = (min, vh) => Math.round((min * vh) / 60);
const MAX_HONORARIO = 2147483647; // honorarios.valor_total_centavos é integer

function mesesEntre(de, ate) {
  const meses = [];
  let [a, m] = de.slice(0, 7).split('-').map(Number);
  const [af, mf] = ate.slice(0, 7).split('-').map(Number);
  while (a < af || (a === af && m <= mf)) {
    meses.push(`${a}-${String(m).padStart(2, '0')}`);
    m += 1;
    if (m > 12) { m = 1; a += 1; }
  }
  return meses;
}
const fimDoMes = (mes) => {
  const [a, m] = mes.split('-').map(Number);
  return new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10);
};
const somar = (obj, k, v) => { obj[k] = (obj[k] || 0) + v; };


function lerPeriodo(de, ate) {
  const d = data(de, { campo: 'início do período', obrigatorio: true });
  const a = data(ate, { campo: 'fim do período', obrigatorio: true });
  if (a < d) falha(400, 'O fim do período não pode ser antes do início.');
  if (mesesEntre(d, a).length > 24) falha(400, 'Período longo demais (máximo 24 meses).');
  return [d, a];
}

// memória de cálculo das faturas já emitidas do caso (para teto, franquia, fixo e processos não cobrarem duas vezes)
async function historico(casoId) {
  const fs = await linhas(`SELECT valor_horas_centavos, valor_fixo_centavos, detalhes FROM faturas WHERE caso_id = $1 AND situacao = 'emitida'`, [casoId]);
  const h = { horasPorMes: {}, horasTotal: 0, fixoMeses: new Set(), fixoUnico: false, franquiaPorMes: {}, franquiaTotal: 0 };
  for (const f of fs) {
    const d = f.detalhes || {};
    for (const [m, v] of Object.entries(d.horas_por_mes || {})) somar(h.horasPorMes, m, v);
    h.horasTotal += Number(f.valor_horas_centavos);
    for (const m of d.fixo_meses || []) h.fixoMeses.add(m);
    if (d.fixo_unico) h.fixoUnico = true;
    for (const [m, v] of Object.entries(d.franquia_por_mes || {})) somar(h.franquiaPorMes, m, v);
    h.franquiaTotal += Number(d.franquia_total || 0);
  }
  return h;
}

export async function calcular(casoId, de, ate) {
  const caso = await linha('SELECT k.id, k.cliente_id, k.titulo, k.situacao, k.aberto_em, k.encerrado_em, c.nome AS cliente_nome FROM casos k JOIN clientes c ON c.id = k.cliente_id WHERE k.id = $1', [casoId]);
  if (!caso) falha(404, 'Caso não encontrado.');
  const cob = (await linha('SELECT * FROM casos_cobranca WHERE caso_id = $1', [casoId])) || { regime: 'por_hora' };
  const meses = mesesEntre(de, ate);
  const hist = await historico(casoId);

  const revisados = await linhas(
    `SELECT a.*, us.nome AS usuario_nome FROM apontamentos a JOIN usuarios us ON us.id = a.usuario_id
     WHERE a.caso_id = $1 AND a.data BETWEEN $2 AND $3 AND a.situacao IN ('aprovado', 'glosado') AND a.fatura_id IS NULL
     ORDER BY a.data, a.id`,
    [casoId, de, ate],
  );
  const emAberto = Number((await linha(`SELECT count(*)::int AS n FROM apontamentos WHERE caso_id = $1 AND data BETWEEN $2 AND $3 AND situacao = 'aberto'`, [casoId, de, ate])).n);

  const pendencias = { sem_valor: [], em_aberto: emAberto };
  const itens = [];
  const horasPorMes = {};

  // 1. horas faturáveis (todos os regimes)
  for (const a of revisados) {
    const min = minutosCobrados(a);
    const item = { apontamento_id: a.id, data: a.data, usuario_nome: a.usuario_nome, minutos: a.minutos, minutos_cobrados: min, faturavel: a.faturavel, situacao: a.situacao, valor_hora_centavos: a.valor_hora_centavos, tipo: min === 0 ? 'glosado' : 'coberto', valor_centavos: 0 };
    if (a.faturavel && min > 0) {
      item.tipo = 'hora';
      if (a.valor_hora_centavos == null) pendencias.sem_valor.push(a.id);
      else { item.valor_centavos = valorHoras(min, a.valor_hora_centavos); somar(horasPorMes, a.data.slice(0, 7), item.valor_centavos); }
    }
    itens.push(item);
  }

  // 2. teto (por hora): corta o que passar, considerando o que já foi faturado
  let descontoTeto = 0;
  const horasCobradasPorMes = { ...horasPorMes };
  if (cob.regime === 'por_hora' && cob.teto_centavos) {
    const teto = Number(cob.teto_centavos);
    if (cob.teto_periodo === 'mensal') {
      for (const m of Object.keys(horasPorMes)) {
        const livre = Math.max(0, teto - (hist.horasPorMes[m] || 0));
        if (horasPorMes[m] > livre) { descontoTeto += horasPorMes[m] - livre; horasCobradasPorMes[m] = livre; }
      }
    } else {
      let livre = Math.max(0, teto - hist.horasTotal);
      for (const m of Object.keys(horasPorMes).sort()) {
        const cobrado = Math.min(horasPorMes[m], livre);
        descontoTeto += horasPorMes[m] - cobrado;
        horasCobradasPorMes[m] = cobrado;
        livre -= cobrado;
      }
    }
  }
  const valorHorasTotal = Object.values(horasCobradasPorMes).reduce((s, v) => s + v, 0);

  // 3. fixo + franquia
  let valorFixo = 0;
  const fixoMeses = [];
  let fixoUnico = false;
  let valorExcedente = 0;
  const franquiaPorMes = {};
  let franquiaTotal = 0;
  if (cob.regime === 'fixo') {
    const vf = Number(cob.valor_fixo_centavos);
    if (cob.periodicidade === 'unico') {
      if (!hist.fixoUnico) { valorFixo = vf; fixoUnico = true; }
    } else {
      // só os meses em que o caso existia (aberto_em até encerrado_em)
      const ini = String(caso.aberto_em).slice(0, 7);
      const fim = caso.encerrado_em ? String(caso.encerrado_em).slice(0, 7) : '9999-12';
      for (const m of meses) if (m >= ini && m <= fim && !hist.fixoMeses.has(m)) { valorFixo += vf; fixoMeses.push(m); }
    }
    if (cob.franquia_minutos) {
      const franquia = Number(cob.franquia_minutos);
      const usado = (m) => (cob.periodicidade === 'unico' ? hist.franquiaTotal + franquiaTotal : (hist.franquiaPorMes[m] || 0) + (franquiaPorMes[m] || 0));
      for (const it of itens) {
        if (it.faturavel || it.minutos_cobrados === 0) continue; // faturáveis já foram cobradas por hora
        const m = it.data.slice(0, 7);
        const dentro = Math.min(it.minutos_cobrados, Math.max(0, franquia - usado(m)));
        if (cob.periodicidade === 'unico') franquiaTotal += dentro; else somar(franquiaPorMes, m, dentro);
        const excedente = it.minutos_cobrados - dentro;
        if (excedente > 0) {
          it.tipo = 'excedente';
          it.minutos_excedentes = excedente;
          if (it.valor_hora_centavos == null) pendencias.sem_valor.push(it.apontamento_id);
          else { it.valor_centavos = valorHoras(excedente, it.valor_hora_centavos); valorExcedente += it.valor_centavos; }
        } else it.tipo = 'franquia';
      }
    }
  }

  // 4. por processo
  const processos = [];
  let valorProcessos = 0;
  if (cob.regime === 'por_processo') {
    const vp = Number(cob.valor_por_processo_centavos);
    const ps = await linhas('SELECT id, numero_cnj, criado_em::date AS criado, arquivado_em::date AS arquivado FROM processos WHERE caso_id = $1 ORDER BY id', [casoId]);
    const cobrados = await linhas(
      `SELECT fp.processo_id, fp.competencia FROM faturas_processos fp JOIN faturas f ON f.id = fp.fatura_id WHERE f.situacao = 'emitida' AND fp.processo_id = ANY($1::int[])`,
      [ps.map((p) => p.id)],
    );
    const ja = new Set(cobrados.map((x) => `${x.processo_id}|${x.competencia ? String(x.competencia).slice(0, 7) : 'unico'}`));
    for (const p of ps) {
      if (cob.periodicidade_processo === 'unico') {
        if (!ja.has(`${p.id}|unico`) && p.criado <= ate && (!p.arquivado || p.arquivado >= de)) {
          processos.push({ processo_id: p.id, numero_cnj: p.numero_cnj, competencia: null, valor_centavos: vp });
        }
      } else {
        for (const m of meses) {
          const ativo = p.criado <= fimDoMes(m) && (!p.arquivado || p.arquivado >= `${m}-01`);
          if (ativo && !ja.has(`${p.id}|${m}`)) processos.push({ processo_id: p.id, numero_cnj: p.numero_cnj, competencia: `${m}-01`, valor_centavos: vp });
        }
      }
    }
    valorProcessos = processos.reduce((s, x) => s + x.valor_centavos, 0);
  }

  // 5. despesas reembolsáveis aprovadas (qualquer regime, fora do teto)
  const despesas = await linhas(
    `SELECT d.id AS despesa_id, d.data, d.descricao, d.valor_centavos, us.nome AS usuario_nome, td.nome AS tipo_despesa_nome
     FROM despesas d JOIN usuarios us ON us.id = d.usuario_id LEFT JOIN tipos_despesa td ON td.id = d.tipo_despesa_id
     WHERE d.caso_id = $1 AND d.data BETWEEN $2 AND $3 AND d.situacao = 'aprovado' AND d.reembolsavel AND d.fatura_id IS NULL
     ORDER BY d.data, d.id`,
    [casoId, de, ate],
  );
  const valorDespesas = despesas.reduce((s, x) => s + x.valor_centavos, 0);
  pendencias.despesas_em_aberto = Number((await linha(
    `SELECT count(*)::int AS n FROM despesas WHERE caso_id = $1 AND data BETWEEN $2 AND $3 AND situacao = 'aberto' AND reembolsavel`,
    [casoId, de, ate],
  )).n);

  const total = valorHorasTotal + valorFixo + valorExcedente + valorProcessos + valorDespesas;
  return {
    caso: { id: caso.id, titulo: caso.titulo, cliente_id: caso.cliente_id, cliente_nome: caso.cliente_nome, situacao: caso.situacao },
    periodo: { de, ate, meses },
    regime: cob.regime,
    cobranca: cob,
    itens,
    processos,
    despesas,
    valores: {
      horas_centavos: valorHorasTotal, desconto_teto_centavos: descontoTeto, fixo_centavos: valorFixo,
      excedente_centavos: valorExcedente, processos_centavos: valorProcessos, despesas_centavos: valorDespesas, total_centavos: total,
    },
    pendencias,
    pode_emitir: pendencias.sem_valor.length === 0 && (total > 0 || revisados.length > 0),
    detalhes: {
      horas_por_mes: horasCobradasPorMes, fixo_meses: fixoMeses, fixo_unico: fixoUnico,
      franquia_por_mes: franquiaPorMes, franquia_total: franquiaTotal, franquia_minutos: cob.franquia_minutos ?? null,
      teto_centavos: cob.teto_centavos ?? null, teto_periodo: cob.teto_periodo ?? null,
    },
  };
}

const SELECT_FATURA = `SELECT f.*, k.titulo AS caso_titulo, c.nome AS cliente_nome FROM faturas f JOIN casos k ON k.id = f.caso_id JOIN clientes c ON c.id = f.cliente_id`;
const resumoAuditoria = (f) => ({ fatura_id: f.id, numero: f.numero, caso_id: f.caso_id, periodo_de: f.periodo_de, periodo_ate: f.periodo_ate, valor_total_centavos: Number(f.valor_total_centavos), situacao: f.situacao, honorario_id: f.honorario_id });

export async function rotasFaturas(req, caminho, corpo, u, params) {
  const m = req.method;
  let r;

  if ((r = caminho.match(/^\/api\/casos\/(\d+)\/pre-fatura$/)) && m === 'GET') {
    await exigirFaturar(u);
    const [de, ate] = lerPeriodo(params.get('de'), params.get('ate'));
    const calc = await calcular(Number(r[1]), de, ate);
    delete calc.detalhes;
    return [200, { pre_fatura: calc }];
  }

  if (!caminho.startsWith('/api/faturas')) return null;

  if (caminho === '/api/faturas' && m === 'GET') {
    await exigirFaturar(u);
    const vals = [];
    const where = [];
    const caso = inteiro(params.get('caso'), { campo: 'caso' });
    if (caso) { vals.push(caso); where.push(`f.caso_id = $${vals.length}`); }
    const cliente = inteiro(params.get('cliente'), { campo: 'cliente' });
    if (cliente) { vals.push(cliente); where.push(`f.cliente_id = $${vals.length}`); }
    const sit = opcao(params.get('situacao'), ['emitida', 'cancelada', 'todas'], { campo: 'situação', padrao: 'todas' });
    if (sit !== 'todas') { vals.push(sit); where.push(`f.situacao = $${vals.length}`); }
    const faturas = await linhas(`${SELECT_FATURA} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY f.numero DESC LIMIT 300`, vals);
    return [200, { faturas }];
  }

  if (caminho === '/api/faturas' && m === 'POST') {
    await exigirFaturar(u);
    const casoId = inteiro(corpo.caso_id, { campo: 'o caso', obrigatorio: true });
    const [de, ate] = lerPeriodo(corpo.de, corpo.ate);
    const vencimento = data(corpo.vencimento, { campo: 'vencimento' });
    const observacoes = texto(corpo.observacoes, { campo: 'observações', max: 2000 });
    const fatura = await transacao(async () => {
      // trava o caso: duas emissões simultâneas não cobram as mesmas horas
      if (!(await linha('SELECT id FROM casos WHERE id = $1 FOR UPDATE', [casoId]))) falha(404, 'Caso não encontrado.');
      const calc = await calcular(casoId, de, ate);
      if (calc.pendencias.sem_valor.length) falha(400, 'Há horas faturáveis sem valor da hora. Defina a categoria/tabela e reabra esses lançamentos.', { sem_valor: calc.pendencias.sem_valor });
      if (!calc.pode_emitir) falha(400, 'Nada a faturar neste período.');
      const v = calc.valores;
      // honorarios.valor_total_centavos é integer: acima disso a conta a receber não cabe
      if (v.total_centavos > MAX_HONORARIO) falha(400, 'O total passa do limite de uma conta a receber (R$ 21 milhões). Fature um período menor.');
      // numeração por escritório: trava por conta para duas emissões de casos diferentes não pegarem o mesmo número
      await query('SELECT pg_advisory_xact_lock(5801, conta_atual())');
      const numero = Number((await linha('SELECT COALESCE(max(numero), 0) + 1 AS n FROM faturas')).n);
      const f = await linha(
        `INSERT INTO faturas (numero, caso_id, cliente_id, periodo_de, periodo_ate, regime, valor_horas_centavos, desconto_teto_centavos,
           valor_fixo_centavos, valor_excedente_centavos, valor_processos_centavos, valor_total_centavos, detalhes, vencimento, observacoes, criado_por,
           valor_despesas_centavos)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17) RETURNING *`,
        [numero, casoId, calc.caso.cliente_id, de, ate, calc.regime, v.horas_centavos, v.desconto_teto_centavos, v.fixo_centavos,
          v.excedente_centavos, v.processos_centavos, v.total_centavos, JSON.stringify(calc.detalhes), vencimento, observacoes, u.id,
          v.despesas_centavos],
      );
      const idsDespesas = calc.despesas.map((d) => d.despesa_id);
      if (idsDespesas.length) {
        const res = await query(
          `UPDATE despesas SET fatura_id = $1, situacao = 'faturado', atualizado_em = now()
           WHERE id = ANY($2::int[]) AND fatura_id IS NULL AND situacao = 'aprovado' AND reembolsavel`,
          [f.id, idsDespesas],
        );
        if (res.rowCount !== idsDespesas.length) falha(409, 'Algumas despesas mudaram durante a emissão. Confira a pré-fatura e tente de novo.');
      }
      const ids = calc.itens.map((i) => i.apontamento_id);
      if (ids.length) {
        // só pega o que continua revisado e solto; se algo foi reaberto no meio, desfaz tudo
        const res = await query(
          `UPDATE apontamentos SET fatura_id = $1, situacao = CASE WHEN situacao = 'aprovado' THEN 'faturado' ELSE situacao END, atualizado_em = now()
           WHERE id = ANY($2::int[]) AND fatura_id IS NULL AND situacao IN ('aprovado', 'glosado')`,
          [f.id, ids],
        );
        if (res.rowCount !== ids.length) falha(409, 'Algumas horas mudaram durante a emissão (reabertas ou faturadas). Confira a pré-fatura e tente de novo.');
      }
      for (const p of calc.processos) {
        await query('INSERT INTO faturas_processos (fatura_id, processo_id, competencia, valor_centavos) VALUES ($1, $2, $3, $4)', [f.id, p.processo_id, p.competencia, p.valor_centavos]);
      }
      if (v.total_centavos > 0) {
        const h = await linha(
          `INSERT INTO honorarios (cliente_id, processo_id, descricao, modalidade, valor_total_centavos, parcelas, vencimento, criado_por)
           VALUES ($1, NULL, $2, 'fatura', $3, 1, $4, $5) RETURNING id`,
          [calc.caso.cliente_id, `Fatura nº ${numero} (${de} a ${ate})`, v.total_centavos, vencimento, u.id],
        );
        await query('UPDATE faturas SET honorario_id = $2 WHERE id = $1', [f.id, h.id]);
      }
      return linha(`${SELECT_FATURA} WHERE f.id = $1`, [f.id]);
    });
    await registrarAuditoria({ usuario: u, acao: 'fatura.emitir', entidade: 'fatura', entidadeId: fatura.id, depois: resumoAuditoria(fatura), req });
    return [201, { fatura }];
  }

  if ((r = caminho.match(/^\/api\/faturas\/(\d+)$/)) && m === 'GET') {
    await exigirFaturar(u);
    const f = await linha(`${SELECT_FATURA} WHERE f.id = $1`, [Number(r[1])]);
    if (!f) falha(404, 'Fatura não encontrada.');
    const apontamentos = await linhas(
      `SELECT a.id, a.data, a.usuario_id, us.nome AS usuario_nome, a.minutos, a.minutos_faturados, a.faturavel, a.situacao, a.valor_hora_centavos, a.descricao
       FROM apontamentos a JOIN usuarios us ON us.id = a.usuario_id WHERE a.fatura_id = $1 ORDER BY a.data, a.id`,
      [f.id],
    );
    const processos = await linhas(
      `SELECT fp.processo_id, p.numero_cnj, fp.competencia, fp.valor_centavos FROM faturas_processos fp JOIN processos p ON p.id = fp.processo_id
       WHERE fp.fatura_id = $1 ORDER BY fp.competencia NULLS FIRST, fp.processo_id`,
      [f.id],
    );
    const despesas = await linhas(
      `SELECT d.id, d.data, us.nome AS usuario_nome, td.nome AS tipo_despesa_nome, d.descricao, d.valor_centavos
       FROM despesas d JOIN usuarios us ON us.id = d.usuario_id LEFT JOIN tipos_despesa td ON td.id = d.tipo_despesa_id
       WHERE d.fatura_id = $1 ORDER BY d.data, d.id`,
      [f.id],
    );
    return [200, { fatura: f, apontamentos, processos, despesas }];
  }

  if ((r = caminho.match(/^\/api\/faturas\/(\d+)\/cancelar$/)) && m === 'POST') {
    await exigirFaturar(u);
    const id = Number(r[1]);
    const motivo = texto(corpo.motivo, { campo: 'o motivo do cancelamento', max: 500, obrigatorio: true });
    const antes = await linha(`${SELECT_FATURA} WHERE f.id = $1`, [id]);
    if (!antes) falha(404, 'Fatura não encontrada.');
    if (antes.situacao !== 'emitida') falha(409, 'Esta fatura já está cancelada.');
    await transacao(async () => {
      // relê com trava: dois cancelamentos ou cancelamento + pagamento ao mesmo tempo
      const f = await linha('SELECT situacao, honorario_id FROM faturas WHERE id = $1 FOR UPDATE', [id]);
      if (f.situacao !== 'emitida') falha(409, 'Esta fatura já está cancelada.');
      if (f.honorario_id) {
        await query('SELECT id FROM honorarios WHERE id = $1 FOR UPDATE', [f.honorario_id]);
        const pg = await linha('SELECT count(*)::int AS n FROM honorarios_pagamentos WHERE honorario_id = $1', [f.honorario_id]);
        if (pg.n > 0) falha(409, 'Esta fatura já tem pagamento registrado em Honorários. Estorne o pagamento antes de cancelar.');
        await query(`UPDATE honorarios SET situacao = 'cancelado', atualizado_em = now() WHERE id = $1`, [f.honorario_id]);
      }
      await query(
        `UPDATE apontamentos SET fatura_id = NULL, situacao = CASE WHEN situacao = 'faturado' THEN 'aprovado' ELSE situacao END, atualizado_em = now()
         WHERE fatura_id = $1`,
        [id],
      );
      await query(`UPDATE despesas SET fatura_id = NULL, situacao = 'aprovado', atualizado_em = now() WHERE fatura_id = $1`, [id]);
      await query(`UPDATE faturas SET situacao = 'cancelada', motivo_cancelamento = $2, cancelada_em = now() WHERE id = $1`, [id, motivo]);
    });
    const depois = await linha(`${SELECT_FATURA} WHERE f.id = $1`, [id]);
    await registrarAuditoria({ usuario: u, acao: 'fatura.cancelar', entidade: 'fatura', entidadeId: id, antes: resumoAuditoria(antes), depois: resumoAuditoria(depois), req });
    return [200, { fatura: depois }];
  }

  return null;
}

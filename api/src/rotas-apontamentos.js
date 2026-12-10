// Lançamento de horas (Issue #58, fase 3).
// Quem lança: toda a equipe (advogado, estagiário, secretaria), sempre num caso ativo; processo opcional
// (precisa ser do caso e visível para quem lança, pela RLS de processos).
// Quem vê: as próprias horas; com aprovar_horas, também as dos casos em que é responsável;
// com aprovar_horas_todos ou faturar (e o dono), todas. Valores em R$ só com gerir_cobranca ou faturar.
// O valor da hora é congelado no lançamento (resolverValorHora); só muda se a data mudar.
import { linha, linhas, query, transacao } from './db.js';
import { data, falha, inteiro, opcao, texto } from './http.js';
import { hoje } from './datas.js';
import { registrarAuditoria } from './auditoria.js';
import { arredondarMinutos, permissoesDe, resolverValorHora, unidadeMinutos } from './rotas-cobranca.js';

const MAX_TOTAIS = 20000; // linhas lidas para somar os totais (a lista devolve só a primeira página)

const SITUACOES = ['aberto', 'aprovado', 'glosado', 'faturado'];
const AGRUPAR = { cliente: 'k.cliente_id', caso: 'a.caso_id', usuario: 'a.usuario_id' };

export async function escopoDe(u) {
  const p = await permissoesDe(u);
  return {
    verTodos: p.has('aprovar_horas_todos') || p.has('faturar'),
    verResponsavel: p.has('aprovar_horas'),
    verValores: p.has('gerir_cobranca') || p.has('faturar'),
    lancarPorOutros: p.has('aprovar_horas_todos'),
    aprovaTodos: p.has('aprovar_horas_todos'),
    aprovaResponsavel: p.has('aprovar_horas'),
    dono: u.papel === 'dono',
  };
}

// revisão: aprovar_horas_todos em qualquer caso; aprovar_horas nos casos em que é responsável.
// Ninguém revisa as próprias horas, exceto o dono (escritório de uma pessoa só).
function exigirRevisor(a, u, esc) {
  const pode = esc.aprovaTodos || (esc.aprovaResponsavel && a.caso_responsavel_id === u.id);
  if (!pode) falha(403, 'Você não revisa horas deste caso.');
  if (a.usuario_id === u.id && !esc.dono) falha(403, 'Ninguém revisa as próprias horas. Peça a outra pessoa com permissão.');
  // quem lançou em nome de outra pessoa também não revisa (senão lança e aprova sozinho)
  if (a.criado_por === u.id && !esc.dono) falha(403, 'Você lançou estas horas; peça a outra pessoa com permissão para revisar.');
}

// Valor da hora que ficou nulo no lançamento (sem categoria/tabela na época): na revisão tenta de novo com a
// configuração atual, para que "defina a tabela e reabra/aprove" resolva a pendência da fatura.
async function valorPendente(a) {
  if (a.valor_hora_centavos != null) return [null, null];
  const v = await resolverValorHora(a.caso_id, a.usuario_id, a.data);
  return [v.valor_hora_centavos, v.origem];
}
const setValorPendente = (pv, po) => `valor_hora_centavos = COALESCE(valor_hora_centavos, $${pv}::int),
  valor_origem = CASE WHEN valor_hora_centavos IS NULL THEN COALESCE($${po}::text, valor_origem) ELSE valor_origem END`;
const MUDOU = 'O lançamento mudou enquanto você revisava (outra revisão ou fatura). Atualize a tela.';

// minutos que vão para a cobrança: glosado = 0; aprovado com ajuste = minutos_faturados
const COBRADOS_SQL = "(CASE WHEN a.situacao = 'glosado' THEN 0 ELSE COALESCE(a.minutos_faturados, a.minutos) END)";
export const minutosCobrados = (a) => (a.situacao === 'glosado' ? 0 : (a.minutos_faturados ?? a.minutos));

// filtro de visibilidade (além da RLS): $1 é sempre o id de quem pergunta
export function filtroEscopo(esc) {
  if (esc.verTodos) return '$1::int IS NOT NULL'; // sempre verdadeiro, mas mantém o $1 na consulta
  if (esc.verResponsavel) return '(a.usuario_id = $1 OR k.responsavel_id = $1)';
  return 'a.usuario_id = $1';
}

const valorTotal = (minutos, valorHora) => (valorHora == null ? null : Math.round((minutos * valorHora) / 60));

const SELECT_APONTAMENTO = `SELECT a.*, k.titulo AS caso_titulo, k.cliente_id, c.nome AS cliente_nome, k.responsavel_id AS caso_responsavel_id,
    p.numero_cnj, us.nome AS usuario_nome, ta.nome AS tipo_atividade_nome
  FROM apontamentos a
  JOIN casos k ON k.id = a.caso_id
  JOIN clientes c ON c.id = k.cliente_id
  JOIN usuarios us ON us.id = a.usuario_id
  LEFT JOIN processos p ON p.id = a.processo_id
  LEFT JOIN tipos_atividade ta ON ta.id = a.tipo_atividade_id`;

// tipo de atividade é opcional; quando vem, precisa existir e estar ativo (inativo só fica onde já estava)
async function tipoAtividade(v, atual = null) {
  const id = inteiro(v, { campo: 'o tipo de atividade' });
  if (!id || id === atual) return id;
  if (!(await linha('SELECT 1 FROM tipos_atividade WHERE id = $1 AND ativo', [id]))) falha(400, 'Tipo de atividade não encontrado ou desativado.');
  return id;
}

function formatar(a, esc) {
  const base = {
    id: a.id, caso_id: a.caso_id, caso_titulo: a.caso_titulo, cliente_id: a.cliente_id, cliente_nome: a.cliente_nome,
    processo_id: a.processo_id, numero_cnj: a.numero_cnj || null, usuario_id: a.usuario_id, usuario_nome: a.usuario_nome,
    tipo_atividade_id: a.tipo_atividade_id ?? null, tipo_atividade_nome: a.tipo_atividade_nome ?? null,
    data: a.data, minutos: a.minutos, minutos_cobrados: minutosCobrados(a), descricao: a.descricao, faturavel: a.faturavel, situacao: a.situacao,
    revisao_motivo: a.revisao_motivo, revisado_por: a.revisado_por, revisado_em: a.revisado_em, fatura_id: a.fatura_id,
    criado_em: a.criado_em, atualizado_em: a.atualizado_em,
  };
  if (!esc.verValores) return base;
  return { ...base, valor_hora_centavos: a.valor_hora_centavos, valor_origem: a.valor_origem, valor_centavos: a.faturavel ? valorTotal(minutosCobrados(a), a.valor_hora_centavos) : 0 };
}

const resumoAuditoria = (a) => ({ apontamento_id: a.id, caso_id: a.caso_id, processo_id: a.processo_id, usuario_id: a.usuario_id, data: a.data, minutos: a.minutos, minutos_faturados: a.minutos_faturados ?? null, faturavel: a.faturavel, situacao: a.situacao, valor_hora_centavos: a.valor_hora_centavos, fatura_id: a.fatura_id ?? null });

export async function casoAtivo(id) {
  const k = await linha('SELECT id, situacao, responsavel_id FROM casos WHERE id = $1', [id]);
  if (!k) falha(400, 'Caso não encontrado.');
  if (k.situacao !== 'ativo') falha(400, 'Caso encerrado não recebe lançamentos.');
  return k;
}
export async function processoDoCaso(processoId, casoId) {
  if (!processoId) return null;
  const p = await linha('SELECT id, caso_id FROM processos WHERE id = $1', [processoId]); // RLS: só processos visíveis
  if (!p) falha(400, 'Processo não encontrado.');
  if (p.caso_id !== casoId) falha(400, 'Este processo não pertence ao caso.');
  return p.id;
}
// faturável por padrão conforme o regime: por hora (ou sem regime definido) sim; fixo e por processo não
async function faturavelPadrao(casoId) {
  const c = await linha('SELECT regime FROM casos_cobranca WHERE caso_id = $1', [casoId]);
  return !c || c.regime === 'por_hora';
}

async function buscar(id, u, esc) {
  const a = await linha(`${SELECT_APONTAMENTO} WHERE a.id = $2 AND ${filtroEscopo(esc)}`, [u.id, id]);
  if (!a) falha(404, 'Lançamento não encontrado.');
  return a;
}
function exigirEditavel(a, u, esc) {
  if (a.situacao !== 'aberto') falha(409, 'Lançamento já revisado ou faturado não pode ser alterado.');
  const dono = a.usuario_id === u.id || a.criado_por === u.id;
  if (!dono && !esc.lancarPorOutros) falha(403, 'Só quem lançou (ou quem aprova horas de todos) altera este lançamento.');
}

function filtrosLista(params, esc, u) {
  const vals = [u.id];
  const where = [filtroEscopo(esc)];
  const add = (sql, v) => { vals.push(v); where.push(sql.replace('$?', `$${vals.length}`)); };
  const de = data(params.get('de'), { campo: 'data inicial' });
  const ate = data(params.get('ate'), { campo: 'data final' });
  if (de && ate && ate < de) falha(400, 'A data final não pode ser antes da inicial.');
  if (de) add('a.data >= $?', de);
  if (ate) add('a.data <= $?', ate);
  const caso = inteiro(params.get('caso'), { campo: 'caso' });
  if (caso) add('a.caso_id = $?', caso);
  const cliente = inteiro(params.get('cliente'), { campo: 'cliente' });
  if (cliente) add('k.cliente_id = $?', cliente);
  const usuario = inteiro(params.get('usuario'), { campo: 'profissional' });
  if (usuario) add('a.usuario_id = $?', usuario);
  const sit = opcao(params.get('situacao'), [...SITUACOES, 'todos'], { campo: 'situação', padrao: 'todos' });
  if (sit !== 'todos') add('a.situacao = $?', sit);
  const fat = opcao(params.get('faturavel'), ['sim', 'nao', 'todos'], { campo: 'faturável', padrao: 'todos' });
  if (fat !== 'todos') where.push(fat === 'sim' ? 'a.faturavel' : 'NOT a.faturavel');
  return { vals, where: where.join(' AND ') };
}

export async function rotasApontamentos(req, caminho, corpo, u, params) {
  if (!caminho.startsWith('/api/apontamentos')) return null;
  const m = req.method;
  let r;

  // casos ativos para escolher no lançamento (toda a equipe, inclusive secretaria)
  if (caminho === '/api/apontamentos/casos' && m === 'GET') {
    const casos = await linhas(
      `SELECT k.id, k.titulo, k.codigo, k.cliente_id, c.nome AS cliente_nome
       FROM casos k JOIN clientes c ON c.id = k.cliente_id WHERE k.situacao = 'ativo' ORDER BY c.nome, k.titulo LIMIT 500`,
    );
    return [200, { casos }];
  }
  if ((r = caminho.match(/^\/api\/apontamentos\/casos\/(\d+)\/processos$/)) && m === 'GET') {
    const processos = await linhas('SELECT id, numero_cnj FROM processos WHERE caso_id = $1 AND arquivado_em IS NULL ORDER BY id DESC', [Number(r[1])]);
    return [200, { processos }];
  }

  if (caminho === '/api/apontamentos' && m === 'GET') {
    const esc = await escopoDe(u);
    const { vals, where } = filtrosLista(params, esc, u);
    // Totais sobre TODAS as linhas do filtro (até MAX_TOTAIS), não só sobre a página da lista: antes o resumo era a soma
    // das primeiras N linhas e ficava menor que o real, sem aviso, quando o escritório passava do limite.
    const rows = await linhas(`${SELECT_APONTAMENTO} WHERE ${where} ORDER BY a.data DESC, a.id DESC LIMIT ${MAX_TOTAIS + 1}`, vals);
    const todos = rows.slice(0, MAX_TOTAIS).map((a) => formatar(a, esc));
    const totais = {
      minutos: todos.reduce((s, a) => s + a.minutos, 0),
      minutos_faturaveis: todos.filter((a) => a.faturavel).reduce((s, a) => s + a.minutos_cobrados, 0),
      quantidade: todos.length,
      truncado: rows.length > MAX_TOTAIS,
    };
    if (esc.verValores) totais.valor_centavos = todos.reduce((s, a) => s + (a.valor_centavos || 0), 0);
    return [200, { apontamentos: todos.slice(0, 500), totais }];
  }

  if (caminho === '/api/apontamentos' && m === 'POST') {
    const esc = await escopoDe(u);
    const casoId = inteiro(corpo.caso_id, { campo: 'o caso', obrigatorio: true });
    await casoAtivo(casoId);
    const processoId = await processoDoCaso(inteiro(corpo.processo_id, { campo: 'processo' }), casoId);
    let usuarioId = inteiro(corpo.usuario_id, { campo: 'o profissional' }) ?? u.id;
    if (usuarioId !== u.id) {
      if (!esc.lancarPorOutros) falha(403, 'Você só lança as suas próprias horas.');
      if (!(await linha('SELECT 1 FROM usuarios WHERE id = $1 AND conta_id = $2 AND ativo', [usuarioId, u.conta_id]))) falha(400, 'Profissional não encontrado na equipe.');
    }
    const dia = data(corpo.data, { campo: 'data' }) || hoje();
    if (dia > hoje()) falha(400, 'Não dá para lançar horas no futuro.');
    // unidade mínima do escritório: arredonda para cima (1:20 com unidade 15 vira 1:30)
    const minutos = arredondarMinutos(inteiro(corpo.minutos, { campo: 'o tempo (minutos)', min: 1, max: 1440, obrigatorio: true }), await unidadeMinutos(casoId));
    const descricao = texto(corpo.descricao, { campo: 'a descrição da atividade', max: 2000, obrigatorio: true });
    const faturavel = corpo.faturavel === undefined ? await faturavelPadrao(casoId) : corpo.faturavel === true;
    const tipoId = await tipoAtividade(corpo.tipo_atividade_id);
    const valor = await resolverValorHora(casoId, usuarioId, dia);
    const novo = await linha(
      `INSERT INTO apontamentos (caso_id, processo_id, usuario_id, data, minutos, descricao, faturavel, valor_hora_centavos, valor_origem, criado_por, tipo_atividade_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
      [casoId, processoId, usuarioId, dia, minutos, descricao, faturavel, valor.valor_hora_centavos, valor.origem, u.id, tipoId],
    );
    const a = await linha(`${SELECT_APONTAMENTO} WHERE a.id = $1`, [novo.id]);
    await registrarAuditoria({ usuario: u, acao: 'apontamento.criar', entidade: 'apontamento', entidadeId: a.id, depois: resumoAuditoria(a), req });
    return [201, { apontamento: formatar(a, esc) }];
  }

  if (caminho === '/api/apontamentos/resumo' && m === 'GET') {
    const esc = await escopoDe(u);
    const agrupar = opcao(params.get('agrupar'), Object.keys(AGRUPAR), { campo: 'agrupar', padrao: 'caso' });
    const { vals, where } = filtrosLista(params, esc, u);
    const chave = AGRUPAR[agrupar];
    const nome = { cliente: 'min(c.nome)', caso: 'min(k.titulo)', usuario: 'min(us.nome)' }[agrupar];
    const grupos = await linhas(
      `SELECT ${chave} AS id, ${nome} AS nome, sum(a.minutos)::int AS minutos,
         COALESCE(sum(${COBRADOS_SQL}) FILTER (WHERE a.faturavel), 0)::int AS minutos_faturaveis,
         COALESCE(sum(round(${COBRADOS_SQL} * a.valor_hora_centavos / 60.0)) FILTER (WHERE a.faturavel), 0)::bigint AS valor_centavos,
         count(*) FILTER (WHERE a.faturavel AND a.valor_hora_centavos IS NULL)::int AS sem_valor
       FROM apontamentos a JOIN casos k ON k.id = a.caso_id JOIN clientes c ON c.id = k.cliente_id JOIN usuarios us ON us.id = a.usuario_id
       WHERE ${where} GROUP BY ${chave} ORDER BY minutos DESC`,
      vals,
    );
    return [200, {
      agrupar,
      grupos: grupos.map((g) => (esc.verValores ? g : { id: g.id, nome: g.nome, minutos: g.minutos, minutos_faturaveis: g.minutos_faturaveis })),
    }];
  }

  // ---------- revisão (fase 4) ----------
  if (caminho === '/api/apontamentos/aprovar-lote' && m === 'POST') {
    const esc = await escopoDe(u);
    if (!Array.isArray(corpo.ids) || !corpo.ids.length) falha(400, 'Informe os lançamentos (ids).');
    if (corpo.ids.length > 500) falha(400, 'No máximo 500 lançamentos por vez.');
    const ids = [...new Set(corpo.ids.map((x) => inteiro(x, { campo: 'lançamento', obrigatorio: true })))];
    const alvos = [];
    for (const id of ids) {
      const a = await buscar(id, u, esc);
      if (a.situacao !== 'aberto') falha(409, `O lançamento ${id} não está em aberto.`);
      exigirRevisor(a, u, esc);
      a.valorPendente = await valorPendente(a);
      alvos.push(a);
    }
    await transacao(async () => {
      for (const a of alvos) {
        const res = await query(
          `UPDATE apontamentos SET situacao = 'aprovado', minutos_faturados = NULL, revisao_motivo = NULL, revisado_por = $2, revisado_em = now(),
             ${setValorPendente(3, 4)}, atualizado_em = now()
           WHERE id = $1 AND situacao = 'aberto'`,
          [a.id, u.id, ...a.valorPendente],
        );
        if (!res.rowCount) falha(409, `${MUDOU} (lançamento ${a.id})`);
      }
    });
    for (const a of alvos) {
      await registrarAuditoria({ usuario: u, acao: 'apontamento.aprovar', entidade: 'apontamento', entidadeId: a.id, antes: resumoAuditoria(a), depois: { ...resumoAuditoria(a), situacao: 'aprovado' }, req });
    }
    return [200, { aprovados: alvos.length }];
  }

  if ((r = caminho.match(/^\/api\/apontamentos\/(\d+)\/(aprovar|glosar|reabrir)$/)) && m === 'POST') {
    const id = Number(r[1]);
    const acao = r[2];
    const esc = await escopoDe(u);
    const atual = await buscar(id, u, esc);
    exigirRevisor(atual, u, esc);
    if (acao === 'reabrir') {
      if (atual.fatura_id) falha(409, 'Lançamento preso a uma fatura: cancele a fatura antes.');
      if (!['aprovado', 'glosado'].includes(atual.situacao)) falha(409, atual.situacao === 'faturado' ? 'Lançamento faturado: cancele a fatura antes.' : 'O lançamento já está em aberto.');
      // condição no próprio UPDATE: se uma fatura pegou o lançamento entre a leitura e aqui, não reabre
      const res = await query(
        `UPDATE apontamentos SET situacao = 'aberto', minutos_faturados = NULL, revisao_motivo = NULL, revisado_por = NULL, revisado_em = NULL,
           ${setValorPendente(2, 3)}, atualizado_em = now()
         WHERE id = $1 AND fatura_id IS NULL AND situacao IN ('aprovado', 'glosado')`,
        [id, ...(await valorPendente(atual))],
      );
      if (!res.rowCount) falha(409, MUDOU);
    } else {
      if (atual.situacao !== 'aberto') falha(409, 'Só lançamento em aberto pode ser revisado. Reabra antes.');
      const motivo = texto(corpo.motivo, { campo: 'o motivo', max: 500, obrigatorio: acao === 'glosar' });
      let minutosFaturados = null;
      if (acao === 'aprovar' && corpo.minutos_faturados !== undefined && corpo.minutos_faturados !== null) {
        minutosFaturados = Math.min(atual.minutos, arredondarMinutos(inteiro(corpo.minutos_faturados, { campo: 'os minutos cobrados', min: 0, max: atual.minutos }), await unidadeMinutos(atual.caso_id)));
        if (minutosFaturados === atual.minutos) minutosFaturados = null;
        if (minutosFaturados !== null && !motivo) falha(400, 'Informe o motivo do ajuste.');
      }
      const res = await query(
        `UPDATE apontamentos SET situacao = $2, minutos_faturados = $3, revisao_motivo = $4, revisado_por = $5, revisado_em = now(),
           ${setValorPendente(6, 7)}, atualizado_em = now()
         WHERE id = $1 AND situacao = 'aberto'`,
        [id, acao === 'glosar' ? 'glosado' : 'aprovado', minutosFaturados, motivo, u.id, ...(await valorPendente(atual))],
      );
      if (!res.rowCount) falha(409, MUDOU);
    }
    const depois = await linha(`${SELECT_APONTAMENTO} WHERE a.id = $1`, [id]);
    await registrarAuditoria({ usuario: u, acao: `apontamento.${acao}`, entidade: 'apontamento', entidadeId: id, antes: resumoAuditoria(atual), depois: resumoAuditoria(depois), req });
    return [200, { apontamento: formatar(depois, esc) }];
  }

  if ((r = caminho.match(/^\/api\/apontamentos\/(\d+)$/))) {
    const id = Number(r[1]);
    const esc = await escopoDe(u);
    const atual = await buscar(id, u, esc);
    if (m === 'GET') return [200, { apontamento: formatar(atual, esc) }];
    if (m === 'PATCH') {
      exigirEditavel(atual, u, esc);
      const sets = [];
      const vals = [id];
      const definir = (col, v) => { vals.push(v); sets.push(`${col} = $${vals.length}`); };
      if (corpo.processo_id !== undefined) definir('processo_id', await processoDoCaso(inteiro(corpo.processo_id, { campo: 'processo' }), atual.caso_id));
      if (corpo.minutos !== undefined) definir('minutos', arredondarMinutos(inteiro(corpo.minutos, { campo: 'o tempo (minutos)', min: 1, max: 1440, obrigatorio: true }), await unidadeMinutos(atual.caso_id)));
      if (corpo.descricao !== undefined) definir('descricao', texto(corpo.descricao, { campo: 'a descrição da atividade', max: 2000, obrigatorio: true }));
      if (corpo.faturavel !== undefined) definir('faturavel', corpo.faturavel === true);
      if (corpo.tipo_atividade_id !== undefined) definir('tipo_atividade_id', await tipoAtividade(corpo.tipo_atividade_id, atual.tipo_atividade_id));
      if (corpo.data !== undefined) {
        const dia = data(corpo.data, { campo: 'data', obrigatorio: true });
        if (dia > hoje()) falha(400, 'Não dá para lançar horas no futuro.');
        if (dia !== atual.data) {
          const valor = await resolverValorHora(atual.caso_id, atual.usuario_id, dia); // nova data, novo valor vigente
          definir('data', dia);
          definir('valor_hora_centavos', valor.valor_hora_centavos);
          definir('valor_origem', valor.origem);
        }
      }
      if (!sets.length) falha(400, 'Nada para alterar.');
      sets.push('atualizado_em = now()');
      const res = await query(`UPDATE apontamentos SET ${sets.join(', ')} WHERE id = $1 AND situacao = 'aberto' AND fatura_id IS NULL`, vals);
      if (!res.rowCount) falha(409, MUDOU);
      const depois = await linha(`${SELECT_APONTAMENTO} WHERE a.id = $1`, [id]);
      await registrarAuditoria({ usuario: u, acao: 'apontamento.editar', entidade: 'apontamento', entidadeId: id, antes: resumoAuditoria(atual), depois: resumoAuditoria(depois), req });
      return [200, { apontamento: formatar(depois, esc) }];
    }
    if (m === 'DELETE') {
      exigirEditavel(atual, u, esc);
      const res = await query("DELETE FROM apontamentos WHERE id = $1 AND situacao = 'aberto' AND fatura_id IS NULL", [id]);
      if (!res.rowCount) falha(409, MUDOU);
      await registrarAuditoria({ usuario: u, acao: 'apontamento.excluir', entidade: 'apontamento', entidadeId: id, antes: resumoAuditoria(atual), req });
      return [200, { ok: true }];
    }
  }

  return null;
}

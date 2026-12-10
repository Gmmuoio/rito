// Despesas do caso (Issue #58): custas, cópias, deslocamento etc. lançadas num caso (processo opcional).
// Mesmo escopo e mesma revisão das horas: quem vê as horas de alguém vê as despesas dela; aprovar_horas revisa
// nos casos em que é responsável; aprovar_horas_todos em todos; ninguém revisa a própria (salvo o dono).
// Reembolsável = cobrar do cliente: aprovada e sem fatura, entra na próxima fatura do caso (bloco Despesas).
// Pago pelo profissional: depois de aprovada fica "a reembolsar" até alguém com faturar marcar como pago.
// Glosada: não vai para a fatura nem é reembolsada.
import { linha, linhas, query, transacao } from './db.js';
import { data, falha, inteiro, opcao, texto } from './http.js';
import { hoje } from './datas.js';
import { registrarAuditoria } from './auditoria.js';
import { exigirFaturar } from './rotas-cobranca.js';
import { casoAtivo, escopoDe, filtroEscopo, processoDoCaso } from './rotas-apontamentos.js';

const MAX_TOTAIS = 20000; // linhas lidas para somar os totais (a lista devolve só a primeira página)

const SITUACOES = ['aberto', 'aprovado', 'glosado', 'faturado'];
const MAX_VALOR = 100000000; // R$ 1 milhão por despesa
const MUDOU = 'A despesa mudou enquanto você mexia nela (outra revisão ou fatura). Atualize a tela.';

const SELECT_DESPESA = `SELECT d.*, k.titulo AS caso_titulo, k.cliente_id, c.nome AS cliente_nome, k.responsavel_id AS caso_responsavel_id,
    p.numero_cnj, us.nome AS usuario_nome, td.nome AS tipo_despesa_nome, doc.nome_arquivo AS comprovante_nome
  FROM despesas d
  JOIN casos k ON k.id = d.caso_id
  JOIN clientes c ON c.id = k.cliente_id
  JOIN usuarios us ON us.id = d.usuario_id
  LEFT JOIN processos p ON p.id = d.processo_id
  LEFT JOIN tipos_despesa td ON td.id = d.tipo_despesa_id
  LEFT JOIN documentos_arquivos doc ON doc.id = d.comprovante_id`;

// o filtro de escopo das horas usa o alias "a"; aqui a tabela é "d"
const escopoSql = (esc) => filtroEscopo(esc).replaceAll('a.usuario_id', 'd.usuario_id');

function formatar(d) {
  return {
    id: d.id, caso_id: d.caso_id, caso_titulo: d.caso_titulo, cliente_id: d.cliente_id, cliente_nome: d.cliente_nome,
    processo_id: d.processo_id, numero_cnj: d.numero_cnj || null, usuario_id: d.usuario_id, usuario_nome: d.usuario_nome,
    data: d.data, tipo_despesa_id: d.tipo_despesa_id, tipo_despesa_nome: d.tipo_despesa_nome || null, descricao: d.descricao,
    valor_centavos: d.valor_centavos, reembolsavel: d.reembolsavel, pago_por: d.pago_por, reembolso_situacao: d.reembolso_situacao,
    reembolsado_em: d.reembolsado_em, comprovante_id: d.comprovante_id, comprovante_nome: d.comprovante_nome || null,
    situacao: d.situacao, revisao_motivo: d.revisao_motivo, revisado_por: d.revisado_por, revisado_em: d.revisado_em,
    fatura_id: d.fatura_id, criado_em: d.criado_em, atualizado_em: d.atualizado_em,
  };
}
const resumoAuditoria = (d) => ({ despesa_id: d.id, caso_id: d.caso_id, processo_id: d.processo_id, usuario_id: d.usuario_id, data: d.data, valor_centavos: d.valor_centavos, reembolsavel: d.reembolsavel, pago_por: d.pago_por, reembolso_situacao: d.reembolso_situacao, situacao: d.situacao, fatura_id: d.fatura_id ?? null });

async function buscar(id, u, esc) {
  const d = await linha(`${SELECT_DESPESA} WHERE d.id = $2 AND ${escopoSql(esc)}`, [u.id, id]);
  if (!d) falha(404, 'Despesa não encontrada.');
  return d;
}
function exigirEditavel(d, u, esc) {
  if (d.situacao !== 'aberto') falha(409, 'Despesa já revisada ou faturada não pode ser alterada.');
  if (d.usuario_id !== u.id && d.criado_por !== u.id && !esc.lancarPorOutros) falha(403, 'Só quem lançou (ou quem aprova horas de todos) altera esta despesa.');
}
function exigirRevisor(d, u, esc) {
  const pode = esc.aprovaTodos || (esc.aprovaResponsavel && d.caso_responsavel_id === u.id);
  if (!pode) falha(403, 'Você não revisa despesas deste caso.');
  if ((d.usuario_id === u.id || d.criado_por === u.id) && !esc.dono) falha(403, 'Ninguém revisa a própria despesa. Peça a outra pessoa com permissão.');
}

async function tipoDespesa(v, atual = null) {
  const id = inteiro(v, { campo: 'o tipo de despesa' });
  if (!id || id === atual) return id;
  if (!(await linha('SELECT 1 FROM tipos_despesa WHERE id = $1 AND ativo', [id]))) falha(400, 'Tipo de despesa não encontrado ou desativado.');
  return id;
}
async function comprovante(v, clienteId) {
  const id = inteiro(v, { campo: 'o comprovante' });
  if (!id) return null;
  const doc = await linha('SELECT id, cliente_id FROM documentos_arquivos WHERE id = $1', [id]); // RLS
  if (!doc) falha(400, 'Comprovante não encontrado.');
  if (doc.cliente_id && doc.cliente_id !== clienteId) falha(400, 'O comprovante é de outro cliente.');
  return id;
}
const valor = (v) => inteiro(v, { campo: 'o valor da despesa', min: 1, max: MAX_VALOR, obrigatorio: true });
const pagoPor = (v) => opcao(v, ['escritorio', 'profissional'], { campo: 'quem pagou', padrao: 'escritorio' });

function filtrosLista(params, esc, u) {
  const vals = [u.id];
  const where = [escopoSql(esc)];
  const add = (sql, v) => { vals.push(v); where.push(sql.replace('$?', `$${vals.length}`)); };
  const de = data(params.get('de'), { campo: 'data inicial' });
  const ate = data(params.get('ate'), { campo: 'data final' });
  if (de && ate && ate < de) falha(400, 'A data final não pode ser antes da inicial.');
  if (de) add('d.data >= $?', de);
  if (ate) add('d.data <= $?', ate);
  const caso = inteiro(params.get('caso'), { campo: 'caso' });
  if (caso) add('d.caso_id = $?', caso);
  const cliente = inteiro(params.get('cliente'), { campo: 'cliente' });
  if (cliente) add('k.cliente_id = $?', cliente);
  const usuario = inteiro(params.get('usuario'), { campo: 'profissional' });
  if (usuario) add('d.usuario_id = $?', usuario);
  const sit = opcao(params.get('situacao'), [...SITUACOES, 'todos'], { campo: 'situação', padrao: 'todos' });
  if (sit !== 'todos') add('d.situacao = $?', sit);
  const reemb = opcao(params.get('reembolso'), ['pendente', 'pago', 'todos'], { campo: 'reembolso', padrao: 'todos' });
  if (reemb === 'pendente') where.push("d.reembolso_situacao = 'pendente' AND d.situacao IN ('aprovado', 'faturado')");
  if (reemb === 'pago') where.push("d.reembolso_situacao = 'pago'");
  return { vals, where: where.join(' AND ') };
}

export async function rotasDespesas(req, caminho, corpo, u, params) {
  if (!caminho.startsWith('/api/despesas')) return null;
  const m = req.method;
  let r;

  if (caminho === '/api/despesas' && m === 'GET') {
    const esc = await escopoDe(u);
    const { vals, where } = filtrosLista(params, esc, u);
    // Totais sobre TODAS as linhas do filtro (até MAX_TOTAIS), não só sobre a página da lista: antes o resumo era a soma
    // das primeiras N linhas e ficava menor que o real, sem aviso, quando o escritório passava do limite.
    const rows = await linhas(`${SELECT_DESPESA} WHERE ${where} ORDER BY d.data DESC, d.id DESC LIMIT ${MAX_TOTAIS + 1}`, vals);
    const todas = rows.slice(0, MAX_TOTAIS).map(formatar);
    const despesas = todas.slice(0, 500);
    const soma = (f) => todas.filter(f).reduce((s, d) => s + d.valor_centavos, 0);
    const totais = {
      valor_centavos: soma(() => true),
      reembolsavel_centavos: soma((d) => d.reembolsavel && d.situacao !== 'glosado'),
      a_reembolsar_centavos: soma((d) => d.reembolso_situacao === 'pendente' && ['aprovado', 'faturado'].includes(d.situacao)),
      quantidade: todas.length,
      truncado: rows.length > MAX_TOTAIS,
    };
    return [200, { despesas, totais }];
  }

  if (caminho === '/api/despesas' && m === 'POST') {
    const esc = await escopoDe(u);
    const casoId = inteiro(corpo.caso_id, { campo: 'o caso', obrigatorio: true });
    await casoAtivo(casoId);
    const processoId = await processoDoCaso(inteiro(corpo.processo_id, { campo: 'processo' }), casoId);
    const usuarioId = inteiro(corpo.usuario_id, { campo: 'o profissional' }) ?? u.id;
    if (usuarioId !== u.id) {
      if (!esc.lancarPorOutros) falha(403, 'Você só lança as suas próprias despesas.');
      if (!(await linha('SELECT 1 FROM usuarios WHERE id = $1 AND conta_id = $2 AND ativo', [usuarioId, u.conta_id]))) falha(400, 'Profissional não encontrado na equipe.');
    }
    const dia = data(corpo.data, { campo: 'data' }) || hoje();
    if (dia > hoje()) falha(400, 'Não dá para lançar despesa no futuro.');
    const cliente = (await linha('SELECT cliente_id FROM casos WHERE id = $1', [casoId])).cliente_id;
    const pp = pagoPor(corpo.pago_por);
    const novo = await linha(
      `INSERT INTO despesas (caso_id, processo_id, usuario_id, data, tipo_despesa_id, descricao, valor_centavos, reembolsavel, pago_por, reembolso_situacao, comprovante_id, criado_por)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
      [casoId, processoId, usuarioId, dia, await tipoDespesa(corpo.tipo_despesa_id), texto(corpo.descricao, { campo: 'a descrição da despesa', max: 2000, obrigatorio: true }),
        valor(corpo.valor_centavos), corpo.reembolsavel !== false, pp, pp === 'profissional' ? 'pendente' : null, await comprovante(corpo.comprovante_id, cliente), u.id],
    );
    const d = await linha(`${SELECT_DESPESA} WHERE d.id = $1`, [novo.id]);
    await registrarAuditoria({ usuario: u, acao: 'despesa.criar', entidade: 'despesa', entidadeId: d.id, depois: resumoAuditoria(d), req });
    return [201, { despesa: formatar(d) }];
  }

  if (caminho === '/api/despesas/aprovar-lote' && m === 'POST') {
    const esc = await escopoDe(u);
    if (!Array.isArray(corpo.ids) || !corpo.ids.length) falha(400, 'Informe as despesas (ids).');
    if (corpo.ids.length > 500) falha(400, 'No máximo 500 despesas por vez.');
    const ids = [...new Set(corpo.ids.map((x) => inteiro(x, { campo: 'despesa', obrigatorio: true })))];
    const alvos = [];
    for (const id of ids) {
      const d = await buscar(id, u, esc);
      if (d.situacao !== 'aberto') falha(409, `A despesa ${id} não está em aberto.`);
      exigirRevisor(d, u, esc);
      alvos.push(d);
    }
    await transacao(async () => {
      for (const d of alvos) {
        const res = await query(
          `UPDATE despesas SET situacao = 'aprovado', revisao_motivo = NULL, revisado_por = $2, revisado_em = now(), atualizado_em = now()
           WHERE id = $1 AND situacao = 'aberto'`,
          [d.id, u.id],
        );
        if (!res.rowCount) falha(409, `${MUDOU} (despesa ${d.id})`);
      }
    });
    for (const d of alvos) await registrarAuditoria({ usuario: u, acao: 'despesa.aprovar', entidade: 'despesa', entidadeId: d.id, antes: resumoAuditoria(d), depois: { ...resumoAuditoria(d), situacao: 'aprovado' }, req });
    return [200, { aprovadas: alvos.length }];
  }

  if ((r = caminho.match(/^\/api\/despesas\/(\d+)\/(aprovar|glosar|reabrir)$/)) && m === 'POST') {
    const id = Number(r[1]);
    const acao = r[2];
    const esc = await escopoDe(u);
    const atual = await buscar(id, u, esc);
    exigirRevisor(atual, u, esc);
    if (acao === 'reabrir') {
      if (atual.fatura_id || atual.situacao === 'faturado') falha(409, 'Despesa faturada: cancele a fatura antes.');
      if (atual.reembolso_situacao === 'pago') falha(409, 'O reembolso desta despesa já foi pago: desfaça o reembolso antes.');
      if (!['aprovado', 'glosado'].includes(atual.situacao)) falha(409, 'A despesa já está em aberto.');
      const res = await query(
        `UPDATE despesas SET situacao = 'aberto', revisao_motivo = NULL, revisado_por = NULL, revisado_em = NULL, atualizado_em = now()
         WHERE id = $1 AND fatura_id IS NULL AND situacao IN ('aprovado', 'glosado') AND reembolso_situacao IS DISTINCT FROM 'pago'`,
        [id],
      );
      if (!res.rowCount) falha(409, MUDOU);
    } else {
      if (atual.situacao !== 'aberto') falha(409, 'Só despesa em aberto pode ser revisada. Reabra antes.');
      const motivo = texto(corpo.motivo, { campo: 'o motivo', max: 500, obrigatorio: acao === 'glosar' });
      const res = await query(
        `UPDATE despesas SET situacao = $2, revisao_motivo = $3, revisado_por = $4, revisado_em = now(), atualizado_em = now()
         WHERE id = $1 AND situacao = 'aberto'`,
        [id, acao === 'glosar' ? 'glosado' : 'aprovado', motivo, u.id],
      );
      if (!res.rowCount) falha(409, MUDOU);
    }
    const depois = await linha(`${SELECT_DESPESA} WHERE d.id = $1`, [id]);
    await registrarAuditoria({ usuario: u, acao: `despesa.${acao}`, entidade: 'despesa', entidadeId: id, antes: resumoAuditoria(atual), depois: resumoAuditoria(depois), req });
    return [200, { despesa: formatar(depois) }];
  }

  // reembolso ao profissional que pagou do bolso: quem fatura marca como pago (ou desfaz)
  if ((r = caminho.match(/^\/api\/despesas\/(\d+)\/reembolso$/)) && m === 'POST') {
    await exigirFaturar(u);
    const id = Number(r[1]);
    const esc = await escopoDe(u);
    const atual = await buscar(id, u, esc);
    if (atual.pago_por !== 'profissional') falha(400, 'Esta despesa foi paga pelo escritório; não há reembolso ao profissional.');
    if (!['aprovado', 'faturado'].includes(atual.situacao)) falha(409, 'Só despesa aprovada é reembolsada ao profissional.');
    const pago = corpo.pago !== false;
    const res = await query(
      `UPDATE despesas SET reembolso_situacao = $2, reembolsado_em = CASE WHEN $2 = 'pago' THEN now() END,
         reembolsado_por = CASE WHEN $2 = 'pago' THEN $3::int END, atualizado_em = now()
       WHERE id = $1 AND reembolso_situacao = $4 AND situacao IN ('aprovado', 'faturado')`,
      [id, pago ? 'pago' : 'pendente', u.id, pago ? 'pendente' : 'pago'],
    );
    if (!res.rowCount) falha(409, pago ? 'O reembolso já está marcado como pago.' : 'O reembolso não está marcado como pago.');
    const depois = await linha(`${SELECT_DESPESA} WHERE d.id = $1`, [id]);
    await registrarAuditoria({ usuario: u, acao: pago ? 'despesa.reembolsar' : 'despesa.desfazer_reembolso', entidade: 'despesa', entidadeId: id, antes: resumoAuditoria(atual), depois: resumoAuditoria(depois), req });
    return [200, { despesa: formatar(depois) }];
  }

  if ((r = caminho.match(/^\/api\/despesas\/(\d+)$/))) {
    const id = Number(r[1]);
    const esc = await escopoDe(u);
    const atual = await buscar(id, u, esc);
    if (m === 'GET') return [200, { despesa: formatar(atual) }];
    if (m === 'PATCH') {
      const sets = [];
      const vals = [id];
      const definir = (col, v) => { vals.push(v); sets.push(`${col} = $${vals.length}`); };
      // anexar/trocar o comprovante não muda valores: quem lançou pode fazer em qualquer situação
      const soComprovante = Object.keys(corpo).every((k) => k === 'comprovante_id');
      if (soComprovante) {
        if (atual.usuario_id !== u.id && atual.criado_por !== u.id && !esc.lancarPorOutros) falha(403, 'Só quem lançou anexa o comprovante.');
      } else exigirEditavel(atual, u, esc);
      if (corpo.comprovante_id !== undefined) definir('comprovante_id', await comprovante(corpo.comprovante_id, atual.cliente_id));
      if (corpo.processo_id !== undefined) definir('processo_id', await processoDoCaso(inteiro(corpo.processo_id, { campo: 'processo' }), atual.caso_id));
      if (corpo.tipo_despesa_id !== undefined) definir('tipo_despesa_id', await tipoDespesa(corpo.tipo_despesa_id, atual.tipo_despesa_id));
      if (corpo.descricao !== undefined) definir('descricao', texto(corpo.descricao, { campo: 'a descrição da despesa', max: 2000, obrigatorio: true }));
      if (corpo.valor_centavos !== undefined) definir('valor_centavos', valor(corpo.valor_centavos));
      if (corpo.reembolsavel !== undefined) definir('reembolsavel', corpo.reembolsavel === true);
      if (corpo.pago_por !== undefined) {
        const pp = pagoPor(corpo.pago_por);
        definir('pago_por', pp);
        definir('reembolso_situacao', pp === 'profissional' ? 'pendente' : null);
      }
      if (corpo.data !== undefined) {
        const dia = data(corpo.data, { campo: 'data', obrigatorio: true });
        if (dia > hoje()) falha(400, 'Não dá para lançar despesa no futuro.');
        definir('data', dia);
      }
      if (!sets.length) falha(400, 'Nada para alterar.');
      sets.push('atualizado_em = now()');
      const res = await query(`UPDATE despesas SET ${sets.join(', ')} WHERE id = $1 ${soComprovante ? '' : "AND situacao = 'aberto' AND fatura_id IS NULL"}`, vals);
      if (!res.rowCount) falha(409, MUDOU);
      const depois = await linha(`${SELECT_DESPESA} WHERE d.id = $1`, [id]);
      await registrarAuditoria({ usuario: u, acao: 'despesa.editar', entidade: 'despesa', entidadeId: id, antes: resumoAuditoria(atual), depois: resumoAuditoria(depois), req });
      return [200, { despesa: formatar(depois) }];
    }
    if (m === 'DELETE') {
      exigirEditavel(atual, u, esc);
      const res = await query("DELETE FROM despesas WHERE id = $1 AND situacao = 'aberto' AND fatura_id IS NULL", [id]);
      if (!res.rowCount) falha(409, MUDOU);
      await registrarAuditoria({ usuario: u, acao: 'despesa.excluir', entidade: 'despesa', entidadeId: id, antes: resumoAuditoria(atual), req });
      return [200, { ok: true }];
    }
  }

  return null;
}

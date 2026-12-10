// Rotas de Honorários: o combinado e o recebido (Issue #25).
// Acesso: o dono e quem tem a permissão faturar (com acesso a todos os processos), com isolamento RLS por conta.
// Contas com modalidade 'fatura' nascem do faturamento (#58): cancelar é pela fatura, não aqui.
import { linha, linhas, query, transacao } from './db.js';
import { data, falha, inteiro, opcao, texto } from './http.js';
import { exigirFaturar } from './rotas-cobranca.js';
import { hoje } from './datas.js';
import { registrarAuditoria } from './auditoria.js';

const MAX_TOTAIS = 20000; // linhas lidas para somar os totais (a lista devolve só a primeira página)

const MODALIDADES = ['fixo', 'parcelado', 'exito'];
const FORMAS = ['pix', 'transferencia', 'boleto', 'cartao', 'dinheiro', 'outro'];
const SITUACOES = ['aberto', 'quitado', 'cancelado'];

function numeroDecimal(v, { campo, min = 0, max = 100 } = {}) {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) falha(400, `${campo} inválido.`);
  return Math.round(n * 100) / 100;
}

function formatarContrato(h, hojeIso) {
  const recebido = Number(h.recebido_centavos || 0);
  const combinado = Number(h.valor_total_centavos || 0);
  const saldo = Math.max(0, combinado - recebido);
  const venc = h.vencimento ? String(h.vencimento).slice(0, 10) : null;
  const atrasado = h.situacao === 'aberto' && saldo > 0 && venc !== null && venc < hojeIso;
  return {
    id: h.id,
    cliente_id: h.cliente_id,
    cliente_nome: h.cliente_nome || null,
    processo_id: h.processo_id,
    numero_cnj: h.numero_cnj || null,
    descricao: h.descricao,
    modalidade: h.modalidade,
    valor_total_centavos: combinado,
    recebido_centavos: recebido,
    em_aberto_centavos: h.situacao === 'cancelado' ? 0 : saldo,
    parcelas: h.parcelas,
    pagamentos_qtd: Number(h.pagamentos_qtd || 0),
    percentual_exito: h.percentual_exito != null ? Number(h.percentual_exito) : null,
    vencimento: venc,
    situacao: h.situacao,
    atrasado,
    observacoes: h.observacoes,
    criado_em: h.criado_em,
  };
}

const SELECT_HONORARIO = `SELECT h.*, c.nome AS cliente_nome, p.numero_cnj,
    COALESCE((SELECT sum(pg.valor_centavos) FROM honorarios_pagamentos pg WHERE pg.honorario_id = h.id), 0)::bigint AS recebido_centavos,
    (SELECT count(*) FROM honorarios_pagamentos pg WHERE pg.honorario_id = h.id)::int AS pagamentos_qtd
  FROM honorarios h
  JOIN clientes c ON c.id = h.cliente_id
  LEFT JOIN processos p ON p.id = h.processo_id`;

export async function rotasHonorarios(req, caminho, corpo, u, params) {
  const m = req.method;
  let r;

  if (caminho === '/api/honorarios' && m === 'GET') {
    await exigirFaturar(u);
    const vals = [];
    const where = [];
    const cli = inteiro(params.get('cliente'), { campo: 'cliente' });
    if (cli) { vals.push(cli); where.push(`h.cliente_id = $${vals.length}`); }
    const sit = opcao(params.get('situacao'), [...SITUACOES, 'todos'], { campo: 'situação', padrao: 'todos' });
    if (sit !== 'todos') { vals.push(sit); where.push(`h.situacao = $${vals.length}`); }
    // Totais sobre TODAS as linhas do filtro (até MAX_TOTAIS), não só sobre a página da lista: antes o resumo era a soma
    // das primeiras N linhas e ficava menor que o real, sem aviso, quando o escritório passava do limite.
    const rows = await linhas(
      `${SELECT_HONORARIO} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY h.situacao = 'aberto' DESC, h.vencimento NULLS LAST, h.id DESC LIMIT ${MAX_TOTAIS + 1}`,
      vals,
    );
    const truncado = rows.length > MAX_TOTAIS;
    const hojeIso = hoje();
    const todos = rows.slice(0, MAX_TOTAIS).map((x) => formatarContrato(x, hojeIso));
    const lista = todos.slice(0, 300);
    const ativos = todos.filter((x) => x.situacao !== 'cancelado');
    const combinado_centavos = ativos.reduce((s, x) => s + x.valor_total_centavos, 0);
    const recebido_centavos = ativos.reduce((s, x) => s + x.recebido_centavos, 0);
    const em_aberto_centavos = ativos.reduce((s, x) => s + x.em_aberto_centavos, 0);
    const atrasado_centavos = ativos.filter((x) => x.atrasado).reduce((s, x) => s + x.em_aberto_centavos, 0);
    const percentual_recebido = combinado_centavos > 0 ? Math.min(100, Math.round((recebido_centavos / combinado_centavos) * 100)) : 0;
    return [200, {
      honorarios: lista,
      resumo: { combinado_centavos, recebido_centavos, em_aberto_centavos, atrasado_centavos, percentual_recebido, contratos: todos.length, truncado },
    }];
  }

  if (caminho === '/api/honorarios' && m === 'POST') {
    await exigirFaturar(u);
    const clienteId = inteiro(corpo.cliente_id, { campo: 'o cliente', obrigatorio: true });
    if (!(await linha('SELECT 1 FROM clientes WHERE id = $1', [clienteId]))) falha(400, 'Cliente não encontrado.');
    const processoId = inteiro(corpo.processo_id, { campo: 'processo' });
    if (processoId && !(await linha('SELECT 1 FROM processos WHERE id = $1', [processoId]))) falha(400, 'Processo não encontrado.');
    const descricao = texto(corpo.descricao, { campo: 'a descrição', max: 250, obrigatorio: true });
    const modalidade = opcao(corpo.modalidade, MODALIDADES, { campo: 'modalidade', padrao: 'fixo' });
    const valorCentavos = inteiro(corpo.valor_total_centavos, {
      campo: 'o valor combinado',
      min: modalidade === 'exito' ? 0 : 1,
      max: 1000000000,
      obrigatorio: true,
    });
    const parcelas = inteiro(corpo.parcelas, { campo: 'parcelas', min: 1, max: 120 }) || 1;
    const percentualExito = numeroDecimal(corpo.percentual_exito, { campo: 'percentual de êxito', min: 0, max: 100 });
    const vencimento = data(corpo.vencimento, { campo: 'vencimento' });
    const observacoes = texto(corpo.observacoes, { campo: 'observações', max: 2000 });
    const criado = await linha(
      `INSERT INTO honorarios (cliente_id, processo_id, descricao, modalidade, valor_total_centavos, parcelas, percentual_exito, vencimento, observacoes, criado_por)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
      [clienteId, processoId, descricao, modalidade, valorCentavos, parcelas, percentualExito, vencimento, observacoes, u.id],
    );
    const completo = formatarContrato(await linha(`${SELECT_HONORARIO} WHERE h.id = $1`, [criado.id]), hoje());
    await registrarAuditoria({ usuario: u, acao: 'honorario.criar', entidade: 'honorario', entidadeId: completo.id, depois: { id: completo.id, cliente_id: completo.cliente_id, modalidade: completo.modalidade, valor_total_centavos: completo.valor_total_centavos }, req });
    return [201, { honorario: completo }];
  }

  if ((r = caminho.match(/^\/api\/honorarios\/(\d+)$/))) {
    await exigirFaturar(u);
    const id = Number(r[1]);
    const atual = await linha(`${SELECT_HONORARIO} WHERE h.id = $1`, [id]);
    if (!atual) falha(404, 'Honorário não encontrado.');
    if (m === 'GET') {
      const pagamentos = await linhas(
        `SELECT pg.id, pg.valor_centavos, pg.data_pagamento, pg.forma, pg.observacoes, pg.criado_em, us.nome AS criado_por_nome
         FROM honorarios_pagamentos pg LEFT JOIN usuarios us ON us.id = pg.criado_por
         WHERE pg.honorario_id = $1 ORDER BY pg.data_pagamento DESC, pg.id DESC`,
        [id],
      );
      return [200, { honorario: formatarContrato(atual, hoje()), pagamentos }];
    }
    if (m === 'PATCH') {
      const sets = [];
      const vals = [id];
      if (corpo.situacao !== undefined) {
        const sit = opcao(corpo.situacao, SITUACOES, { campo: 'situação' });
        if (sit === 'cancelado' && atual.situacao !== 'cancelado') {
          // cancelar aqui deixaria a fatura emitida e as horas presas a ela
          const f = await linha(`SELECT numero FROM faturas WHERE honorario_id = $1 AND situacao = 'emitida'`, [id]);
          if (f) falha(409, `Esta conta veio da fatura nº ${f.numero}. Cancele a fatura em Faturamento; a conta é cancelada junto.`, { fatura_numero: f.numero });
        }
        // reabrir a conta de uma fatura cancelada cobraria de novo horas já liberadas (e talvez refaturadas)
        if (atual.modalidade === 'fatura' && atual.situacao === 'cancelado' && sit !== 'cancelado') {
          falha(409, 'Esta conta é de uma fatura cancelada e não pode ser reaberta. Emita uma nova fatura em Faturamento.');
        }
        vals.push(sit);
        sets.push(`situacao = $${vals.length}`);
      }
      if (corpo.vencimento !== undefined) { vals.push(data(corpo.vencimento, { campo: 'vencimento' })); sets.push(`vencimento = $${vals.length}`); }
      if (corpo.observacoes !== undefined) { vals.push(texto(corpo.observacoes, { campo: 'observações', max: 2000 })); sets.push(`observacoes = $${vals.length}`); }
      if (!sets.length) falha(400, 'Nada para alterar.');
      sets.push('atualizado_em = now()');
      // só grava se a situação ainda é a que foi lida (ex.: fatura cancelada ao mesmo tempo)
      vals.push(atual.situacao);
      const alterado = await query(`UPDATE honorarios SET ${sets.join(', ')} WHERE id = $1 AND situacao = $${vals.length}`, vals);
      if (!alterado.rowCount) falha(409, 'A conta mudou enquanto você editava (pagamento ou fatura). Atualize a tela.');
      const depois = formatarContrato(await linha(`${SELECT_HONORARIO} WHERE h.id = $1`, [id]), hoje());
      await registrarAuditoria({ usuario: u, acao: 'honorario.editar', entidade: 'honorario', entidadeId: id, antes: { situacao: atual.situacao, vencimento: atual.vencimento }, depois: { situacao: depois.situacao, vencimento: depois.vencimento }, req });
      return [200, { honorario: depois }];
    }
  }

  if ((r = caminho.match(/^\/api\/honorarios\/(\d+)\/pagamentos$/)) && m === 'POST') {
    await exigirFaturar(u);
    const id = Number(r[1]);
    const h = await linha(`${SELECT_HONORARIO} WHERE h.id = $1`, [id]);
    if (!h) falha(404, 'Honorário não encontrado.');
    if (h.situacao === 'cancelado') falha(400, 'Não dá para lançar pagamento em contrato cancelado.');
    const valorCentavos = inteiro(corpo.valor_centavos, { campo: 'o valor pago', min: 1, max: 1000000000, obrigatorio: true });
    const dataPg = data(corpo.data_pagamento, { campo: 'data do pagamento' }) || hoje();
    const forma = opcao(corpo.forma, FORMAS, { campo: 'forma de pagamento', padrao: 'pix' });
    const observacoes = texto(corpo.observacoes, { campo: 'observações', max: 500 });
    const pg = await transacao(async () => {
      // trava o contrato: um cancelamento (ex.: de fatura) ao mesmo tempo não deixa pagamento em contrato cancelado
      const atual = await linha('SELECT situacao, valor_total_centavos FROM honorarios WHERE id = $1 FOR UPDATE', [id]);
      if (atual.situacao === 'cancelado') falha(400, 'Não dá para lançar pagamento em contrato cancelado.');
      const somaAntes = Number((await linha('SELECT COALESCE(sum(valor_centavos), 0)::bigint AS s FROM honorarios_pagamentos WHERE honorario_id = $1', [id])).s);
      const valorTotal = Number(atual.valor_total_centavos);
      if (valorTotal > 0 && somaAntes + valorCentavos > valorTotal) {
        falha(400, 'O valor pago excede o saldo em aberto do contrato.');
      }
      const novo = await linha(
        `INSERT INTO honorarios_pagamentos (honorario_id, valor_centavos, data_pagamento, forma, observacoes, criado_por)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
        [id, valorCentavos, dataPg, forma, observacoes, u.id],
      );
      const soma = somaAntes + valorCentavos;
      if (valorTotal > 0 && soma >= valorTotal) {
        await query(`UPDATE honorarios SET situacao = 'quitado', atualizado_em = now() WHERE id = $1`, [id]);
      }
      return novo;
    });
    const atualizado = formatarContrato(await linha(`${SELECT_HONORARIO} WHERE h.id = $1`, [id]), hoje());
    await registrarAuditoria({ usuario: u, acao: 'honorario.pagamento', entidade: 'honorario', entidadeId: id, depois: { pagamento_id: pg.id, valor_centavos: valorCentavos, forma, data_pagamento: dataPg }, req });
    return [201, { pagamento: pg, honorario: atualizado }];
  }

  // estorno: remove o pagamento (fica na auditoria com valor, forma e data) e reabre a conta quitada
  if ((r = caminho.match(/^\/api\/honorarios\/(\d+)\/pagamentos\/(\d+)$/)) && m === 'DELETE') {
    await exigirFaturar(u);
    const id = Number(r[1]);
    const pgId = Number(r[2]);
    const removido = await transacao(async () => {
      const h = await linha('SELECT situacao, valor_total_centavos FROM honorarios WHERE id = $1 FOR UPDATE', [id]);
      if (!h) falha(404, 'Honorário não encontrado.');
      if (h.situacao === 'cancelado') falha(400, 'Não dá para estornar pagamento de contrato cancelado. Reabra o contrato antes.');
      const pg = await linha('DELETE FROM honorarios_pagamentos WHERE id = $1 AND honorario_id = $2 RETURNING id, valor_centavos, forma, data_pagamento', [pgId, id]);
      if (!pg) falha(404, 'Pagamento não encontrado.');
      const soma = Number((await linha('SELECT COALESCE(sum(valor_centavos), 0)::bigint AS s FROM honorarios_pagamentos WHERE honorario_id = $1', [id])).s);
      if (h.situacao === 'quitado' && soma < Number(h.valor_total_centavos)) {
        await query(`UPDATE honorarios SET situacao = 'aberto', atualizado_em = now() WHERE id = $1`, [id]);
      }
      return pg;
    });
    const atualizado = formatarContrato(await linha(`${SELECT_HONORARIO} WHERE h.id = $1`, [id]), hoje());
    await registrarAuditoria({ usuario: u, acao: 'honorario.estorno', entidade: 'honorario', entidadeId: id, antes: { pagamento_id: removido.id, valor_centavos: Number(removido.valor_centavos), forma: removido.forma, data_pagamento: removido.data_pagamento }, depois: { situacao: atualizado.situacao }, req });
    return [200, { honorario: atualizado }];
  }

  return null;
}

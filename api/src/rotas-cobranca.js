// Cobrança (Issue #58, fase 2): categorias profissionais, tabelas de honorários, regime de cobrança do caso,
// valor da hora por profissional no caso e permissões extras por usuário.
//
// Permissões extras (o dono tem todas):
//   gerir_cobranca       categorias, tabelas e regime de cobrança dos casos
//   faturar              ver valores e (fase 4) gerar faturas
//   aprovar_horas        (fase 3) aprovar horas nos casos em que é responsável
//   aprovar_horas_todos  (fase 3) aprovar horas em todos os casos
// Valores em R$ só aparecem para quem tem gerir_cobranca ou faturar.
import { linha, linhas, query, transacao } from './db.js';
import { data, falha, inteiro, opcao, texto } from './http.js';
import { exigirDono, veTodosProcessos } from './auth.js';
import { hoje } from './datas.js';
import { registrarAuditoria } from './auditoria.js';

export const PERMISSOES_EXTRAS = ['aprovar_horas', 'aprovar_horas_todos', 'faturar', 'gerir_cobranca'];
const REGIMES = ['por_hora', 'fixo', 'por_processo'];
const MAX_CENTAVOS = 1000000000;

export async function permissoesDe(u) {
  if (u.papel === 'dono') return new Set(PERMISSOES_EXTRAS);
  const r = await linha('SELECT permissoes_extras FROM usuarios WHERE id = $1', [u.id]);
  return new Set(r?.permissoes_extras || []);
}
export async function exigirPermissao(u, ...algumaDe) {
  const p = await permissoesDe(u);
  if (!algumaDe.some((x) => p.has(x))) falha(403, 'Seu acesso não inclui esta parte do faturamento. Peça ao responsável pelo escritório.');
}
// faturar (e Honorários): permissão faturar e acesso a todos os processos (senão a RLS esconde parte do financeiro)
export async function exigirFaturar(u) {
  await exigirPermissao(u, 'faturar');
  if (!veTodosProcessos(u)) falha(403, 'Para faturar é preciso ter acesso a todos os processos (peça ao responsável pelo escritório).');
}
const exigirGerir = (u) => exigirPermissao(u, 'gerir_cobranca');
const exigirVerValores = (u) => exigirPermissao(u, 'gerir_cobranca', 'faturar');

function decimal(v, { campo, min = 0, max = 100 } = {}) {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) falha(400, `${campo} inválido.`);
  return Math.round(n * 100) / 100;
}
const centavos = (v, campo, { obrigatorio = false, min = 0 } = {}) => inteiro(v, { campo, min, max: MAX_CENTAVOS, obrigatorio });
const MAX_VALOR_HORA = 100000000; // R$ 1 milhão por hora, igual ao CHECK das tabelas
const valorHora = (v) => inteiro(v, { campo: 'o valor da hora', min: 0, max: MAX_VALOR_HORA, obrigatorio: true });

// ---------- valor da hora: profissional no caso → tabela do caso → tabela padrão ----------
const vigente = (t, dia) => t.ativa && (!t.vigencia_inicio || t.vigencia_inicio <= dia) && (!t.vigencia_fim || t.vigencia_fim >= dia);

async function valorNaTabela(tabelaId, categoriaId, dia) {
  if (!tabelaId) return null;
  const t = await linha(
    `SELECT t.id, t.nome, t.ativa, t.vigencia_inicio, t.vigencia_fim, i.valor_hora_centavos
     FROM tabelas_honorarios t LEFT JOIN tabelas_honorarios_itens i ON i.tabela_id = t.id AND i.categoria_id = $2
     WHERE t.id = $1`,
    [tabelaId, categoriaId],
  );
  if (!t || !vigente(t, dia) || t.valor_hora_centavos == null) return null;
  return { valor_hora_centavos: Number(t.valor_hora_centavos), tabela_id: t.id, tabela_nome: t.nome };
}

export async function resolverValorHora(casoId, usuarioId, dia = hoje()) {
  const proprio = await linha('SELECT valor_hora_centavos FROM casos_valores_profissional WHERE caso_id = $1 AND usuario_id = $2', [casoId, usuarioId]);
  if (proprio) return { valor_hora_centavos: Number(proprio.valor_hora_centavos), origem: 'profissional_no_caso' };
  const us = await linha('SELECT categoria_id FROM usuarios WHERE id = $1', [usuarioId]);
  if (!us) falha(400, 'Profissional não encontrado na equipe.');
  if (!us.categoria_id) return { valor_hora_centavos: null, origem: 'sem_categoria' };
  const cob = await linha('SELECT tabela_id FROM casos_cobranca WHERE caso_id = $1', [casoId]);
  const doCaso = await valorNaTabela(cob?.tabela_id, us.categoria_id, dia);
  if (doCaso) return { ...doCaso, origem: 'tabela_do_caso' };
  const padrao = await linha('SELECT id FROM tabelas_honorarios WHERE padrao');
  const daPadrao = await valorNaTabela(padrao?.id, us.categoria_id, dia);
  if (daPadrao) return { ...daPadrao, origem: 'tabela_padrao' };
  return { valor_hora_centavos: null, origem: 'sem_valor' };
}

// ---------- leitura ----------
async function buscarCategoria(id) {
  const c = await linha('SELECT * FROM categorias_profissionais WHERE id = $1', [id]);
  if (!c) falha(404, 'Categoria não encontrada.');
  return c;
}
async function buscarTabela(id) {
  const t = await linha('SELECT * FROM tabelas_honorarios WHERE id = $1', [id]);
  if (!t) falha(404, 'Tabela de honorários não encontrada.');
  const itens = await linhas(
    `SELECT i.categoria_id, c.nome AS categoria_nome, c.cargo, c.nivel, i.valor_hora_centavos
     FROM tabelas_honorarios_itens i JOIN categorias_profissionais c ON c.id = i.categoria_id
     WHERE i.tabela_id = $1 ORDER BY c.ordem, c.cargo NULLS LAST, c.nivel NULLS LAST, c.nome`,
    [id],
  );
  return { ...t, itens };
}
async function exigirCaso(id) {
  const k = await linha('SELECT id, responsavel_id, situacao FROM casos WHERE id = $1', [id]);
  if (!k) falha(404, 'Caso não encontrado.');
  return k;
}
async function cobrancaDoCaso(id) {
  const c = await linha(
    `SELECT cc.*, t.nome AS tabela_nome FROM casos_cobranca cc LEFT JOIN tabelas_honorarios t ON t.id = cc.tabela_id WHERE cc.caso_id = $1`,
    [id],
  );
  const valores = await linhas(
    `SELECT v.usuario_id, u.nome AS usuario_nome, v.valor_hora_centavos
     FROM casos_valores_profissional v JOIN usuarios u ON u.id = v.usuario_id WHERE v.caso_id = $1 ORDER BY u.nome`,
    [id],
  );
  return { cobranca: c || null, valores_profissional: valores };
}

// lista de itens {categoria_id, valor_hora_centavos}, sem categoria repetida
async function lerItens(lista) {
  if (!Array.isArray(lista)) falha(400, 'itens precisa ser uma lista.');
  if (lista.length > 200) falha(400, 'Itens demais (máximo 200).');
  const vistos = new Set();
  const itens = [];
  for (const it of lista) {
    const categoriaId = inteiro(it?.categoria_id, { campo: 'a categoria', obrigatorio: true });
    if (vistos.has(categoriaId)) falha(400, 'Categoria repetida na tabela.');
    vistos.add(categoriaId);
    itens.push({ categoriaId, valor: valorHora(it?.valor_hora_centavos) });
  }
  if (itens.length) {
    const ok = await linhas('SELECT id FROM categorias_profissionais WHERE id = ANY($1::int[])', [itens.map((x) => x.categoriaId)]);
    if (ok.length !== itens.length) falha(400, 'Categoria não encontrada.');
  }
  return itens;
}
async function gravarItens(tabelaId, itens) {
  await query('DELETE FROM tabelas_honorarios_itens WHERE tabela_id = $1', [tabelaId]);
  for (const it of itens) {
    await query('INSERT INTO tabelas_honorarios_itens (tabela_id, categoria_id, valor_hora_centavos) VALUES ($1, $2, $3)', [tabelaId, it.categoriaId, it.valor]);
  }
}

// regime de cobrança: valida e zera os campos que não valem para o regime escolhido
async function lerCobranca(corpo) {
  const regime = opcao(corpo.regime, REGIMES, { campo: 'regime' });
  if (!regime) falha(400, `Informe o regime (use: ${REGIMES.join(', ')}).`);
  const tabelaId = inteiro(corpo.tabela_id, { campo: 'tabela' });
  if (tabelaId && !(await linha('SELECT 1 FROM tabelas_honorarios WHERE id = $1', [tabelaId]))) falha(400, 'Tabela de honorários não encontrada.');
  const c = {
    regime,
    tabela_id: tabelaId, // por_processo também: horas marcadas faturáveis são cobradas à parte
    teto_centavos: null, teto_periodo: null,
    valor_fixo_centavos: null, periodicidade: null, franquia_minutos: null,
    valor_por_processo_centavos: null, periodicidade_processo: null,
    percentual_exito: decimal(corpo.percentual_exito, { campo: 'percentual de êxito' }),
    observacoes: texto(corpo.observacoes, { campo: 'observações', max: 2000 }),
  };
  if (regime === 'por_hora') {
    c.teto_centavos = centavos(corpo.teto_centavos, 'o teto', { min: 1 });
    c.teto_periodo = c.teto_centavos ? opcao(corpo.teto_periodo, ['mensal', 'total'], { campo: 'período do teto', padrao: 'mensal' }) : null;
  }
  if (regime === 'fixo') {
    c.valor_fixo_centavos = centavos(corpo.valor_fixo_centavos, 'o valor fixo', { obrigatorio: true });
    c.periodicidade = opcao(corpo.periodicidade, ['mensal', 'unico'], { campo: 'periodicidade', padrao: 'mensal' });
    c.franquia_minutos = inteiro(corpo.franquia_minutos, { campo: 'a franquia (minutos)', min: 1, max: 100000 });
  }
  if (regime === 'por_processo') {
    c.valor_por_processo_centavos = centavos(corpo.valor_por_processo_centavos, 'o valor por processo', { obrigatorio: true });
    c.periodicidade_processo = opcao(corpo.periodicidade_processo, ['mensal', 'unico'], { campo: 'periodicidade por processo', padrao: 'mensal' });
  }
  return c;
}

// Unidade mínima de lançamento (1, 5, 10 ou 15 min): todo lançamento é múltiplo dela, arredondando para cima.
// Hoje vale para o escritório inteiro; recebe o caso para, se um dia houver exceção por caso, ninguém mudar a chamada.
export const UNIDADES_MINUTOS = [1, 5, 10, 15];
export async function unidadeMinutos(_casoId) {
  const c = await linha('SELECT unidade_minutos FROM faturamento_config');
  return c ? Number(c.unidade_minutos) : 1;
}
export const arredondarMinutos = (min, unidade) => Math.ceil(min / unidade) * unidade;

export async function rotasCobranca(req, caminho, corpo, u, params) {
  const m = req.method;
  let r;

  // ---------- configuração do faturamento do escritório ----------
  if (caminho === '/api/faturamento/config') {
    if (m === 'GET') return [200, { config: { unidade_minutos: await unidadeMinutos() } }]; // todos: a tela de lançamento usa
    if (m === 'PUT') {
      await exigirGerir(u);
      const unidade = inteiro(corpo.unidade_minutos, { campo: 'a unidade mínima', obrigatorio: true });
      if (!UNIDADES_MINUTOS.includes(unidade)) falha(400, 'Unidade mínima inválida: use 1, 5, 10 ou 15 minutos.');
      const antes = await unidadeMinutos();
      await query(
        `INSERT INTO faturamento_config (unidade_minutos) VALUES ($1)
         ON CONFLICT (conta_id) DO UPDATE SET unidade_minutos = EXCLUDED.unidade_minutos, atualizado_em = now()`,
        [unidade],
      );
      await registrarAuditoria({ usuario: u, acao: 'faturamento.config', entidade: 'faturamento_config', entidadeId: u.conta_id, antes: { unidade_minutos: antes }, depois: { unidade_minutos: unidade }, req });
      return [200, { config: { unidade_minutos: unidade } }];
    }
  }

  // ---------- categorias profissionais ----------
  if (caminho === '/api/categorias-profissionais' && m === 'GET') {
    const todas = params.get('todas') === '1';
    const categorias = await linhas(
      `SELECT c.*, (SELECT count(*) FROM usuarios us WHERE us.categoria_id = c.id AND us.ativo)::int AS pessoas
       FROM categorias_profissionais c ${todas ? '' : 'WHERE c.ativa'}
       ORDER BY c.ordem, c.cargo NULLS LAST, c.nivel NULLS LAST, c.nome`,
    );
    return [200, { categorias }];
  }
  if (caminho === '/api/categorias-profissionais' && m === 'POST') {
    await exigirGerir(u);
    const nome = texto(corpo.nome, { campo: 'o nome da categoria', max: 80, obrigatorio: true });
    const cargo = texto(corpo.cargo, { campo: 'o cargo', max: 60 });
    const nivel = inteiro(corpo.nivel, { campo: 'o nível', min: 0, max: 99 });
    const ordem = inteiro(corpo.ordem, { campo: 'a ordem', min: 0, max: 10000 }) ?? 0;
    const c = await linha('INSERT INTO categorias_profissionais (nome, cargo, nivel, ordem) VALUES ($1, $2, $3, $4) RETURNING *', [nome, cargo, nivel, ordem]);
    await registrarAuditoria({ usuario: u, acao: 'categoria.criar', entidade: 'categoria_profissional', entidadeId: c.id, depois: { id: c.id, nivel, ordem }, req });
    return [201, { categoria: c }];
  }
  if ((r = caminho.match(/^\/api\/categorias-profissionais\/(\d+)$/)) && m === 'PATCH') {
    await exigirGerir(u);
    const id = Number(r[1]);
    const antes = await buscarCategoria(id);
    const sets = [];
    const vals = [id];
    const definir = (col, v) => { vals.push(v); sets.push(`${col} = $${vals.length}`); };
    if (corpo.nome !== undefined) definir('nome', texto(corpo.nome, { campo: 'o nome da categoria', max: 80, obrigatorio: true }));
    if (corpo.cargo !== undefined) definir('cargo', texto(corpo.cargo, { campo: 'o cargo', max: 60 }));
    if (corpo.nivel !== undefined) definir('nivel', inteiro(corpo.nivel, { campo: 'o nível', min: 0, max: 99 }));
    if (corpo.ordem !== undefined) definir('ordem', inteiro(corpo.ordem, { campo: 'a ordem', min: 0, max: 10000 }) ?? 0);
    if (corpo.ativa !== undefined) definir('ativa', corpo.ativa === true);
    if (!sets.length) falha(400, 'Nada para alterar.');
    const c = await linha(`UPDATE categorias_profissionais SET ${sets.join(', ')} WHERE id = $1 RETURNING *`, vals);
    await registrarAuditoria({ usuario: u, acao: 'categoria.editar', entidade: 'categoria_profissional', entidadeId: id, antes: { ativa: antes.ativa, nivel: antes.nivel }, depois: { ativa: c.ativa, nivel: c.nivel }, req });
    return [200, { categoria: c }];
  }

  // ---------- equipe: categoria e permissões extras ----------
  if (caminho === '/api/equipe/faturamento' && m === 'GET') {
    await exigirPermissao(u, 'gerir_cobranca');
    const equipe = await linhas(
      `SELECT us.id, us.nome, us.papel, us.ativo, us.categoria_id, c.nome AS categoria_nome,
         CASE WHEN us.papel = 'dono' THEN $1::text[] ELSE us.permissoes_extras END AS permissoes_extras
       FROM usuarios us LEFT JOIN categorias_profissionais c ON c.id = us.categoria_id
       WHERE us.conta_id = $2 ORDER BY us.ativo DESC, us.nome`,
      [PERMISSOES_EXTRAS, u.conta_id],
    );
    return [200, { equipe, permissoes_disponiveis: PERMISSOES_EXTRAS }];
  }
  if ((r = caminho.match(/^\/api\/equipe\/(\d+)\/faturamento$/)) && m === 'PATCH') {
    const id = Number(r[1]);
    const alvo = await linha('SELECT id, papel, categoria_id, permissoes_extras FROM usuarios WHERE id = $1 AND conta_id = $2', [id, u.conta_id]);
    if (!alvo) falha(404, 'Pessoa não encontrada na equipe.');
    const sets = [];
    const vals = [id];
    if (corpo.categoria_id !== undefined) {
      await exigirGerir(u);
      const cat = inteiro(corpo.categoria_id, { campo: 'a categoria' });
      if (cat) await buscarCategoria(cat);
      vals.push(cat); sets.push(`categoria_id = $${vals.length}`);
    }
    if (corpo.permissoes_extras !== undefined) {
      exigirDono(u);
      if (!Array.isArray(corpo.permissoes_extras)) falha(400, 'permissoes_extras precisa ser uma lista.');
      const p = [...new Set(corpo.permissoes_extras)];
      for (const x of p) if (!PERMISSOES_EXTRAS.includes(x)) falha(400, `Permissão inválida (use: ${PERMISSOES_EXTRAS.join(', ')}).`);
      if (alvo.papel === 'dono') falha(400, 'O responsável pelo escritório já tem todas as permissões.');
      vals.push(p); sets.push(`permissoes_extras = $${vals.length}::text[]`);
    }
    if (!sets.length) falha(400, 'Nada para alterar.');
    const depois = await linha(`UPDATE usuarios SET ${sets.join(', ')} WHERE id = $1 RETURNING id, categoria_id, permissoes_extras`, vals);
    await registrarAuditoria({ usuario: u, acao: 'equipe.alterar_faturamento', entidade: 'equipe', entidadeId: id,
      antes: { categoria_id: alvo.categoria_id, permissoes_extras: alvo.permissoes_extras }, depois: { categoria_id: depois.categoria_id, permissoes_extras: depois.permissoes_extras }, req });
    return [200, { usuario: depois }];
  }

  // ---------- tabelas de honorários ----------
  if (caminho === '/api/tabelas-honorarios' && m === 'GET') {
    await exigirVerValores(u);
    const tabelas = await linhas(
      `SELECT t.*, (SELECT count(*) FROM tabelas_honorarios_itens i WHERE i.tabela_id = t.id)::int AS itens_qtd
       FROM tabelas_honorarios t ORDER BY t.padrao DESC, t.ativa DESC, t.nome`,
    );
    return [200, { tabelas }];
  }
  if (caminho === '/api/tabelas-honorarios' && m === 'POST') {
    await exigirGerir(u);
    const nome = texto(corpo.nome, { campo: 'o nome da tabela', max: 120, obrigatorio: true });
    const inicio = data(corpo.vigencia_inicio, { campo: 'início da vigência' });
    const fim = data(corpo.vigencia_fim, { campo: 'fim da vigência' });
    if (inicio && fim && fim < inicio) falha(400, 'O fim da vigência não pode ser antes do início.');
    const observacoes = texto(corpo.observacoes, { campo: 'observações', max: 2000 });
    const padrao = corpo.padrao === true;
    const itens = await lerItens(corpo.itens ?? []);
    const id = await transacao(async () => {
      if (padrao) await query('UPDATE tabelas_honorarios SET padrao = false, atualizado_em = now() WHERE padrao');
      const t = await linha(
        'INSERT INTO tabelas_honorarios (nome, padrao, vigencia_inicio, vigencia_fim, observacoes) VALUES ($1, $2, $3, $4, $5) RETURNING id',
        [nome, padrao, inicio, fim, observacoes],
      );
      await gravarItens(t.id, itens);
      return t.id;
    });
    const tabela = await buscarTabela(id);
    await registrarAuditoria({ usuario: u, acao: 'tabela_honorarios.criar', entidade: 'tabela_honorarios', entidadeId: id, depois: { padrao, itens: tabela.itens.map((i) => [i.categoria_id, i.valor_hora_centavos]) }, req });
    return [201, { tabela }];
  }
  if ((r = caminho.match(/^\/api\/tabelas-honorarios\/(\d+)$/))) {
    const id = Number(r[1]);
    if (m === 'GET') {
      await exigirVerValores(u);
      return [200, { tabela: await buscarTabela(id) }];
    }
    if (m === 'PATCH') {
      await exigirGerir(u);
      const antes = await buscarTabela(id);
      const sets = [];
      const vals = [id];
      const definir = (col, v) => { vals.push(v); sets.push(`${col} = $${vals.length}`); };
      if (corpo.nome !== undefined) definir('nome', texto(corpo.nome, { campo: 'o nome da tabela', max: 120, obrigatorio: true }));
      const inicio = corpo.vigencia_inicio !== undefined ? data(corpo.vigencia_inicio, { campo: 'início da vigência' }) : antes.vigencia_inicio;
      const fim = corpo.vigencia_fim !== undefined ? data(corpo.vigencia_fim, { campo: 'fim da vigência' }) : antes.vigencia_fim;
      if (inicio && fim && fim < inicio) falha(400, 'O fim da vigência não pode ser antes do início.');
      if (corpo.vigencia_inicio !== undefined) definir('vigencia_inicio', inicio);
      if (corpo.vigencia_fim !== undefined) definir('vigencia_fim', fim);
      if (corpo.observacoes !== undefined) definir('observacoes', texto(corpo.observacoes, { campo: 'observações', max: 2000 }));
      if (corpo.ativa !== undefined) definir('ativa', corpo.ativa === true);
      if (corpo.padrao !== undefined) definir('padrao', corpo.padrao === true);
      if (!sets.length) falha(400, 'Nada para alterar.');
      sets.push('atualizado_em = now()');
      await transacao(async () => {
        if (corpo.padrao === true) await query('UPDATE tabelas_honorarios SET padrao = false, atualizado_em = now() WHERE padrao AND id <> $1', [id]);
        await query(`UPDATE tabelas_honorarios SET ${sets.join(', ')} WHERE id = $1`, vals);
      });
      const tabela = await buscarTabela(id);
      await registrarAuditoria({ usuario: u, acao: 'tabela_honorarios.editar', entidade: 'tabela_honorarios', entidadeId: id,
        antes: { padrao: antes.padrao, ativa: antes.ativa, vigencia_inicio: antes.vigencia_inicio, vigencia_fim: antes.vigencia_fim },
        depois: { padrao: tabela.padrao, ativa: tabela.ativa, vigencia_inicio: tabela.vigencia_inicio, vigencia_fim: tabela.vigencia_fim }, req });
      return [200, { tabela }];
    }
  }
  if ((r = caminho.match(/^\/api\/tabelas-honorarios\/(\d+)\/itens$/)) && m === 'PUT') {
    await exigirGerir(u);
    const id = Number(r[1]);
    const antes = await buscarTabela(id);
    const itens = await lerItens(corpo.itens);
    await transacao(() => gravarItens(id, itens));
    const tabela = await buscarTabela(id);
    await registrarAuditoria({ usuario: u, acao: 'tabela_honorarios.itens', entidade: 'tabela_honorarios', entidadeId: id,
      antes: { itens: antes.itens.map((i) => [i.categoria_id, i.valor_hora_centavos]) }, depois: { itens: tabela.itens.map((i) => [i.categoria_id, i.valor_hora_centavos]) }, req });
    return [200, { tabela }];
  }

  // ---------- cobrança do caso ----------
  if ((r = caminho.match(/^\/api\/casos\/(\d+)\/cobranca$/))) {
    const id = Number(r[1]);
    if (m === 'GET') {
      await exigirVerValores(u);
      await exigirCaso(id);
      return [200, await cobrancaDoCaso(id)];
    }
    if (m === 'PUT') {
      await exigirGerir(u);
      await exigirCaso(id);
      const antes = (await cobrancaDoCaso(id)).cobranca;
      const c = await lerCobranca(corpo);
      await query(
        `INSERT INTO casos_cobranca (caso_id, regime, tabela_id, teto_centavos, teto_periodo, valor_fixo_centavos, periodicidade,
           franquia_minutos, valor_por_processo_centavos, periodicidade_processo, percentual_exito, observacoes)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
         ON CONFLICT (caso_id) DO UPDATE SET regime = EXCLUDED.regime, tabela_id = EXCLUDED.tabela_id, teto_centavos = EXCLUDED.teto_centavos,
           teto_periodo = EXCLUDED.teto_periodo, valor_fixo_centavos = EXCLUDED.valor_fixo_centavos, periodicidade = EXCLUDED.periodicidade,
           franquia_minutos = EXCLUDED.franquia_minutos, valor_por_processo_centavos = EXCLUDED.valor_por_processo_centavos, periodicidade_processo = EXCLUDED.periodicidade_processo,
           percentual_exito = EXCLUDED.percentual_exito, observacoes = EXCLUDED.observacoes, atualizado_em = now()`,
        [id, c.regime, c.tabela_id, c.teto_centavos, c.teto_periodo, c.valor_fixo_centavos, c.periodicidade,
          c.franquia_minutos, c.valor_por_processo_centavos, c.periodicidade_processo, c.percentual_exito, c.observacoes],
      );
      const depois = await cobrancaDoCaso(id);
      const resumo = (x) => x && { regime: x.regime, tabela_id: x.tabela_id, teto_centavos: x.teto_centavos, teto_periodo: x.teto_periodo,
        valor_fixo_centavos: x.valor_fixo_centavos, periodicidade: x.periodicidade, franquia_minutos: x.franquia_minutos,
        valor_por_processo_centavos: x.valor_por_processo_centavos, periodicidade_processo: x.periodicidade_processo, percentual_exito: x.percentual_exito };
      await registrarAuditoria({ usuario: u, acao: 'caso.cobranca', entidade: 'caso', entidadeId: id, antes: resumo(antes), depois: resumo(depois.cobranca), req });
      return [200, depois];
    }
  }
  if ((r = caminho.match(/^\/api\/casos\/(\d+)\/valores-profissional$/)) && m === 'PUT') {
    await exigirGerir(u);
    const id = Number(r[1]);
    await exigirCaso(id);
    if (!Array.isArray(corpo.valores)) falha(400, 'valores precisa ser uma lista.');
    if (corpo.valores.length > 200) falha(400, 'Valores demais (máximo 200).');
    const vistos = new Set();
    const valores = [];
    for (const v of corpo.valores) {
      const usuarioId = inteiro(v?.usuario_id, { campo: 'o profissional', obrigatorio: true });
      if (vistos.has(usuarioId)) falha(400, 'Profissional repetido.');
      vistos.add(usuarioId);
      if (!(await linha('SELECT 1 FROM usuarios WHERE id = $1 AND conta_id = $2', [usuarioId, u.conta_id]))) falha(400, 'Profissional não encontrado na equipe.');
      valores.push([usuarioId, valorHora(v?.valor_hora_centavos)]);
    }
    const antes = (await cobrancaDoCaso(id)).valores_profissional.map((x) => [x.usuario_id, x.valor_hora_centavos]);
    await transacao(async () => {
      await query('DELETE FROM casos_valores_profissional WHERE caso_id = $1', [id]);
      for (const [usuarioId, valor] of valores) {
        await query('INSERT INTO casos_valores_profissional (caso_id, usuario_id, valor_hora_centavos) VALUES ($1, $2, $3)', [id, usuarioId, valor]);
      }
    });
    await registrarAuditoria({ usuario: u, acao: 'caso.valores_profissional', entidade: 'caso', entidadeId: id, antes: { valores: antes }, depois: { valores }, req });
    return [200, await cobrancaDoCaso(id)];
  }
  if ((r = caminho.match(/^\/api\/casos\/(\d+)\/valor-hora$/)) && m === 'GET') {
    await exigirVerValores(u);
    const id = Number(r[1]);
    await exigirCaso(id);
    const usuarioId = inteiro(params.get('usuario'), { campo: 'o profissional', obrigatorio: true });
    const dia = data(params.get('data'), { campo: 'data' }) || hoje();
    return [200, { caso_id: id, usuario_id: usuarioId, data: dia, ...(await resolverValorHora(id, usuarioId, dia)) }];
  }

  return null;
}

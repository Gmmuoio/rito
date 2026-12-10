// Testes de Lançamento de horas (Issue #58, fase 3): quem lança, quem vê, valor congelado, faturável por regime,
// processos restritos, edição/exclusão só em aberto, resumo e auditoria.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
let pglite, socket, servidor, base, fecharBanco, cnj;

function sessao() {
  let cookie = null;
  return async (metodo, caminho, corpo) => {
    const res = await fetch(`${base}${caminho}`, {
      method: metodo,
      headers: { ...(corpo !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
      body: corpo !== undefined ? JSON.stringify(corpo) : undefined,
    });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    return { status: res.status, corpo: await res.json().catch(() => null) };
  };
}

before(async () => {
  pglite = new PGlite();
  await pglite.exec('CREATE ROLE rito_app NOLOGIN');
  socket = new PGLiteSocketServer({ db: pglite, port: 0, host: '127.0.0.1' });
  await socket.start();
  const porta = socket.server?.address?.().port ?? Number(socket.getServerConn().split(':').pop());
  Object.assign(process.env, {
    CADASTRO_ABERTO: '1', // os testes criam vários escritórios (sem a variável, só a primeira conta)
    DATABASE_URL: `postgres://postgres@127.0.0.1:${porta}/postgres?sslmode=disable`,
    DB_PAPEL: 'rito_app',
    PG_MAX_CONEXOES: '1',
    MONITOR: '0',
    WHATSAPP_PROVEDOR: 'simulador',
    IA_PROVEDOR: 'nenhum',
  });
  delete process.env.DATAJUD_API_KEY;
  const db = await import('../src/db.js');
  fecharBanco = db.fecharBanco;
  db.abrirBanco();
  const { migrar } = await import('../src/migrar.js');
  await migrar(path.join(AQUI, '..', 'migracoes'));
  const { digitoVerificador } = await import('../src/cnj.js');
  cnj = (n) => `${n}-${digitoVerificador(n, '2026', '8', '26', '0100')}.2026.8.26.0100`;
  const { criarServidor } = await import('../server.js');
  servidor = criarServidor();
  await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${servidor.address().port}`;
});

after(async () => {
  await new Promise((ok) => servidor?.close(ok));
  await fecharBanco?.();
  await socket?.stop();
  await pglite?.close();
});

const A = sessao(); // dono (Sênior)
const B = sessao(); // dono de outro escritório
const ADV = sessao(); // advogado (Júnior), sem permissão extra
const APR = sessao(); // advogado com aprovar_horas, responsável pelo caso K2
const FAT = sessao(); // advogado com faturar
const EST = sessao(); // estagiária (processos selecionados)
const SEC = sessao(); // secretaria, sem categoria
const ctx = {};
const AMANHA = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);

test('preparação: equipe, categorias, tabelas, casos e processos', async () => {
  assert.equal((await A('POST', '/api/auth/cadastro', { escritorio: 'Alfa', nome: 'Ana Dona', email: 'ana@alfa.test', senha: 'SenhaForte123' })).status, 201);
  assert.equal((await B('POST', '/api/auth/cadastro', { escritorio: 'Beta', nome: 'Bia Dona', email: 'bia@beta.test', senha: 'SenhaForte123' })).status, 201);
  ctx.dono = (await A('GET', '/api/eu')).corpo.usuario.id;
  for (const [s, chave, papel] of [[ADV, 'adv', 'advogado'], [APR, 'apr', 'advogado'], [FAT, 'fat', 'advogado'], [EST, 'est', 'estagiario'], [SEC, 'sec', 'secretaria']]) {
    const r = await A('POST', '/api/equipe', { nome: `Pessoa ${chave}`, email: `${chave}@alfa.test`, papel });
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    ctx[chave] = r.corpo.usuario.id;
    assert.equal((await s('POST', '/api/auth/entrar', { email: `${chave}@alfa.test`, senha: r.corpo.senha_provisoria })).status, 200);
  }
  assert.equal((await A('PATCH', `/api/equipe/${ctx.apr}/faturamento`, { permissoes_extras: ['aprovar_horas'] })).status, 200);
  assert.equal((await A('PATCH', `/api/equipe/${ctx.fat}/faturamento`, { permissoes_extras: ['faturar'] })).status, 200);

  const cat = async (nome) => (await A('POST', '/api/categorias-profissionais', { nome })).corpo.categoria.id;
  ctx.senior = await cat('Sênior');
  ctx.junior = await cat('Júnior');
  ctx.estag = await cat('Estagiário');
  for (const [u, c] of [[ctx.dono, ctx.senior], [ctx.adv, ctx.junior], [ctx.apr, ctx.junior], [ctx.fat, ctx.junior], [ctx.est, ctx.estag]]) {
    assert.equal((await A('PATCH', `/api/equipe/${u}/faturamento`, { categoria_id: c })).status, 200);
  }
  ctx.tPadrao = (await A('POST', '/api/tabelas-honorarios', { nome: 'Padrão', padrao: true, itens: [
    { categoria_id: ctx.senior, valor_hora_centavos: 60000 }, { categoria_id: ctx.junior, valor_hora_centavos: 30000 }, { categoria_id: ctx.estag, valor_hora_centavos: 10000 },
  ] })).corpo.tabela.id;
  const tNeg = (await A('POST', '/api/tabelas-honorarios', { nome: 'Negociada 1º semestre', vigencia_inicio: '2026-01-01', vigencia_fim: '2026-06-30',
    itens: [{ categoria_id: ctx.senior, valor_hora_centavos: 50000 }] })).corpo.tabela.id;

  ctx.c1 = (await A('POST', '/api/clientes', { nome: 'Cliente Um', tipo_pessoa: 'PJ' })).corpo.cliente.id;
  ctx.c2 = (await A('POST', '/api/clientes', { nome: 'Cliente Dois', tipo_pessoa: 'PJ' })).corpo.cliente.id;
  ctx.k1 = (await A('POST', '/api/casos', { cliente_id: ctx.c1, titulo: 'Contencioso Um' })).corpo.caso.id;
  ctx.k2 = (await A('POST', '/api/casos', { cliente_id: ctx.c2, titulo: 'Consultoria Dois', responsavel_id: ctx.apr })).corpo.caso.id;
  ctx.k3 = (await A('POST', '/api/casos', { cliente_id: ctx.c1, titulo: 'Encerrado' })).corpo.caso.id;
  assert.equal((await A('PATCH', `/api/casos/${ctx.k3}`, { situacao: 'encerrado' })).status, 200);
  assert.equal((await A('PUT', `/api/casos/${ctx.k1}/cobranca`, { regime: 'por_hora', tabela_id: tNeg })).status, 200);
  assert.equal((await A('PUT', `/api/casos/${ctx.k2}/cobranca`, { regime: 'fixo', valor_fixo_centavos: 300000 })).status, 200);

  ctx.p1 = (await A('POST', '/api/processos', { numero_cnj: cnj('0000201'), cliente_ids: [ctx.c1] })).corpo.processo.id;
  ctx.p2 = (await A('POST', '/api/processos', { numero_cnj: cnj('0000202'), cliente_ids: [ctx.c1] })).corpo.processo.id;
  ctx.p9 = (await A('POST', '/api/processos', { numero_cnj: cnj('0000209'), cliente_ids: [ctx.c2] })).corpo.processo.id;
  for (const [k, p] of [[ctx.k1, ctx.p1], [ctx.k1, ctx.p2], [ctx.k2, ctx.p9]]) {
    assert.equal((await A('POST', `/api/casos/${k}/processos`, { processo_id: p })).status, 200);
  }
  assert.equal((await A('PUT', `/api/equipe/${ctx.est}/processos`, { processo_ids: [ctx.p1] })).status, 200);
});

test('lançar: valor congelado pela regra da fase 2 e faturável conforme o regime', async () => {
  let r = await ADV('POST', '/api/apontamentos', { caso_id: ctx.k1, processo_id: ctx.p1, data: '2026-05-10', minutos: 60, descricao: 'Petição de juntada' });
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  ctx.aAdv = r.corpo.apontamento.id;
  assert.equal(r.corpo.apontamento.faturavel, true, 'por hora: faturável');
  assert.equal(r.corpo.apontamento.valor_hora_centavos, undefined, 'sem permissão, não vê valor');

  r = await A('POST', '/api/apontamentos', { caso_id: ctx.k1, data: '2026-06-01', minutos: 90, descricao: 'Reunião com cliente' });
  assert.equal(r.status, 201);
  ctx.aDono = r.corpo.apontamento.id;
  assert.deepEqual([r.corpo.apontamento.valor_hora_centavos, r.corpo.apontamento.valor_origem, r.corpo.apontamento.valor_centavos], [50000, 'tabela_do_caso', 75000]);

  r = await ADV('POST', '/api/apontamentos', { caso_id: ctx.k2, data: '2026-05-11', minutos: 30, descricao: 'Parecer' });
  assert.equal(r.corpo.apontamento.faturavel, false, 'fixo: não faturável por padrão');
  ctx.aAdvK2 = r.corpo.apontamento.id;

  const ruins = [
    [{ caso_id: ctx.k1, minutos: 0, descricao: 'x' }, 400, 'minutos'],
    [{ caso_id: ctx.k1, minutos: 1441, descricao: 'x' }, 400, 'mais de um dia'],
    [{ caso_id: ctx.k1, minutos: 10, descricao: 'x', data: AMANHA }, 400, 'futuro'],
    [{ caso_id: ctx.k1, minutos: 10 }, 400, 'descrição'],
    [{ caso_id: ctx.k3, minutos: 10, descricao: 'x' }, 400, 'caso encerrado'],
    [{ caso_id: ctx.k1, processo_id: ctx.p9, minutos: 10, descricao: 'x' }, 400, 'processo de outro caso'],
    [{ caso_id: 999999, minutos: 10, descricao: 'x' }, 400, 'caso inexistente'],
    [{ caso_id: ctx.k1, minutos: 10, descricao: 'x', usuario_id: ctx.dono }, 403, 'lançar por outra pessoa'],
  ];
  for (const [corpo, st, motivo] of ruins) assert.equal((await ADV('POST', '/api/apontamentos', corpo)).status, st, motivo);
  assert.equal((await B('POST', '/api/apontamentos', { caso_id: ctx.k1, minutos: 10, descricao: 'x' })).status, 400, 'caso de outro escritório');

  r = await A('POST', '/api/apontamentos', { caso_id: ctx.k1, usuario_id: ctx.adv, data: '2026-05-12', minutos: 15, descricao: 'Lançado pelo dono' });
  assert.equal(r.status, 201);
  assert.equal(r.corpo.apontamento.usuario_id, ctx.adv);
});

test('estagiário e secretaria lançam as próprias horas', async () => {
  assert.equal((await EST('POST', '/api/apontamentos', { caso_id: ctx.k1, processo_id: ctx.p1, data: '2026-05-13', minutos: 45, descricao: 'Pesquisa' })).status, 201);
  assert.equal((await EST('POST', '/api/apontamentos', { caso_id: ctx.k1, processo_id: ctx.p2, minutos: 45, descricao: 'x' })).status, 400, 'processo não liberado');
  assert.deepEqual((await EST('GET', `/api/apontamentos/casos/${ctx.k1}/processos`)).corpo.processos.map((p) => p.id), [ctx.p1]);

  const casos = await SEC('GET', '/api/apontamentos/casos');
  assert.equal(casos.status, 200);
  assert.deepEqual(casos.corpo.casos.map((k) => k.id).sort(), [ctx.k1, ctx.k2].sort(), 'só casos ativos');
  const r = await SEC('POST', '/api/apontamentos', { caso_id: ctx.k1, data: '2026-05-14', minutos: 20, descricao: 'Protocolo no fórum' });
  assert.equal(r.status, 201);
  ctx.aSec = r.corpo.apontamento.id;
  const ver = await A('GET', `/api/apontamentos/${ctx.aSec}`);
  assert.equal(ver.corpo.apontamento.valor_origem, 'sem_categoria');
});

test('quem vê o quê', async () => {
  const ids = async (s) => (await s('GET', '/api/apontamentos')).corpo.apontamentos.map((a) => a.id);
  const adv = await ids(ADV);
  assert.equal(adv.length, 3, 'advogado vê só as próprias (inclusive a lançada pelo dono para ele)');
  assert.ok(!adv.includes(ctx.aDono));
  assert.ok((await ids(APR)).includes(ctx.aAdvK2), 'aprovar_horas vê as do caso em que é responsável');
  assert.ok(!(await ids(APR)).includes(ctx.aAdv), 'mas não as de outros casos');
  const fat = await FAT('GET', '/api/apontamentos');
  assert.equal(fat.corpo.apontamentos.length, 6, 'faturar vê todas');
  assert.ok(fat.corpo.totais.valor_centavos > 0);
  assert.equal((await ADV('GET', '/api/apontamentos')).corpo.totais.valor_centavos, undefined);
  assert.equal((await ADV('GET', `/api/apontamentos/${ctx.aDono}`)).status, 404);
  assert.equal((await B('GET', '/api/apontamentos')).corpo.apontamentos.length, 0);
  assert.equal((await B('GET', `/api/apontamentos/${ctx.aAdv}`)).status, 404);

  // processo restrito: lançamento em processo que a pessoa não vê some até para quem vê "todas" se o processo for restrito a ela
  assert.equal((await A('PATCH', `/api/equipe/${ctx.fat}`, { acesso_processos: 'selecionados' })).status, 200);
  assert.ok(!(await ids(FAT)).includes(ctx.aAdv), 'lançamento em processo invisível fica oculto (RLS)');
  assert.equal((await A('PATCH', `/api/equipe/${ctx.fat}`, { acesso_processos: 'todos' })).status, 200);

  const filtrado = await FAT('GET', `/api/apontamentos?cliente=${ctx.c2}&de=2026-05-01&ate=2026-05-31`);
  assert.deepEqual(filtrado.corpo.apontamentos.map((a) => a.id), [ctx.aAdvK2]);
  assert.equal((await FAT('GET', '/api/apontamentos?de=2026-06-01&ate=2026-05-01')).status, 400);
});

test('editar e excluir: só em aberto; mudar a data recalcula o valor; valor já lançado não muda com a tabela', async () => {
  let r = await ADV('PATCH', `/api/apontamentos/${ctx.aAdv}`, { minutos: 75, descricao: 'Petição de juntada (revisada)' });
  assert.equal(r.status, 200);
  assert.equal(r.corpo.apontamento.minutos, 75);
  assert.equal((await ADV('PATCH', `/api/apontamentos/${ctx.aSec}`, { minutos: 1 })).status, 404, 'não é dele');
  assert.equal((await ADV('PATCH', `/api/apontamentos/${ctx.aAdv}`, {})).status, 400);
  assert.equal((await ADV('PATCH', `/api/apontamentos/${ctx.aAdv}`, { processo_id: ctx.p9 })).status, 400);

  assert.equal((await A('PUT', `/api/tabelas-honorarios/${ctx.tPadrao}/itens`, { itens: [{ categoria_id: ctx.senior, valor_hora_centavos: 70000 }] })).status, 200);
  assert.equal((await A('GET', `/api/apontamentos/${ctx.aDono}`)).corpo.apontamento.valor_hora_centavos, 50000, 'valor congelado');
  r = await A('PATCH', `/api/apontamentos/${ctx.aDono}`, { data: '2026-07-01' });
  assert.deepEqual([r.corpo.apontamento.valor_hora_centavos, r.corpo.apontamento.valor_origem], [70000, 'tabela_padrao'], 'nova data fora da vigência da negociada');

  // "aprovado não altera" é testado na fase 4, com a rota de revisão
  assert.equal((await ADV('DELETE', `/api/apontamentos/${ctx.aAdv}`, {})).status, 200);
  assert.equal((await ADV('GET', `/api/apontamentos/${ctx.aAdv}`)).status, 404);
  assert.equal((await A('DELETE', `/api/apontamentos/${ctx.aSec}`, {})).status, 200, 'dono (aprova todas) exclui lançamento de outra pessoa');
});

test('resumo por cliente, caso e profissional', async () => {
  let r = await FAT('GET', '/api/apontamentos/resumo?agrupar=usuario');
  assert.equal(r.status, 200);
  const dono = r.corpo.grupos.find((g) => g.id === ctx.dono);
  assert.equal(dono.minutos, 90);
  assert.equal(dono.valor_centavos, 105000, '90 min a R$ 700/h');
  r = await FAT('GET', '/api/apontamentos/resumo?agrupar=cliente');
  const c2 = r.corpo.grupos.find((g) => g.id === ctx.c2);
  assert.deepEqual([c2.minutos, c2.minutos_faturaveis, c2.valor_centavos], [30, 0, 0], 'fixo: horas registradas, nada a faturar');
  r = await ADV('GET', '/api/apontamentos/resumo?agrupar=caso');
  assert.equal(r.status, 200);
  assert.ok(r.corpo.grupos.every((g) => g.valor_centavos === undefined), 'sem permissão, resumo sem valores');
  assert.equal((await ADV('GET', '/api/apontamentos/resumo?agrupar=planeta')).status, 400);
});

test('auditoria dos lançamentos sem a descrição', async () => {
  const r = await A('GET', '/api/auditoria?entidade=apontamento&limite=100');
  const acoes = new Set(r.corpo.registros.map((x) => x.acao));
  for (const a of ['apontamento.criar', 'apontamento.editar', 'apontamento.excluir']) assert.ok(acoes.has(a), `falta ${a}`);
  assert.ok(!JSON.stringify(r.corpo.registros).includes('Petição de juntada'), 'descrição não vai para a auditoria');
});

// Testes de Cobrança (Issue #58, fase 2): categorias profissionais customizáveis, permissões extras por usuário,
// tabelas de honorários (padrão e por caso, com vigência), regime de cobrança do caso e resolução do valor da hora.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
let pglite, socket, servidor, base, fecharBanco;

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

const A = sessao(); // dono do escritório A (Advogado Sênior 4)
const B = sessao(); // dono do escritório B
const ADV = sessao(); // advogado do A (Advogado Júnior 1), sem permissão extra
const GER = sessao(); // advogado do A com gerir_cobranca
const FIN = sessao(); // secretaria do A com faturar (sem categoria)
const ctx = {};

test('preparação: escritórios, equipe, cliente e caso', async () => {
  assert.equal((await A('POST', '/api/auth/cadastro', { escritorio: 'Alfa', nome: 'Ana Dona', email: 'ana@alfa.test', senha: 'SenhaForte123' })).status, 201);
  assert.equal((await B('POST', '/api/auth/cadastro', { escritorio: 'Beta', nome: 'Bia Dona', email: 'bia@beta.test', senha: 'SenhaForte123' })).status, 201);
  ctx.dono = (await A('GET', '/api/eu')).corpo.usuario.id;
  for (const [s, chave, papel, email] of [[ADV, 'adv', 'advogado', 'adv@alfa.test'], [GER, 'ger', 'advogado', 'ger@alfa.test'], [FIN, 'fin', 'secretaria', 'fin@alfa.test']]) {
    const r = await A('POST', '/api/equipe', { nome: `Pessoa ${chave}`, email, papel });
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    ctx[chave] = r.corpo.usuario.id;
    assert.equal((await s('POST', '/api/auth/entrar', { email, senha: r.corpo.senha_provisoria })).status, 200);
  }
  const cli = (await A('POST', '/api/clientes', { nome: 'Cliente Um', tipo_pessoa: 'PJ' })).corpo.cliente.id;
  ctx.k = (await A('POST', '/api/casos', { cliente_id: cli, titulo: 'Consultoria 2026' })).corpo.caso.id;
});

test('permissões extras: só o dono concede; valores invisíveis sem permissão', async () => {
  assert.equal((await ADV('POST', '/api/categorias-profissionais', { nome: 'X' })).status, 403);
  assert.equal((await ADV('GET', '/api/tabelas-honorarios')).status, 403, 'advogado sem permissão não vê valores');
  assert.equal((await ADV('GET', '/api/equipe/faturamento')).status, 403);
  assert.equal((await ADV('PATCH', `/api/equipe/${ctx.adv}/faturamento`, { permissoes_extras: ['gerir_cobranca'] })).status, 403, 'ninguém se dá permissão');

  assert.equal((await A('PATCH', `/api/equipe/${ctx.ger}/faturamento`, { permissoes_extras: ['voar'] })).status, 400);
  assert.equal((await A('PATCH', `/api/equipe/${ctx.dono}/faturamento`, { permissoes_extras: ['faturar'] })).status, 400, 'dono já tem todas');
  let r = await A('PATCH', `/api/equipe/${ctx.ger}/faturamento`, { permissoes_extras: ['gerir_cobranca', 'gerir_cobranca'] });
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.deepEqual(r.corpo.usuario.permissoes_extras, ['gerir_cobranca']);
  assert.equal((await A('PATCH', `/api/equipe/${ctx.fin}/faturamento`, { permissoes_extras: ['faturar'] })).status, 200);
  assert.equal((await GER('PATCH', `/api/equipe/${ctx.fin}/faturamento`, { permissoes_extras: [] })).status, 403, 'gerir_cobranca não concede permissão');
  assert.equal((await A('PATCH', `/api/equipe/999999/faturamento`, { categoria_id: null })).status, 404);

  r = await GER('GET', '/api/equipe/faturamento');
  assert.equal(r.status, 200);
  assert.equal(r.corpo.equipe.find((x) => x.id === ctx.dono).permissoes_extras.length, 4);
});

test('categorias customizáveis com cargo e nível', async () => {
  let r = await GER('POST', '/api/categorias-profissionais', { nome: 'Advogado Sênior 4', cargo: 'Advogado', nivel: 4, ordem: 1 });
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  ctx.senior4 = r.corpo.categoria.id;
  ctx.junior1 = (await A('POST', '/api/categorias-profissionais', { nome: 'Advogado Júnior 1', cargo: 'Advogado', nivel: 1, ordem: 2 })).corpo.categoria.id;
  ctx.estag = (await A('POST', '/api/categorias-profissionais', { nome: 'Estagiário 2º ano', cargo: 'Estagiário', ordem: 3 })).corpo.categoria.id;
  assert.equal((await A('POST', '/api/categorias-profissionais', { nome: 'advogado sênior 4' })).status, 409, 'nome não repete');
  assert.equal((await A('POST', '/api/categorias-profissionais', { nome: 'Z', nivel: 100 })).status, 400);

  assert.equal((await A('PATCH', `/api/categorias-profissionais/${ctx.estag}`, { ativa: false })).corpo.categoria.ativa, false);
  assert.equal((await ADV('GET', '/api/categorias-profissionais')).corpo.categorias.length, 2, 'lista padrão traz só ativas');
  assert.equal((await A('GET', '/api/categorias-profissionais?todas=1')).corpo.categorias.length, 3);

  assert.equal((await GER('PATCH', `/api/equipe/${ctx.dono}/faturamento`, { categoria_id: ctx.senior4 })).status, 200);
  assert.equal((await GER('PATCH', `/api/equipe/${ctx.adv}/faturamento`, { categoria_id: ctx.junior1 })).status, 200);
  assert.equal((await A('PATCH', `/api/equipe/${ctx.adv}/faturamento`, { categoria_id: 999999 })).status, 404);
  assert.equal((await B('GET', '/api/categorias-profissionais')).corpo.categorias.length, 0, 'outro escritório não vê');
});

test('tabelas de honorários: padrão única, vigência e itens por categoria', async () => {
  assert.equal((await FIN('POST', '/api/tabelas-honorarios', { nome: 'X' })).status, 403, 'faturar vê mas não altera');
  assert.equal((await A('POST', '/api/tabelas-honorarios', { nome: 'X', vigencia_inicio: '2026-12-31', vigencia_fim: '2026-01-01' })).status, 400);
  assert.equal((await A('POST', '/api/tabelas-honorarios', { nome: 'X', itens: [{ categoria_id: ctx.senior4, valor_hora_centavos: 1 }, { categoria_id: ctx.senior4, valor_hora_centavos: 2 }] })).status, 400);

  let r = await A('POST', '/api/tabelas-honorarios', { nome: 'Tabela 2025', padrao: true, itens: [{ categoria_id: ctx.senior4, valor_hora_centavos: 55000 }] });
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  ctx.t2025 = r.corpo.tabela.id;
  r = await GER('POST', '/api/tabelas-honorarios', {
    nome: 'Tabela 2026', padrao: true,
    itens: [{ categoria_id: ctx.senior4, valor_hora_centavos: 60000 }, { categoria_id: ctx.junior1, valor_hora_centavos: 30000 }],
  });
  assert.equal(r.status, 201);
  ctx.t2026 = r.corpo.tabela.id;
  assert.equal(r.corpo.tabela.itens.length, 2);
  assert.equal((await A('GET', `/api/tabelas-honorarios/${ctx.t2025}`)).corpo.tabela.padrao, false, 'só uma tabela padrão');

  r = await A('POST', '/api/tabelas-honorarios', {
    nome: 'Cliente Um negociada', vigencia_inicio: '2026-01-01', vigencia_fim: '2026-12-31',
    itens: [{ categoria_id: ctx.senior4, valor_hora_centavos: 50000 }],
  });
  ctx.tNeg = r.corpo.tabela.id;
  assert.equal((await A('PATCH', `/api/tabelas-honorarios/${ctx.tNeg}`, { vigencia_fim: '2025-01-01' })).status, 400);

  r = await FIN('GET', '/api/tabelas-honorarios');
  assert.equal(r.status, 200);
  assert.equal(r.corpo.tabelas[0].id, ctx.t2026, 'padrão primeiro');
  assert.equal((await B('GET', `/api/tabelas-honorarios/${ctx.t2026}`)).status, 404, 'outro escritório não vê');

  r = await A('PUT', `/api/tabelas-honorarios/${ctx.t2025}/itens`, { itens: [] });
  assert.equal(r.corpo.tabela.itens.length, 0);
});

test('regime de cobrança do caso', async () => {
  assert.equal((await ADV('PUT', `/api/casos/${ctx.k}/cobranca`, { regime: 'por_hora' })).status, 403);
  assert.equal((await A('PUT', `/api/casos/${ctx.k}/cobranca`, { regime: 'mensalidade' })).status, 400);
  assert.equal((await A('PUT', `/api/casos/${ctx.k}/cobranca`, { regime: 'fixo' })).status, 400, 'fixo exige valor');
  assert.equal((await A('PUT', `/api/casos/${ctx.k}/cobranca`, { regime: 'por_processo' })).status, 400, 'por processo exige valor');

  let r = await A('PUT', `/api/casos/${ctx.k}/cobranca`, { regime: 'fixo', valor_fixo_centavos: 500000, franquia_minutos: 600, teto_centavos: 1 });
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.equal(r.corpo.cobranca.periodicidade, 'mensal');
  assert.equal(r.corpo.cobranca.franquia_minutos, 600);
  assert.equal(r.corpo.cobranca.teto_centavos, null, 'teto não vale para fixo');

  r = await GER('PUT', `/api/casos/${ctx.k}/cobranca`, { regime: 'por_hora', tabela_id: ctx.tNeg, teto_centavos: 1000000, percentual_exito: 10 });
  assert.equal(r.status, 200);
  assert.equal(r.corpo.cobranca.regime, 'por_hora');
  assert.equal(r.corpo.cobranca.teto_periodo, 'mensal');
  assert.equal(r.corpo.cobranca.valor_fixo_centavos, null, 'troca de regime limpa o anterior');
  assert.equal(r.corpo.cobranca.franquia_minutos, null);
  assert.equal(r.corpo.cobranca.tabela_nome, 'Cliente Um negociada');
  assert.equal(r.corpo.cobranca.percentual_exito, 10);

  assert.equal((await FIN('GET', `/api/casos/${ctx.k}/cobranca`)).status, 200);
  assert.equal((await ADV('GET', `/api/casos/${ctx.k}/cobranca`)).status, 403);
  assert.equal((await B('GET', `/api/casos/${ctx.k}/cobranca`)).status, 404);
  assert.equal((await B('PUT', `/api/casos/${ctx.k}/cobranca`, { regime: 'por_hora' })).status, 404);
});

test('valor da hora: profissional no caso → tabela do caso (vigente) → tabela padrão', async () => {
  const vh = async (usuario, dia) => (await FIN('GET', `/api/casos/${ctx.k}/valor-hora?usuario=${usuario}&data=${dia}`)).corpo;

  let v = await vh(ctx.dono, '2026-06-01');
  assert.deepEqual([v.valor_hora_centavos, v.origem, v.tabela_id], [50000, 'tabela_do_caso', ctx.tNeg]);
  v = await vh(ctx.adv, '2026-06-01');
  assert.deepEqual([v.valor_hora_centavos, v.origem], [30000, 'tabela_padrao'], 'categoria sem item na tabela do caso cai na padrão');
  v = await vh(ctx.dono, '2027-02-01');
  assert.deepEqual([v.valor_hora_centavos, v.origem], [60000, 'tabela_padrao'], 'fora da vigência da tabela do caso');
  v = await vh(ctx.fin, '2026-06-01');
  assert.equal(v.origem, 'sem_categoria');

  assert.equal((await A('PUT', `/api/casos/${ctx.k}/valores-profissional`, { valores: [{ usuario_id: ctx.adv, valor_hora_centavos: 1 }, { usuario_id: ctx.adv, valor_hora_centavos: 2 }] })).status, 400);
  const r = await A('PUT', `/api/casos/${ctx.k}/valores-profissional`, { valores: [{ usuario_id: ctx.adv, valor_hora_centavos: 45000 }] });
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.equal(r.corpo.valores_profissional[0].valor_hora_centavos, 45000);
  v = await vh(ctx.adv, '2026-06-01');
  assert.deepEqual([v.valor_hora_centavos, v.origem], [45000, 'profissional_no_caso']);

  assert.equal((await A('PATCH', `/api/tabelas-honorarios/${ctx.t2026}`, { ativa: false })).status, 200);
  v = await vh(ctx.dono, '2027-02-01');
  assert.equal(v.origem, 'sem_valor', 'tabela inativa não vale');
  assert.equal((await ADV('GET', `/api/casos/${ctx.k}/valor-hora?usuario=${ctx.adv}`)).status, 403);
});

test('auditoria registra mudanças de cobrança', async () => {
  const r = await A('GET', '/api/auditoria?limite=200');
  const acoes = new Set(r.corpo.registros.map((x) => x.acao));
  for (const a of ['categoria.criar', 'categoria.editar', 'equipe.alterar_faturamento', 'tabela_honorarios.criar', 'tabela_honorarios.editar', 'tabela_honorarios.itens', 'caso.cobranca', 'caso.valores_profissional']) {
    assert.ok(acoes.has(a), `falta ${a}`);
  }
});

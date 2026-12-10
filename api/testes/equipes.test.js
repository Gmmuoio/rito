// Testes das equipes do escritório (migração 044):
//   - equipes = setores do atendimento; o dono define quem é de cada uma (advogado não)
//   - advogado põe o processo numa equipe; estagiário não
//   - cabeçalho X-Rito-Equipe recorta processos, prazos e Radar; sem ele, nada muda
//   - equipe de outro escritório não existe (RLS)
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
  return async (metodo, caminho, corpo, { equipe } = {}) => {
    const res = await fetch(`${base}${caminho}`, {
      method: metodo,
      headers: {
        ...(corpo !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(cookie ? { Cookie: cookie } : {}),
        ...(equipe !== undefined ? { 'X-Rito-Equipe': String(equipe) } : {}),
      },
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
    CORS_ORIGENS: 'https://painel.exemplo.test',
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

const A = sessao(); // dona do escritório Alfa
const ADV = sessao(); // advogado do Alfa
const EST = sessao(); // estagiária do Alfa
const B = sessao(); // dono de outro escritório
const ctx = {};
const AMANHA = new Date(Date.now() + 86400000).toISOString().slice(0, 10);

test('equipes: membros, processo na equipe, recorte por X-Rito-Equipe e isolamento', async () => {
  assert.equal((await A('POST', '/api/auth/cadastro', { escritorio: 'Alfa', nome: 'Ana Dona', email: 'ana@eq.test', senha: 'SenhaForte123' })).status, 201);
  assert.equal((await B('POST', '/api/auth/cadastro', { escritorio: 'Beta', nome: 'Bia Dona', email: 'bia@eq.test', senha: 'SenhaForte123' })).status, 201);
  for (const [s, chave, papel] of [[ADV, 'adv', 'advogado'], [EST, 'est', 'estagiario']]) {
    const r = await A('POST', '/api/equipe', { nome: `Pessoa ${chave}`, email: `${chave}@eq.test`, papel });
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    ctx[chave] = r.corpo.usuario.id;
    assert.equal((await s('POST', '/api/auth/entrar', { email: `${chave}@eq.test`, senha: r.corpo.senha_provisoria })).status, 200);
  }

  // as equipes são os setores do atendimento (criados na primeira leitura)
  const lista = await A('GET', '/api/equipes');
  assert.equal(lista.status, 200);
  assert.ok(lista.corpo.equipes.length >= 4);
  const trab = lista.corpo.equipes.find((e) => /trabalh/i.test(e.nome));
  const civel = lista.corpo.equipes.find((e) => /c[íi]vel/i.test(e.nome));
  assert.ok(trab && civel);

  // só o dono define quem é da equipe
  assert.equal((await ADV('PUT', `/api/equipes/${trab.id}/membros`, { usuarios: [ctx.adv] })).status, 403);
  assert.equal((await A('PUT', `/api/equipes/${trab.id}/membros`, { usuarios: [ctx.adv, ctx.est] })).status, 200);
  assert.equal((await A('PUT', `/api/equipes/${trab.id}/membros`, { usuarios: [999999] })).status, 400);
  const depois = (await ADV('GET', '/api/equipes')).corpo.equipes.find((e) => e.id === trab.id);
  assert.equal(depois.membros.length, 2);
  assert.equal(depois.minha, true);

  // dois processos: um vai para Trabalhista, o outro fica sem equipe
  const p1 = (await A('POST', '/api/processos', { numero_cnj: cnj('0000301') })).corpo.processo.id;
  const p2 = (await A('POST', '/api/processos', { numero_cnj: cnj('0000302') })).corpo.processo.id;
  assert.equal((await EST('PATCH', `/api/processos/${p1}/equipe`, { equipe_id: trab.id })).status, 403);
  const pos = await ADV('PATCH', `/api/processos/${p1}/equipe`, { equipe_id: trab.id });
  assert.equal(pos.status, 200, JSON.stringify(pos.corpo));
  assert.equal(pos.corpo.equipe_id, trab.id);
  for (const p of [p1, p2]) {
    assert.equal((await A('POST', '/api/prazos', { descricao: `Prazo do ${p}`, processo_id: p, vencimento: AMANHA })).status, 201);
  }

  // sem cabeçalho: tudo, como antes
  assert.equal((await A('GET', '/api/processos')).corpo.processos.length, 2);
  assert.equal((await A('GET', '/api/prazos')).corpo.prazos.length, 2);
  // com a equipe: só o que é dela
  const soTrab = await A('GET', '/api/processos', undefined, { equipe: trab.id });
  assert.deepEqual(soTrab.corpo.processos.map((p) => p.id), [p1]);
  assert.equal(soTrab.corpo.processos[0].equipe_id, trab.id);
  assert.deepEqual((await A('GET', '/api/prazos', undefined, { equipe: trab.id })).corpo.prazos.map((z) => z.processo_id), [p1]);
  assert.equal((await A('GET', '/api/processos', undefined, { equipe: civel.id })).corpo.processos.length, 0);
  // "todas" e valor estranho no cabeçalho não filtram
  assert.equal((await A('GET', '/api/processos', undefined, { equipe: 'todas' })).corpo.processos.length, 2);
  assert.equal((await A('GET', '/api/processos', undefined, { equipe: 'x' })).corpo.processos.length, 2);

  // Radar recortado: prazo do processo sem equipe some; contagens acompanham
  const radarTodos = (await A('GET', '/api/radar?de=todos')).corpo;
  const radarTrab = (await A('GET', '/api/radar?de=todos', undefined, { equipe: trab.id })).corpo;
  const prazosDe = (r) => r.itens.filter((i) => i.tipo === 'prazo').map((i) => i.processo?.id);
  assert.deepEqual(prazosDe(radarTodos).sort(), [p1, p2].sort());
  assert.deepEqual(prazosDe(radarTrab), [p1]);
  assert.equal(radarTrab.por_tipo.prazo, 1);
  assert.equal((await A('GET', '/api/radar/resumo?de=todos', undefined, { equipe: trab.id })).corpo.por_tipo.prazo, 1);

  // equipe desativada não recebe processo
  assert.equal((await A('PATCH', `/api/whatsapp/setores/${civel.id}`, { ativo: false })).status, 200);
  assert.equal((await ADV('PATCH', `/api/processos/${p2}/equipe`, { equipe_id: civel.id })).status, 400);
  assert.equal((await A('PATCH', `/api/whatsapp/setores/${civel.id}`, { ativo: true })).status, 200);

  // painel em outro domínio: o preflight do CORS libera o cabeçalho da equipe
  const pre = await fetch(`${base}/api/processos`, { method: 'OPTIONS', headers: { Origin: 'https://painel.exemplo.test', 'Access-Control-Request-Headers': 'x-rito-equipe' } });
  assert.equal(pre.status, 204);
  assert.match(pre.headers.get('access-control-allow-headers') || '', /X-Rito-Equipe/i);

  // tirar da equipe
  assert.equal((await ADV('PATCH', `/api/processos/${p1}/equipe`, { equipe_id: null })).status, 200);
  assert.equal((await A('GET', '/api/processos', undefined, { equipe: trab.id })).corpo.processos.length, 0);

  // outro escritório: a equipe do Alfa não existe para o Beta
  assert.equal((await B('PUT', `/api/equipes/${trab.id}/membros`, { usuarios: [] })).status, 404);
  const doBeta = (await B('GET', '/api/equipes')).corpo.equipes;
  assert.ok(!doBeta.some((e) => e.id === trab.id));
  assert.ok(doBeta.every((e) => e.membros.length === 0));
});

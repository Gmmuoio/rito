// Testes de Casos (Issue #58, fase 1): Cliente → Caso → Processos.
// Cobre permissões por papel, regra "um processo em um caso só", cliente do caso precisa ser parte do processo,
// encerrar/reabrir, RLS entre escritórios e RLS de processos restritos (estagiário), e auditoria.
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
  cnj = (n) => `${n}-${digitoVerificador(n, '2026', '8', '26', '0100')}.2026.8.26.0100`; // números fictícios válidos (TJSP)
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

const A = sessao(); // dono do escritório A
const B = sessao(); // dono do escritório B
const ADV = sessao(); // advogado do A
const EST = sessao(); // estagiária do A (vê só processos liberados)
const SEC = sessao(); // secretaria do A (sem conteúdo jurídico)
const ctx = {};

async function membro(papel, email) {
  const r = await A('POST', '/api/equipe', { nome: `Pessoa ${papel}`, email, papel });
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  return r.corpo;
}

test('preparação: dois escritórios, equipe, clientes e processos', async () => {
  assert.equal((await A('POST', '/api/auth/cadastro', { escritorio: 'Alfa', nome: 'Ana Dona', email: 'ana@alfa.test', senha: 'SenhaForte123' })).status, 201);
  assert.equal((await B('POST', '/api/auth/cadastro', { escritorio: 'Beta', nome: 'Bia Dona', email: 'bia@beta.test', senha: 'SenhaForte123' })).status, 201);
  for (const [s, papel, email] of [[ADV, 'advogado', 'adv@alfa.test'], [EST, 'estagiario', 'est@alfa.test'], [SEC, 'secretaria', 'sec@alfa.test']]) {
    const m = await membro(papel, email);
    ctx[papel] = m.usuario.id;
    assert.equal((await s('POST', '/api/auth/entrar', { email, senha: m.senha_provisoria })).status, 200);
  }
  ctx.c1 = (await A('POST', '/api/clientes', { nome: 'Cliente Um', tipo_pessoa: 'PJ' })).corpo.cliente.id;
  ctx.c2 = (await A('POST', '/api/clientes', { nome: 'Cliente Dois', tipo_pessoa: 'PF' })).corpo.cliente.id;
  ctx.cB = (await B('POST', '/api/clientes', { nome: 'Cliente do Beta', tipo_pessoa: 'PF' })).corpo.cliente.id;

  let r = await A('POST', '/api/processos', { numero_cnj: cnj('0000101'), cliente_ids: [ctx.c1], polo: 'ativo' });
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  ctx.p1 = r.corpo.processo.id;
  assert.equal(r.corpo.processo.caso_id, null);
  ctx.p2 = (await A('POST', '/api/processos', { numero_cnj: cnj('0000102'), cliente_ids: [ctx.c2] })).corpo.processo.id;
  ctx.p3 = (await A('POST', '/api/processos', { numero_cnj: cnj('0000103') })).corpo.processo.id; // sem cliente ligado
});

test('criar caso: validação e permissões por papel', async () => {
  assert.equal((await A('POST', '/api/casos', { cliente_id: ctx.c1 })).status, 400, 'título obrigatório');
  assert.equal((await A('POST', '/api/casos', { cliente_id: ctx.cB, titulo: 'X' })).status, 400, 'cliente de outro escritório não existe aqui');
  assert.equal((await EST('POST', '/api/casos', { cliente_id: ctx.c1, titulo: 'X' })).status, 403, 'estagiário não abre caso');
  assert.equal((await SEC('GET', '/api/casos')).status, 403, 'secretaria não vê conteúdo jurídico');

  const r = await ADV('POST', '/api/casos', { cliente_id: ctx.c1, titulo: 'Trabalhista x Empresa X', codigo: 'PASTA-001', area: 'trabalhista' });
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  const k = r.corpo.caso;
  ctx.k1 = k.id;
  assert.equal(k.cliente_nome, 'Cliente Um');
  assert.equal(k.responsavel_id, ctx.advogado, 'responsável padrão é quem abriu');
  assert.equal(k.situacao, 'ativo');
  assert.match(k.aberto_em, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(k.processos_qtd, 0);

  assert.equal((await A('POST', '/api/casos', { cliente_id: ctx.c1, titulo: 'Outro', codigo: 'pasta-001' })).status, 409, 'código da pasta não repete (sem diferenciar maiúsculas)');
  ctx.k2 = (await A('POST', '/api/casos', { cliente_id: ctx.c1, titulo: 'Consultoria contratos', responsavel_id: ctx.advogado })).corpo.caso.id;
  assert.equal((await A('POST', '/api/casos', { cliente_id: ctx.c1, titulo: 'Y', responsavel_id: 999999 })).status, 400, 'responsável precisa ser da equipe');

  const lista = await EST('GET', `/api/casos?cliente=${ctx.c1}`);
  assert.equal(lista.status, 200);
  assert.equal(lista.corpo.casos.length, 2);
  assert.equal((await A('GET', '/api/casos?busca=pasta-0')).corpo.casos.length, 1, 'busca pelo código');
  assert.equal((await A('GET', '/api/casos?busca=cliente um')).corpo.casos.length, 2, 'busca pelo nome do cliente');
});

test('ligar processo: um caso só, cliente do caso precisa ser parte', async () => {
  let r = await A('POST', `/api/casos/${ctx.k1}/processos`, { processo_id: ctx.p1 });
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.equal(r.corpo.caso.processos_qtd, 1);
  assert.equal((await A('GET', `/api/processos/${ctx.p1}`)).corpo.processo.caso_id, ctx.k1);
  assert.equal((await A('POST', `/api/casos/${ctx.k1}/processos`, { processo_id: ctx.p1 })).status, 200, 'repetir é inofensivo');

  r = await A('POST', `/api/casos/${ctx.k1}/processos`, { processo_id: ctx.p2 });
  assert.equal(r.status, 400, 'Cliente Um não é parte do processo 2');

  r = await A('POST', `/api/casos/${ctx.k2}/processos`, { processo_id: ctx.p1 });
  assert.equal(r.status, 409, 'já está em outro caso');
  assert.equal(r.corpo.caso_atual_id, ctx.k1);
  r = await A('POST', `/api/casos/${ctx.k2}/processos`, { processo_id: ctx.p1, mover: true });
  assert.equal(r.status, 200);
  assert.equal((await A('GET', `/api/casos/${ctx.k1}`)).corpo.caso.processos_qtd, 0);

  assert.equal((await A('POST', `/api/casos/${ctx.k1}/processos`, { processo_id: ctx.p3 })).status, 200, 'processo sem cliente ligado pode entrar');
  assert.equal((await EST('POST', `/api/casos/${ctx.k1}/processos`, { processo_id: ctx.p1 })).status, 403);
  assert.equal((await A('POST', `/api/casos/${ctx.k1}/processos`, { processo_id: 999999 })).status, 404);
});

test('RLS: estagiário só vê processos liberados dentro do caso; outro escritório não vê o caso', async () => {
  let r = await EST('GET', `/api/casos/${ctx.k1}`);
  assert.equal(r.status, 200);
  assert.equal(r.corpo.processos.length, 0, 'sem processos liberados');
  assert.equal(r.corpo.caso.processos_qtd, 0, 'contagem também respeita a RLS');

  assert.equal((await A('PUT', `/api/equipe/${ctx.estagiario}/processos`, { processo_ids: [ctx.p3] })).status, 200);
  r = await EST('GET', `/api/casos/${ctx.k1}`);
  assert.deepEqual(r.corpo.processos.map((p) => p.id), [ctx.p3]);

  assert.equal((await B('GET', `/api/casos/${ctx.k1}`)).status, 404);
  assert.equal((await B('GET', '/api/casos')).corpo.casos.length, 0);
  assert.equal((await B('PATCH', `/api/casos/${ctx.k1}`, { titulo: 'invadido' })).status, 404);
  assert.equal((await B('POST', `/api/casos/${ctx.k1}/processos`, { processo_id: ctx.p1 })).status, 404);
});

test('encerrar, reabrir e soltar processo', async () => {
  assert.equal((await A('PATCH', `/api/casos/${ctx.k1}`, {})).status, 400, 'nada para alterar');
  assert.equal((await A('PATCH', `/api/casos/${ctx.k1}`, { situacao: 'encerrado', encerrado_em: '2000-01-01' })).status, 400, 'antes da abertura');
  let r = await A('PATCH', `/api/casos/${ctx.k1}`, { situacao: 'encerrado' });
  assert.equal(r.status, 200);
  assert.equal(r.corpo.caso.situacao, 'encerrado');
  assert.ok(r.corpo.caso.encerrado_em);
  assert.equal((await A('GET', '/api/casos')).corpo.casos.some((k) => k.id === ctx.k1), false, 'lista padrão só traz ativos');
  assert.equal((await A('GET', '/api/casos?situacao=todos')).corpo.casos.some((k) => k.id === ctx.k1), true);
  assert.equal((await A('POST', `/api/casos/${ctx.k1}/processos`, { processo_id: ctx.p2 })).status, 400, 'caso encerrado não recebe processo');

  r = await A('PATCH', `/api/casos/${ctx.k1}`, { situacao: 'ativo' });
  assert.equal(r.corpo.caso.encerrado_em, null);

  assert.equal((await A('DELETE', `/api/casos/${ctx.k1}/processos/${ctx.p3}`, {})).status, 200);
  assert.equal((await A('DELETE', `/api/casos/${ctx.k1}/processos/${ctx.p3}`, {})).status, 404);
  assert.equal((await A('GET', `/api/processos/${ctx.p3}`)).corpo.processo.caso_id, null);
});

test('auditoria registra as ações de caso sem dados pessoais', async () => {
  const r = await A('GET', '/api/auditoria?entidade=caso&limite=50');
  assert.equal(r.status, 200);
  const acoes = new Set(r.corpo.registros.map((x) => x.acao));
  for (const a of ['caso.criar', 'caso.editar', 'caso.ligar_processo', 'caso.soltar_processo']) assert.ok(acoes.has(a), `falta ${a}`);
  const texto = JSON.stringify(r.corpo.registros.map((x) => [x.antes, x.depois]));
  assert.ok(!texto.includes('Trabalhista x Empresa X'), 'título não vai para a auditoria');
});

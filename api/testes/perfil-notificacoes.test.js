// Minha conta (PATCH /api/eu) e notificações (o sino do topo).
//   - a pessoa troca nome, OAB, telefone e foto; e-mail só com a senha atual (e derruba as outras sessões)
//   - só o responsável muda o nome do escritório
//   - notificações = itens do Radar da pessoa + "lida"; marcar uma, marcar todas; o cargo recorta igual ao Radar
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
let pglite, socket, servidor, base, fecharBanco, cnj;

async function cru(metodo, caminho, { corpo, headers = {}, cookie } = {}) {
  const res = await fetch(`${base}${caminho}`, { method: metodo, headers: { ...headers, ...(cookie ? { Cookie: cookie } : {}) }, body: corpo });
  const txt = await res.text();
  let json = null;
  try { json = JSON.parse(txt); } catch { /* não é JSON */ }
  return { status: res.status, corpo: json, texto: txt, headers: res.headers };
}

function sessao() {
  let cookie = null;
  const f = async (metodo, caminho, corpo) => {
    const res = await fetch(`${base}${caminho}`, {
      method: metodo,
      headers: { ...(corpo !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
      body: corpo !== undefined ? JSON.stringify(corpo) : undefined,
    });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    return { status: res.status, corpo: await res.json().catch(() => null), headers: res.headers };
  };
  f.cookie = () => cookie;
  return f;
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
    RITO_CHAVE_SEGREDOS: 'chave-de-teste-do-ataque-0123456789',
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
  await new Promise((ok) => setTimeout(ok, 300));
  await new Promise((ok) => servidor?.close(ok));
  await fecharBanco?.();
  await socket?.stop();
  await pglite?.close();
});

const A = sessao();
const A2 = sessao(); // a mesma dona em outro navegador
const ADV = sessao();
const ctx = {};
// PNG de 1×1 (a assinatura confere)
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

test('minha conta: troca nome, OAB, telefone e foto; e-mail pede a senha e derruba as outras sessões', async () => {
  assert.equal((await A('POST', '/api/auth/cadastro', { escritorio: 'Gama', nome: 'Gabi', email: 'gabi@perfil.test', senha: 'SenhaForte123' })).status, 201);
  assert.equal((await A2('POST', '/api/auth/entrar', { email: 'gabi@perfil.test', senha: 'SenhaForte123' })).status, 200);
  let r = await A('PATCH', '/api/eu', { nome: 'Gabriela Souza', oab: '111222/SP', telefone: '(11) 98888-7777', foto: PNG });
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.equal(r.corpo.usuario.nome, 'Gabriela Souza');
  assert.equal(r.corpo.usuario.oab, '111222/SP');
  assert.equal(r.corpo.usuario.telefone, '(11) 98888-7777');
  assert.equal(r.corpo.usuario.foto, PNG);
  assert.equal((await A('GET', '/api/eu')).corpo.usuario.foto, PNG);
  assert.equal((await A('PATCH', '/api/eu', { telefone: '<script>' })).status, 400);
  assert.equal((await A('PATCH', '/api/eu', {})).status, 400);
  // tirar a foto
  assert.equal((await A('PATCH', '/api/eu', { foto: null })).corpo.usuario.foto, null);
  // e-mail sem senha / com senha errada: não
  assert.equal((await A('PATCH', '/api/eu', { email: 'nova@perfil.test' })).status, 400);
  assert.equal((await A('PATCH', '/api/eu', { email: 'nova@perfil.test', senha_atual: 'errada123' })).status, 400);
  // com a senha: troca, e o outro navegador sai
  r = await A('PATCH', '/api/eu', { email: 'Nova@Perfil.test', senha_atual: 'SenhaForte123' });
  assert.equal(r.status, 200);
  assert.equal(r.corpo.usuario.email, 'nova@perfil.test');
  assert.equal((await A('GET', '/api/eu')).status, 200);
  assert.equal((await A2('GET', '/api/eu')).status, 401);
  assert.equal((await A2('POST', '/api/auth/entrar', { email: 'nova@perfil.test', senha: 'SenhaForte123' })).status, 200);
  // mesmo e-mail de outra pessoa: não
  const adv = await A('POST', '/api/equipe', { nome: 'Davi', email: 'davi@perfil.test', papel: 'advogado' });
  assert.equal(adv.status, 201);
  assert.equal((await ADV('POST', '/api/auth/entrar', { email: 'davi@perfil.test', senha: adv.corpo.senha_provisoria })).status, 200);
  assert.equal((await ADV('PATCH', '/api/eu', { email: 'nova@perfil.test', senha_atual: adv.corpo.senha_provisoria })).status, 409);
  // nome do escritório: só a responsável
  assert.equal((await ADV('PATCH', '/api/eu', { escritorio: 'Outro' })).status, 403);
  r = await A('PATCH', '/api/eu', { escritorio: 'Gama Advocacia' });
  assert.equal(r.status, 200);
  assert.equal(r.corpo.conta.nome, 'Gama Advocacia');
  assert.equal((await ADV('GET', '/api/eu')).corpo.conta.nome, 'Gama Advocacia');
});

test('notificações: são os itens do Radar; marcar uma e marcar todas', async () => {
  const c = await A('POST', '/api/clientes', { nome: 'Cliente Nota', telefone: '(11) 90000-1111' });
  assert.equal(c.status, 201);
  const p = await A('POST', '/api/processos', { numero_cnj: cnj('0004321'), cliente_ids: [c.corpo.cliente.id], polo: 'ativo' });
  assert.equal(p.status, 201, JSON.stringify(p.corpo));
  const ontem = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const hoje = new Date().toISOString().slice(0, 10);
  for (const [descricao, vencimento] of [['Contestação', ontem], ['Réplica', hoje]]) {
    const r = await A('POST', '/api/prazos', { processo_id: p.corpo.processo.id, descricao, vencimento });
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
  }
  let n = await A('GET', '/api/notificacoes');
  assert.equal(n.status, 200);
  const prazos = n.corpo.itens.filter((i) => i.tipo === 'prazo');
  assert.equal(prazos.length, 2);
  assert.ok(prazos.every((i) => i.lida === false && i.chave.startsWith('prazo:') && i.processo?.id === p.corpo.processo.id));
  const antes = n.corpo.nao_lidas;
  assert.equal((await A('POST', '/api/notificacoes/lidas', { chaves: [prazos[0].chave] })).status, 200);
  n = await A('GET', '/api/notificacoes');
  assert.equal(n.corpo.nao_lidas, antes - 1);
  assert.equal(n.corpo.itens.find((i) => i.chave === prazos[0].chave).lida, true);
  // a "lida" é de cada pessoa: para o advogado continua nova
  assert.ok((await ADV('GET', '/api/notificacoes')).corpo.itens.some((i) => i.chave === prazos[0].chave && !i.lida));
  // todas
  assert.equal((await A('POST', '/api/notificacoes/lidas', {})).status, 200);
  assert.equal((await A('GET', '/api/notificacoes')).corpo.nao_lidas, 0);
  // entrada torta
  assert.equal((await A('POST', '/api/notificacoes/lidas', { chaves: 'tudo' })).status, 400);
  assert.equal((await A('POST', '/api/notificacoes/lidas', { chaves: [123] })).status, 400);
  assert.equal((await A('POST', '/api/notificacoes/lidas', { chaves: Array(201).fill('x') })).status, 400);
});

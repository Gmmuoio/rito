// Bateria de ataque: o servidor visto por quem quer invadir. Cada teste faz o que um atacante faria e confere que
// nada vaza, nada quebra (nenhum 500) e nada muda onde não devia.
//   isolamento entre escritórios (IDOR) · sem login · sessão forjada · CSRF e CORS · injeção de SQL · escalada de
//   privilégio e campos a mais · corpo gigante, JSON torto e __proto__ · caminho com ../ e bytes nulos · foto
//   disfarçada · XSS guardado · cabeçalhos e cookie · enumeração de e-mail · cadastro fechado · força bruta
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
  await new Promise((ok) => setTimeout(ok, 500)); // gravações que terminam depois da resposta (auditoria do login)
  await new Promise((ok) => servidor?.close(ok));
  await fecharBanco?.();
  await socket?.stop();
  await pglite?.close();
});

const A = sessao();   // dona do escritório Alfa (a vítima)
const B = sessao();   // dono do escritório Beta (o atacante, com conta própria)
const EST = sessao(); // estagiária do Alfa (tenta subir de nível)
const ctx = {};

test('preparo: dois escritórios, cliente, processo e uma estagiária', async () => {
  assert.equal((await A('POST', '/api/auth/cadastro', { escritorio: 'Alfa', nome: 'Ana', email: 'ana@ataque.test', senha: 'SenhaForte123' })).status, 201);
  assert.equal((await B('POST', '/api/auth/cadastro', { escritorio: 'Beta', nome: 'Bruno', email: 'bruno@ataque.test', senha: 'SenhaForte123' })).status, 201);
  const c = await A('POST', '/api/clientes', { nome: 'Cliente Secreto', cpf_cnpj: '529.982.247-25', telefone: '(11) 90000-0000' });
  assert.equal(c.status, 201, JSON.stringify(c.corpo));
  ctx.cliente = c.corpo.cliente.id;
  const p = await A('POST', '/api/processos', { numero_cnj: cnj('0001234-55'.slice(0, 7)), cliente_ids: [ctx.cliente], polo: 'ativo' });
  assert.equal(p.status, 201, JSON.stringify(p.corpo));
  ctx.processo = p.corpo.processo.id;
  const e = await A('POST', '/api/equipe', { nome: 'Eva', email: 'eva@ataque.test', papel: 'estagiario' });
  assert.equal(e.status, 201);
  ctx.eva = e.corpo.usuario.id;
  assert.equal((await EST('POST', '/api/auth/entrar', { email: 'eva@ataque.test', senha: e.corpo.senha_provisoria })).status, 200);
});

test('IDOR: outro escritório não lê, não muda e não apaga nada do Alfa (nem sabe se existe)', async () => {
  for (const [m, c, corpo] of [
    ['GET', `/api/clientes/${ctx.cliente}`],
    ['PATCH', `/api/clientes/${ctx.cliente}`, { nome: 'Hackeado' }],
    ['DELETE', `/api/clientes/${ctx.cliente}`, {}],
    ['GET', `/api/processos/${ctx.processo}`],
    ['PATCH', `/api/processos/${ctx.processo}`, { observacoes: 'x' }],
    ['GET', `/api/processos/${ctx.processo}/cronograma`],
    ['GET', `/api/chat/salas/${encodeURIComponent(`dm:1:${ctx.eva}`)}/mensagens`],
  ]) {
    const r = await B(m, c, corpo);
    assert.ok([403, 404].includes(r.status), `${m} ${c} devolveu ${r.status}`);
    assert.ok(!JSON.stringify(r.corpo || {}).includes('Cliente Secreto'), `${m} ${c} vazou o nome`);
  }
  const lista = await B('GET', '/api/clientes');
  assert.ok(!JSON.stringify(lista.corpo).includes('Cliente Secreto'));
  const busca = await B('GET', '/api/busca?q=Secreto');
  assert.ok(!JSON.stringify(busca.corpo || {}).includes('Cliente Secreto'));
  // o cliente continua intacto para a dona
  assert.equal((await A('GET', `/api/clientes/${ctx.cliente}`)).corpo.cliente.nome, 'Cliente Secreto');
});

test('sem login: rota privada responde 401 e não traz dado nenhum', async () => {
  for (const c of ['/api/eu', '/api/clientes', '/api/processos', '/api/radar', '/api/notificacoes', '/api/chat/salas', '/api/cargos', '/api/equipe', `/api/clientes/${ctx.cliente}`]) {
    const r = await cru('GET', c);
    assert.equal(r.status, 401, `${c} devolveu ${r.status}`);
    assert.ok(!r.texto.includes('Cliente Secreto'));
  }
});

test('sessão forjada, cookie adulterado e token inventado não entram', async () => {
  const verdadeiro = A.cookie();
  for (const cookie of [
    'rito_sessao=' + 'a'.repeat(43),
    'rito_sessao=' + verdadeiro.split('=')[1].slice(0, -2) + 'xx',
    "rito_sessao=' OR '1'='1",
    'rito_sessao=%00%00',
    'rito_sessao=' + 'x'.repeat(5000),
  ]) {
    const r = await cru('GET', '/api/eu', { cookie });
    assert.equal(r.status, 401, `cookie ${cookie.slice(0, 30)} devolveu ${r.status}`);
  }
  for (const auth of ['Bearer ritopat_inventado123', 'Bearer ' + 'a'.repeat(300), 'Basic YWRtaW46YWRtaW4=']) {
    const r = await cru('GET', '/api/clientes', { headers: { Authorization: auth } });
    assert.ok([401, 403].includes(r.status), `${auth.slice(0, 20)} devolveu ${r.status}`);
  }
});

test('CSRF: formulário de outro site não escreve; CORS não libera origem estranha', async () => {
  const cookie = A.cookie();
  const form = await cru('POST', '/api/clientes', { cookie, corpo: 'nome=Intruso', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: 'https://site-malicioso.test' } });
  assert.equal(form.status, 415);
  const textoPuro = await cru('POST', '/api/clientes', { cookie, corpo: '{"nome":"Intruso"}', headers: { 'Content-Type': 'text/plain' } });
  assert.equal(textoPuro.status, 415);
  const pre = await cru('OPTIONS', '/api/clientes', { headers: { Origin: 'https://site-malicioso.test', 'Access-Control-Request-Method': 'POST' } });
  assert.equal(pre.headers.get('access-control-allow-origin'), null);
  const leitura = await cru('GET', '/api/clientes', { cookie, headers: { Origin: 'https://site-malicioso.test' } });
  assert.equal(leitura.headers.get('access-control-allow-origin'), null, 'outra origem não lê a resposta');
  const nomes = (await A('GET', '/api/clientes')).corpo.clientes.map((c) => c.nome);
  assert.ok(!nomes.includes('Intruso'));
});

test('injeção de SQL em busca, filtro, id e corpo não muda nada nem derruba o servidor', async () => {
  const cargas = ["' OR '1'='1", "'; DROP TABLE clientes; --", '1 UNION SELECT senha_hash FROM usuarios', "\\'; SELECT pg_sleep(5); --", '%27%20OR%201%3D1'];
  for (const x of cargas) {
    const q = encodeURIComponent(x);
    for (const c of [`/api/clientes?busca=${q}`, `/api/processos?busca=${q}`, `/api/busca?q=${q}`, `/api/radar?de=${q}`, `/api/clientes?responsavel=${q}`]) {
      const r = await B('GET', c);
      assert.ok(r.status < 500, `${c} devolveu ${r.status}`);
      assert.ok(!JSON.stringify(r.corpo || {}).includes('Cliente Secreto'), `${c} vazou`);
      assert.ok(!JSON.stringify(r.corpo || {}).includes('scrypt$'), `${c} vazou hash de senha`);
    }
    const r = await B('POST', '/api/clientes', { nome: x, cpf_cnpj: null });
    assert.ok(r.status < 500, `POST nome=${x} devolveu ${r.status}`);
  }
  for (const id of ['1%20OR%201=1', '1;DROP', '-1', '99999999999999999999', '0x10', '1e3']) {
    const r = await B('GET', `/api/clientes/${id}`);
    assert.ok([400, 404].includes(r.status), `id ${id} devolveu ${r.status}`);
  }
  // as tabelas continuam lá
  assert.equal((await A('GET', `/api/clientes/${ctx.cliente}`)).status, 200);
});

test('escalada de privilégio: estagiária não vira dona, não cria cargo, não mexe na equipe', async () => {
  // campo a mais no próprio perfil é ignorado (papel, conta, cargo não mudam por aqui)
  const r = await EST('PATCH', '/api/eu', { nome: 'Eva', papel: 'dono', conta_id: 999, cargo_id: 1, permissoes_extras: ['faturar'] });
  assert.equal(r.status, 200);
  const eu = await EST('GET', '/api/eu');
  assert.equal(eu.corpo.usuario.papel, 'estagiario');
  assert.equal(eu.corpo.permissoes.admin, false);
  assert.equal((await EST('PATCH', '/api/eu', { escritorio: 'Tomado' })).status, 403);
  assert.equal((await EST('POST', '/api/cargos', { nome: 'Rei', papel_base: 'advogado' })).status, 403);
  assert.equal((await EST('PATCH', `/api/equipe/${ctx.eva}`, { papel: 'dono' })).status, 403);
  assert.equal((await EST('POST', '/api/equipe', { nome: 'Amigo', email: 'amigo@ataque.test', papel: 'advogado' })).status, 403);
  assert.equal((await EST('POST', '/api/whatsapp/numeros', { nome: 'X', provedor: 'simulador' })).status, 403);
  // cliente criado com conta_id de outro escritório fica no escritório de quem criou
  const c = await B('POST', '/api/clientes', { nome: 'Plantado', conta_id: 1 });
  assert.equal(c.status, 201);
  assert.ok(!(await A('GET', '/api/clientes')).corpo.clientes.some((x) => x.nome === 'Plantado'));
});

test('corpo gigante, JSON torto e __proto__ não derrubam nem contaminam o servidor', async () => {
  const cookie = A.cookie();
  const grande = await cru('POST', '/api/clientes', { cookie, headers: { 'Content-Type': 'application/json' }, corpo: JSON.stringify({ nome: 'x'.repeat(3 * 1024 * 1024) }) });
  assert.equal(grande.status, 413);
  for (const torto of ['{', '{"nome":', 'null', '[]', '"texto"', '{"nome":"a"}}', '\u0000']) {
    const r = await cru('POST', '/api/clientes', { cookie, headers: { 'Content-Type': 'application/json' }, corpo: torto });
    assert.ok(r.status >= 400 && r.status < 500, `corpo ${JSON.stringify(torto)} devolveu ${r.status}`);
  }
  const poluir = await cru('POST', '/api/clientes', { cookie, headers: { 'Content-Type': 'application/json' }, corpo: '{"nome":"Proto","__proto__":{"admin":true,"papel":"dono"},"constructor":{"prototype":{"x":1}}}' });
  assert.ok(poluir.status < 500);
  assert.equal({}.admin, undefined, 'Object.prototype não foi contaminado');
  assert.equal({}.x, undefined);
  assert.equal((await A('GET', '/api/saude')).status, 200);
});

test('caminho com ../, %2F, bytes nulos e método estranho: nunca 500, nunca arquivo do servidor', async () => {
  const cookie = A.cookie();
  for (const c of ['/api/../../etc/passwd', '/api/documentos/..%2F..%2F.env', '/api/chat/salas/..%2F..%2Fx/mensagens', '/api/clientes/1%00', '/api/%2e%2e/%2e%2e/.env', '//api//clientes', '/api/clientes/%ff']) {
    const r = await cru('GET', c, { cookie });
    assert.ok(r.status < 500, `${c} devolveu ${r.status}`);
    assert.ok(!/root:|DATABASE_URL|BEGIN (RSA|PRIVATE)/.test(r.texto), `${c} devolveu conteúdo de arquivo`);
  }
  for (const m of ['TRACE', 'PROPFIND', 'CONNECT_X']) {
    const r = await cru(m, '/api/clientes', { cookie }).catch(() => ({ status: 400 }));
    assert.ok(r.status < 500, `${m} devolveu ${r.status}`);
  }
});

test('foto de perfil disfarçada (SVG com script, HTML com extensão de imagem) é recusada', async () => {
  const b64 = (s) => Buffer.from(s).toString('base64');
  for (const foto of [
    `data:image/svg+xml;base64,${b64('<svg onload="alert(1)"/>')}`,
    `data:image/png;base64,${b64('<html><script>alert(1)</script></html>')}`,
    'data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==',
    'javascript:alert(1)',
    `data:image/png;base64,${'A'.repeat(500000)}`,
  ]) {
    const r = await A('PATCH', '/api/eu', { foto });
    assert.ok([400, 413].includes(r.status), `foto ${foto.slice(0, 30)} devolveu ${r.status}`);
  }
});

test('XSS guardado volta como texto JSON (nunca como página), com cabeçalhos de segurança', async () => {
  const carga = '<img src=x onerror=alert(1)><script>alert(2)</script>';
  const c = await A('POST', '/api/clientes', { nome: carga });
  assert.equal(c.status, 201);
  const r = await cru('GET', `/api/clientes/${c.corpo.cliente.id}`, { cookie: A.cookie() });
  assert.match(r.headers.get('content-type'), /^application\/json/);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(r.headers.get('x-frame-options'), 'DENY');
  // erro também sai como JSON, sem refletir HTML
  const erro = await cru('GET', `/api/nao-existe/${encodeURIComponent('<script>alert(1)</script>')}`, { cookie: A.cookie() });
  assert.match(erro.headers.get('content-type'), /^application\/json/);
  assert.ok(!erro.texto.includes('<script>'));
});

test('cookie de sessão é HttpOnly e SameSite; erro de login não diz se o e-mail existe', async () => {
  const r = await cru('POST', '/api/auth/entrar', { headers: { 'Content-Type': 'application/json' }, corpo: JSON.stringify({ email: 'bruno@ataque.test', senha: 'SenhaForte123' }) });
  assert.equal(r.status, 200);
  const sc = r.headers.get('set-cookie');
  assert.match(sc, /HttpOnly/);
  assert.match(sc, /SameSite=(Lax|Strict)/);
  assert.ok(!r.texto.includes('senha_hash') && !r.texto.includes('scrypt$'));
  const existe = await cru('POST', '/api/auth/entrar', { headers: { 'Content-Type': 'application/json' }, corpo: JSON.stringify({ email: 'bruno@ataque.test', senha: 'errada0000' }) });
  const naoExiste = await cru('POST', '/api/auth/entrar', { headers: { 'Content-Type': 'application/json' }, corpo: JSON.stringify({ email: 'ninguem@ataque.test', senha: 'errada0000' }) });
  assert.equal(existe.status, naoExiste.status);
  assert.equal(existe.corpo.erro, naoExiste.corpo.erro);
});

test('cadastro fechado depois da primeira conta: ninguém cria escritório por fora', async () => {
  const antes = process.env.CADASTRO_ABERTO;
  delete process.env.CADASTRO_ABERTO;
  try {
    const r = await cru('POST', '/api/auth/cadastro', { headers: { 'Content-Type': 'application/json' }, corpo: JSON.stringify({ escritorio: 'Pirata', nome: 'P', email: 'p@ataque.test', senha: 'SenhaForte123' }) });
    assert.equal(r.status, 403);
    assert.deepEqual((await cru('GET', '/api/auth/estado')).corpo, { primeira_conta: false, cadastro: false });
  } finally {
    process.env.CADASTRO_ABERTO = antes;
  }
});

test('força bruta no login: depois de algumas tentativas, 429 (mesmo com a senha certa)', async () => {
  let ultimo;
  for (let i = 0; i < 12; i++) {
    ultimo = await cru('POST', '/api/auth/entrar', { headers: { 'Content-Type': 'application/json' }, corpo: JSON.stringify({ email: 'ana@ataque.test', senha: `chute${i}0000` }) });
  }
  assert.equal(ultimo.status, 429);
  const certa = await cru('POST', '/api/auth/entrar', { headers: { 'Content-Type': 'application/json' }, corpo: JSON.stringify({ email: 'ana@ataque.test', senha: 'SenhaForte123' }) });
  assert.equal(certa.status, 429, 'bloqueado continua bloqueado até passar a janela');
});

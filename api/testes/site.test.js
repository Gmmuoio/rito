// Site do escritório (a landing): o responsável preenche textos e fotos; a landing lê pela rota pública.
//   - só o responsável muda; o advogado lê; outro escritório não vê nem muda
//   - campos fora da lista somem; WhatsApp, e-mail e tamanhos são conferidos
//   - foto: só JPEG/PNG/WebP de verdade, até 3 MB; SVG ou HTML disfarçado não passa
//   - rota pública: textos + endereço das fotos, qualquer origem lê, nada além disso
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
const ADV = sessao();
const B = sessao();
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

test('site: responsável preenche textos e fotos; a landing lê pela rota pública', async () => {
  const a = await A('POST', '/api/auth/cadastro', { escritorio: 'Delta', nome: 'Dora', email: 'dora@site.test', senha: 'SenhaForte123' });
  assert.equal(a.status, 201);
  const conta = a.corpo.conta.id;
  assert.equal((await B('POST', '/api/auth/cadastro', { escritorio: 'Épsilon', nome: 'Eli', email: 'eli@site.test', senha: 'SenhaForte123' })).status, 201);
  const adv = await A('POST', '/api/equipe', { nome: 'Davi', email: 'davi@site.test', papel: 'advogado' });
  assert.equal((await ADV('POST', '/api/auth/entrar', { email: 'davi@site.test', senha: adv.corpo.senha_provisoria })).status, 200);

  let r = await A('GET', '/api/site');
  assert.equal(r.status, 200);
  assert.deepEqual(r.corpo.dados, {});
  assert.equal(r.corpo.slots.length, 8);

  const dados = {
    escritorio: 'Delta Advocacia', oab: 'OAB/SP 123.456', cidade: 'Campinas - SP', whatsapp: '+55 (19) 99999-0000',
    telefoneExibicao: '(19) 3333-4444', email: 'contato@delta.test', topoTitulo: 'Advocacia\nfeita com\n*clareza*',
    duvidas: [{ pergunta: 'Atende online?', resposta: 'Sim, por vídeo.' }], inventado: 'some', conta_id: 999,
  };
  r = await A('PUT', '/api/site', { dados });
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.equal(r.corpo.dados.whatsapp, '5519999990000');
  assert.equal(r.corpo.dados.telefoneLink, '+551933334444');
  assert.equal(r.corpo.dados.inventado, undefined);
  assert.equal(r.corpo.dados.conta_id, undefined);
  // conferências
  assert.equal((await A('PUT', '/api/site', { dados: { whatsapp: 'abc' } })).status, 400);
  assert.equal((await A('PUT', '/api/site', { dados: { email: 'x<script>@a.b' } })).status, 400);
  assert.equal((await A('PUT', '/api/site', { dados: { topoFrase: 'x'.repeat(301) } })).status, 400);
  assert.equal((await A('PUT', '/api/site', { dados: { duvidas: [{ pergunta: 'só pergunta' }] } })).status, 400);
  assert.equal((await A('PUT', '/api/site', { dados: 'texto' })).status, 400);

  // foto
  r = await A('PUT', '/api/site/fotos/foto-5', { imagem: PNG });
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.ok(r.corpo.fotos['foto-5'].tamanho > 0);
  assert.equal((await A('PUT', '/api/site/fotos/foto-9', { imagem: PNG })).status, 404);
  assert.equal((await A('PUT', '/api/site/fotos/foto-5', { imagem: `data:image/png;base64,${Buffer.from('<svg onload=alert(1)>').toString('base64')}` })).status, 400);
  assert.equal((await A('PUT', '/api/site/fotos/foto-5', { imagem: 'data:image/svg+xml;base64,PHN2Zy8+' })).status, 400);

  // advogado lê, não muda; outro escritório não vê o deste
  assert.equal((await ADV('GET', '/api/site')).status, 200);
  assert.equal((await ADV('PUT', '/api/site', { dados: { escritorio: 'X' } })).status, 403);
  assert.equal((await ADV('PUT', '/api/site/fotos/foto-1', { imagem: PNG })).status, 403);
  assert.deepEqual((await B('GET', '/api/site')).corpo.dados, {});

  // pública
  const pub = await fetch(`${base}/api/publico/site/${conta}`, { headers: { Origin: 'https://site-do-escritorio.test' } });
  assert.equal(pub.status, 200);
  assert.equal(pub.headers.get('access-control-allow-origin'), '*');
  const corpo = await pub.json();
  assert.equal(corpo.dados.escritorio, 'Delta Advocacia');
  assert.match(corpo.fotos['foto-5'], new RegExp(`^/api/publico/site/${conta}/foto/foto-5\\?v=\\d+$`));
  assert.ok(!JSON.stringify(corpo).includes('dora@site.test'), 'não traz e-mail de login');
  const img = await fetch(`${base}${corpo.fotos['foto-5']}`);
  assert.equal(img.status, 200);
  assert.equal(img.headers.get('content-type'), 'image/png');
  assert.equal(img.headers.get('x-content-type-options'), 'nosniff');
  assert.equal((await fetch(`${base}/api/publico/site/${conta}/foto/foto-1`)).status, 404);
  assert.equal((await fetch(`${base}/api/publico/site/99999`)).status, 404);
  assert.equal((await fetch(`${base}/api/publico/site/${conta}`, { method: 'POST' })).status, 405);

  // tirar a foto
  assert.deepEqual((await A('DELETE', '/api/site/fotos/foto-5', {})).corpo.fotos, {});
});

test('landing/pagina.js preserva ?conta=ID entre páginas e ignora ?conta= inválido', async () => {
  const fs = await import('node:fs/promises');
  const vm = await import('node:vm');
  const codigo = await fs.readFile(path.join(AQUI, '..', '..', 'landing', 'pagina.js'), 'utf8');

  function rodar(search) {
    const links = [
      { href: 'privacidade.html', getAttribute: function () { return this.href; }, setAttribute: function (_k, v) { this.href = v; } },
      { href: 'index.html#contato', getAttribute: function () { return this.href; }, setAttribute: function (_k, v) { this.href = v; } },
      { href: 'https://x.com/exemplo', getAttribute: function () { return this.href; }, setAttribute: function (_k, v) { this.href = v; } },
    ];
    const windowObj = {
      RITO_LANDING: { contaId: null, apiUrl: 'http://127.0.0.1:3000' },
      location: { search, origin: 'http://127.0.0.1:5173' },
      URLSearchParams,
      matchMedia: () => ({ matches: true }),
      IntersectionObserver: class { observe() {} unobserve() {} },
      fetch: async () => ({ ok: false }),
      addEventListener: () => {},
      requestAnimationFrame: () => {},
      document: {
        documentElement: { style: { setProperty: () => {} } },
        querySelector: () => null,
        querySelectorAll: (sel) => (sel === 'a[href]' ? links : []),
        getElementById: () => null,
      },
    };
    windowObj.window = windowObj;
    vm.runInNewContext(codigo, { ...windowObj, scrollY: 0, innerHeight: 800, innerWidth: 1200, getComputedStyle: () => ({ paddingLeft: '0' }) });
    return { cfg: windowObj.RITO_LANDING, links: links.map((l) => l.href) };
  }

  const valido = rodar('?conta=42');
  assert.equal(valido.cfg.contaId, 42);
  assert.deepEqual(valido.links, ['privacidade.html?conta=42', 'index.html?conta=42#contato', 'https://x.com/exemplo']);

  const invalido = rodar('?conta=abc');
  assert.equal(invalido.cfg.contaId, null);
  assert.deepEqual(invalido.links, ['privacidade.html', 'index.html#contato', 'https://x.com/exemplo']);
});

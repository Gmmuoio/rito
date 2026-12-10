// Testes do cache em memória isolado por escritório/usuário/papel (RLS-safe),
// ETag/304 (HIT e MISS), geração contra corrida, normalização de query e CACHE=0.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import {
  chaveCache,
  geracaoConta,
  gravarCache,
  invalidarConta,
  lerCache,
  limparCache,
  tamanhoCache,
} from '../src/cache.js';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
let pglite, socket, servidor, base, fecharBanco;

async function req(metodo, caminho, { corpo, cookie, headers = {} } = {}) {
  const res = await fetch(`${base}${caminho}`, {
    method: metodo,
    headers: {
      ...(corpo !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
      ...headers,
    },
    body: corpo !== undefined ? JSON.stringify(corpo) : undefined,
  });
  const setCookie = res.headers.get('set-cookie');
  const novoCookie = setCookie ? setCookie.split(';')[0] : cookie;
  const dados = res.status === 304 ? null : await res.json().catch(() => null);
  return { status: res.status, dados, cookie: novoCookie, headers: res.headers };
}

test('unidade: isola conta/usuário/papel/selecionados, normaliza query e protege contra corrida de geração', () => {
  limparCache();
  const k1 = chaveCache({ conta_id: 1, id: 10, papel: 'dono' }, true, '/api/ajustes');
  const k2 = chaveCache({ conta_id: 2, id: 10, papel: 'dono' }, true, '/api/ajustes');
  const k3 = chaveCache({ conta_id: 1, id: 11, papel: 'advogado' }, false, '/api/ajustes'); // acesso_processos='selecionados'
  const k4 = chaveCache({ conta_id: 1, id: 11, papel: 'advogado' }, true, '/api/ajustes');
  assert.notEqual(k1, k2);
  assert.notEqual(k1, k3);
  assert.notEqual(k3, k4);

  // Query arbitrária não multiplica entradas no cache
  const kQuery1 = chaveCache({ conta_id: 1, id: 10, papel: 'dono' }, true, '/api/ajustes', new URLSearchParams('x=1&y=2'));
  const kQuery2 = chaveCache({ conta_id: 1, id: 10, papel: 'dono' }, true, '/api/ajustes', new URLSearchParams('x=999'));
  assert.equal(kQuery1, k1);
  assert.equal(kQuery2, k1);

  const gAntes = geracaoConta(1);
  gravarCache(k1, { contaId: 1, status: 200, corpo: { ok: 1 }, ttlMs: 1000, geracaoEsperada: gAntes }, 10_000);
  gravarCache(k2, { contaId: 2, status: 200, corpo: { ok: 2 }, ttlMs: 1000 }, 10_000);
  assert.equal(JSON.parse(lerCache(k1, 10_500).json).ok, 1);
  assert.equal(lerCache(k1, 11_001), null);

  // Escrita durante um GET em andamento muda a geração e impede gravar dado velho
  invalidarConta(1);
  const resCorrida = gravarCache(k1, { contaId: 1, status: 200, corpo: { velho: true }, ttlMs: 1000, geracaoEsperada: gAntes }, 10_500);
  assert.equal(resCorrida.gravado, false);
  assert.equal(lerCache(k1, 10_500), null);
  // Conta 2 permanece intacta
  assert.equal(JSON.parse(lerCache(k2, 10_500).json).ok, 2);

  // CACHE=0 desliga leitura e gravação
  const prev = process.env.CACHE;
  process.env.CACHE = '0';
  try {
    assert.equal(lerCache(k2, 10_500), null);
    assert.equal(gravarCache(k1, { contaId: 1, status: 200, corpo: { ok: 3 }, ttlMs: 1000 }, 10_500), null);
  } finally {
    if (prev === undefined) delete process.env.CACHE; else process.env.CACHE = prev;
  }
  limparCache();
});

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

test('HTTP: /api/ajustes faz MISS → HIT → 304 (no HIT e no MISS), invalida em escrita/erro e respeita CACHE=0', async () => {
  limparCache();
  const a = await req('POST', '/api/auth/cadastro', {
    corpo: { escritorio: 'Alfa Cache', nome: 'Dona Alfa', email: 'alfa@cache.test', senha: 'SenhaForte123' },
  });
  const b = await req('POST', '/api/auth/cadastro', {
    corpo: { escritorio: 'Beta Cache', nome: 'Dono Beta', email: 'beta@cache.test', senha: 'SenhaForte123' },
  });

  // 1ª leitura: MISS + ETag + Cache-Control: private, no-cache (permite revalidação 304)
  const r1 = await req('GET', '/api/ajustes', { cookie: a.cookie });
  assert.equal(r1.status, 200);
  assert.equal(r1.headers.get('x-cache'), 'MISS');
  assert.equal(r1.headers.get('cache-control'), 'private, no-cache');
  const etag = r1.headers.get('etag');
  assert.ok(etag);

  // 2ª leitura com query arbitrária ainda dá HIT e não cria entrada extra
  const tamAntes = tamanhoCache();
  const r2 = await req('GET', '/api/ajustes?qualquer=123', { cookie: a.cookie });
  assert.equal(r2.status, 200);
  assert.equal(r2.headers.get('x-cache'), 'HIT');
  assert.equal(tamanhoCache(), tamAntes);

  // 3ª leitura com If-None-Match no HIT → 304
  const r3 = await req('GET', '/api/ajustes', { cookie: a.cookie, headers: { 'If-None-Match': etag } });
  assert.equal(r3.status, 304);

  // Escrita que falha (400) ainda invalida o cache da conta por segurança
  const rErro = await req('PUT', '/api/ajustes', { cookie: a.cookie, corpo: { feriados: 'invalido' } });
  assert.equal(rErro.status, 400);

  // Mesmo após invalidação (MISS), se o conteúdo não mudou o If-None-Match devolve 304
  const rMiss304 = await req('GET', '/api/ajustes', { cookie: a.cookie, headers: { 'If-None-Match': etag } });
  assert.equal(rMiss304.status, 304);
  assert.equal(rMiss304.headers.get('x-cache'), 'MISS');

  // Alterar ajustes em Alfa invalida o cache e devolve dado novo (sem afetar Beta)
  await req('GET', '/api/ajustes', { cookie: b.cookie }); // aquece Beta
  const upd = await req('PUT', '/api/ajustes', { cookie: a.cookie, corpo: { feriados: ['2026-07-09'] } });
  assert.equal(upd.status, 200);

  const r4 = await req('GET', '/api/ajustes', { cookie: a.cookie, headers: { 'If-None-Match': etag } });
  assert.equal(r4.status, 200);
  assert.equal(r4.headers.get('x-cache'), 'MISS');
  assert.deepEqual(r4.dados.feriados, ['2026-07-09']);

  // Beta continua em HIT (isolado de Alfa)
  const rBeta = await req('GET', '/api/ajustes', { cookie: b.cookie });
  assert.equal(rBeta.headers.get('x-cache'), 'HIT');
  assert.deepEqual(rBeta.dados.feriados, []);

  // CACHE=0 desliga o cache completamente
  process.env.CACHE = '0';
  try {
    const rSemCache = await req('GET', '/api/ajustes', { cookie: a.cookie });
    assert.equal(rSemCache.status, 200);
    assert.equal(rSemCache.headers.get('x-cache'), null);
  } finally {
    delete process.env.CACHE;
  }
});

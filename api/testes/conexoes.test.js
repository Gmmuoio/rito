// Testes do módulo de Conexões multi-provedor do WhatsApp (migração 033):
//   - restrição ao responsável pelo escritório (dono)
//   - cifragem de segredos com AES-256-GCM sem retorno em texto claro
//   - validação de URL e campos obrigatórios
//   - rotação de token do webhook e registro de auditoria sem vazar segredos
//   - isolamento entre escritórios (RLS)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
let pglite, socket, servidor, base, fecharBanco;

async function req(metodo, caminho, { corpo, cookie } = {}) {
  const res = await fetch(`${base}${caminho}`, {
    method: metodo,
    headers: {
      ...(corpo !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: corpo !== undefined ? JSON.stringify(corpo) : undefined,
  });
  const setCookie = res.headers.get('set-cookie');
  const novoCookie = setCookie ? setCookie.split(';')[0] : cookie;
  const dados = await res.json().catch(() => null);
  return { status: res.status, dados, cookie: novoCookie };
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
    RITO_CHAVE_SEGREDOS: 'chave-mestra-de-teste-com-mais-de-32-caracteres-seguros',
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
  if (servidor) await new Promise((ok) => servidor.close(ok));
  if (fecharBanco) await fecharBanco();
  if (socket) await socket.stop();
  if (pglite) await pglite.close();
});

test('Conexões multi-provedor: dono configura, segredo fica cifrado, webhook rotaciona e RLS isola escritórios', async () => {
  // Cria escritório A (dono) e advogado sem permissão admin
  const cadA = await req('POST', '/api/auth/cadastro', {
    corpo: { escritorio: 'Escritório A', nome: 'Ana Dona', email: 'ana@a.test', senha: 'SenhaForte123' },
  });
  assert.equal(cadA.status, 201);
  const cookieA = cadA.cookie;

  const advA = await req('POST', '/api/equipe', {
    cookie: cookieA,
    corpo: { nome: 'João Adv', email: 'joao@a.test', papel: 'advogado' },
  });
  assert.equal(advA.status, 201);
  const loginAdv = await req('POST', '/api/auth/entrar', {
    corpo: { email: 'joao@a.test', senha: advA.dados.senha_provisoria },
  });
  assert.equal(loginAdv.status, 200);

  // Advogado (não dono) não pode acessar conexões
  const negado = await req('GET', '/api/conexoes/whatsapp', { cookie: loginAdv.cookie });
  assert.equal(negado.status, 403);

  // Dono lista catálogo com 7 provedores e webhook inicial
  const ini = await req('GET', '/api/conexoes/whatsapp', { cookie: cookieA });
  assert.equal(ini.status, 200);
  assert.equal(ini.dados.provedor_ativo, 'simulador');
  assert.ok(ini.dados.provedores.meta);
  assert.ok(ini.dados.provedores.evolution);
  assert.ok(ini.dados.webhook.url.includes('/api/publico/webhook-whatsapp/'));

  // Validação de URL inválida em Evolution API
  const urlRuim = await req('PUT', '/api/conexoes/whatsapp/provedor', {
    cookie: cookieA,
    corpo: { provedor: 'evolution', campos: { url: 'nao-e-url', instancia: 'esc1', apiKey: 'segredo-muito-forte-1234' } },
  });
  assert.equal(urlRuim.status, 400);

  // Salva Meta Cloud API com segredo
  const tokenSecreto = 'EAAG_SEGREDO_MUITO_CONFIDENCIAL_9876';
  const salvo = await req('PUT', '/api/conexoes/whatsapp/provedor', {
    cookie: cookieA,
    corpo: {
      provedor: 'meta',
      // App Secret obrigatório desde a revisão da #64 (sem ele, o webhook da Meta aceitaria mensagem de qualquer um)
      campos: { phoneNumberId: '104298765432100', token: tokenSecreto, verifyToken: 'meu-verify', appSecret: 'segredo-do-app-meta' },
    },
  });
  assert.equal(salvo.status, 200);
  assert.equal(salvo.dados.provedor_ativo, 'meta');
  assert.equal(salvo.dados.provedores.meta.configured, true);

  // Segredo NUNCA volta em texto claro na resposta GET nem na auditoria
  const depois = await req('GET', '/api/conexoes/whatsapp', { cookie: cookieA });
  assert.equal(depois.status, 200);
  const textoResp = JSON.stringify(depois.dados);
  assert.equal(textoResp.includes(tokenSecreto), false);
  const campoToken = depois.dados.provedores.meta.fields.find((f) => f.key === 'token');
  assert.equal(campoToken.value, '');
  assert.equal(campoToken.hasSecret, true);
  assert.equal(campoToken.secretHint, '••••9876');

  // Rotacionar webhook gera token diferente
  const rot = await req('POST', '/api/conexoes/whatsapp/webhook/rotacionar', { cookie: cookieA, corpo: {} });
  assert.equal(rot.status, 200);
  assert.notEqual(rot.dados.webhook.url, ini.dados.webhook.url);

  // Auditoria registrou sem vazar segredo
  const aud = await req('GET', '/api/auditoria', { cookie: cookieA });
  assert.equal(aud.status, 200);
  const acoes = aud.dados.registros.map((r) => r.acao);
  assert.ok(acoes.includes('conexao.whatsapp_provedor'));
  assert.ok(acoes.includes('conexao.whatsapp_webhook_rotacionar'));
  assert.equal(JSON.stringify(aud.dados.registros).includes(tokenSecreto), false);

  // Isolamento RLS: Escritório B vê estado limpo e webhook próprio
  const cadB = await req('POST', '/api/auth/cadastro', {
    corpo: { escritorio: 'Escritório B', nome: 'Bruno Dono', email: 'bruno@b.test', senha: 'SenhaForte123' },
  });
  assert.equal(cadB.status, 201);
  const cxB = await req('GET', '/api/conexoes/whatsapp', { cookie: cadB.cookie });
  assert.equal(cxB.status, 200);
  assert.equal(cxB.dados.provedor_ativo, 'simulador');
  assert.equal(cxB.dados.provedores.meta.configured, false);
  assert.notEqual(cxB.dados.webhook.url, rot.dados.webhook.url);
});

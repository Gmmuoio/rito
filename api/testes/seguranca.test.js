// Testes de segurança HTTP (#29), rate limit e guardas/geradores do seed (#32).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  cabecalhosSeguranca,
  isentoDeLimiteGlobal,
  limiteEscritaConfig,
  verificarLimiteEscritaPublico,
  verificarLimiteEscritaUsuario,
  verificarSetupTokenCadastro,
} from '../src/seguranca-http.js';
import { gerarCnpjFicticio, gerarCnjFicticio, gerarCpfFicticio, validarAmbienteSeed } from '../scripts/seed.js';
import { lerNumeroCnj } from '../src/cnj.js';

test('cabeçalhos de segurança defensivos incluem X-Frame-Options, nosniff e HSTS em HTTPS', () => {
  const prev = process.env.COOKIE_SECURE;
  delete process.env.COOKIE_SECURE;
  const hHttp = cabecalhosSeguranca();
  assert.equal(hHttp['X-Frame-Options'], 'DENY');
  assert.equal(hHttp['X-Content-Type-Options'], 'nosniff');
  assert.equal(hHttp['Referrer-Policy'], 'no-referrer');
  assert.ok(hHttp['Permissions-Policy']);
  assert.equal(hHttp['Strict-Transport-Security'], undefined);

  process.env.COOKIE_SECURE = '1';
  const hHttps = cabecalhosSeguranca();
  assert.match(hHttps['Strict-Transport-Security'], /max-age=31536000/);
  if (prev === undefined) delete process.env.COOKIE_SECURE; else process.env.COOKIE_SECURE = prev;
});

test('RATE_LIMIT_ESCRITA vazio mantém padrão e só "0" explícito desliga', () => {
  assert.equal(limiteEscritaConfig({ NODE_ENV: 'production', RATE_LIMIT_ESCRITA: '' }), 120);
  assert.equal(limiteEscritaConfig({ NODE_ENV: 'production' }), 120);
  assert.equal(limiteEscritaConfig({ NODE_ENV: 'development', RATE_LIMIT_ESCRITA: '   ' }), 600);
  assert.equal(limiteEscritaConfig({ NODE_ENV: 'production', RATE_LIMIT_ESCRITA: '0' }), 0);
  assert.equal(limiteEscritaConfig({ NODE_ENV: 'production', RATE_LIMIT_ESCRITA: '45' }), 45);
});

test('limite de escrita separa público por IP, logado por usuário e isenta integração/webhook/coletor', () => {
  assert.equal(isentoDeLimiteGlobal('/api/integracao/whatsapp/entrada'), true);
  assert.equal(isentoDeLimiteGlobal('/api/publico/webhook-whatsapp/abc'), true);
  assert.equal(isentoDeLimiteGlobal('/api/coletor/agente/proxima'), true);
  assert.equal(isentoDeLimiteGlobal('/api/clientes'), false);

  const prev = process.env.RATE_LIMIT_ESCRITA;
  process.env.RATE_LIMIT_ESCRITA = '2';
  try {
    const reqPub = { method: 'POST', headers: {}, socket: { remoteAddress: '198.51.100.10' } };
    verificarLimiteEscritaPublico(reqPub, '/api/publico/contato');
    verificarLimiteEscritaPublico(reqPub, '/api/publico/contato');
    assert.throws(() => verificarLimiteEscritaPublico(reqPub, '/api/publico/contato'), (e) => e.status === 429);

    // Rotas isentas nunca sofrem 429 mesmo do mesmo IP
    verificarLimiteEscritaPublico(reqPub, '/api/integracao/whatsapp/entrada');
    verificarLimiteEscritaPublico(reqPub, '/api/publico/webhook-whatsapp/abc');

    // Usuários diferentes no mesmo IP têm baldes independentes
    const u1 = { conta_id: 1, id: 101 };
    const u2 = { conta_id: 1, id: 102 };
    verificarLimiteEscritaUsuario(reqPub, u1, '/api/clientes');
    verificarLimiteEscritaUsuario(reqPub, u1, '/api/clientes');
    assert.throws(() => verificarLimiteEscritaUsuario(reqPub, u1, '/api/clientes'), (e) => e.status === 429);
    assert.doesNotThrow(() => verificarLimiteEscritaUsuario(reqPub, u2, '/api/clientes'));
  } finally {
    if (prev === undefined) delete process.env.RATE_LIMIT_ESCRITA; else process.env.RATE_LIMIT_ESCRITA = prev;
  }
});

test('RITO_SETUP_TOKEN bloqueia cadastro sem código válido quando configurado', () => {
  const prev = process.env.RITO_SETUP_TOKEN;
  process.env.RITO_SETUP_TOKEN = 'segredo-instalacao-teste';
  try {
    assert.throws(
      () => verificarSetupTokenCadastro({ headers: {} }, {}),
      (err) => err.status === 403,
    );
    assert.throws(
      () => verificarSetupTokenCadastro({ headers: { 'x-setup-token': 'errado' } }, {}),
      (err) => err.status === 403,
    );
    assert.doesNotThrow(() => verificarSetupTokenCadastro({ headers: { 'x-setup-token': 'segredo-instalacao-teste' } }, {}));
    assert.doesNotThrow(() => verificarSetupTokenCadastro({ headers: {} }, { setup_token: 'segredo-instalacao-teste' }));
  } finally {
    if (prev === undefined) delete process.env.RITO_SETUP_TOKEN; else process.env.RITO_SETUP_TOKEN = prev;
  }
});

test('seed recusa produção ou banco remoto sem SEED_CONFIRMA=1', () => {
  assert.throws(
    () => validarAmbienteSeed({ NODE_ENV: 'production', DATABASE_URL: 'postgres://postgres@127.0.0.1:5433/postgres' }),
    /NODE_ENV=production/,
  );
  assert.throws(
    () => validarAmbienteSeed({ NODE_ENV: 'development', DATABASE_URL: 'postgres://user:pass@db.supabase.co:5432/postgres' }),
    /fora de banco local/,
  );
  assert.doesNotThrow(() => validarAmbienteSeed({ NODE_ENV: 'development', DATABASE_URL: 'postgres://postgres@127.0.0.1:5433/postgres' }));
  assert.doesNotThrow(() => validarAmbienteSeed({ NODE_ENV: 'production', DATABASE_URL: 'postgres://u:p@db.supabase.co:5432/postgres', SEED_CONFIRMA: '1' }));
});

test('geradores fictícios do seed produzem CPF, CNPJ e CNJ estruturalmente válidos', () => {
  const cpf = gerarCpfFicticio('111222331');
  assert.match(cpf, /^\d{11}$/);
  const cnpj = gerarCnpjFicticio('102030400001');
  assert.match(cnpj, /^\d{14}$/);
  const cnj = gerarCnjFicticio('0000001', '2099', '8', '26', '0000');
  const lido = lerNumeroCnj(cnj.formatado);
  assert.equal(lido.erro, undefined);
  assert.equal(lido.tribunal, 'tjsp');
});

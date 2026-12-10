// Segredos cifrados: formato v2 com AAD (o texto cifrado fica amarrado ao lugar de onde veio), compatibilidade com o v1
// e troca da chave mestra com RITO_CHAVE_SEGREDOS_ANTIGA.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { cifrar, decifrar, decifrarDetalhado, estaAtualizado, CONTEXTO } from '../src/segredos.js';

const ANTES = { atual: process.env.RITO_CHAVE_SEGREDOS, antiga: process.env.RITO_CHAVE_SEGREDOS_ANTIGA };
afterEach(() => {
  for (const [k, v] of [['RITO_CHAVE_SEGREDOS', ANTES.atual], ['RITO_CHAVE_SEGREDOS_ANTIGA', ANTES.antiga]]) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
});
const chave = (atual, antiga) => {
  process.env.RITO_CHAVE_SEGREDOS = atual;
  if (antiga) process.env.RITO_CHAVE_SEGREDOS_ANTIGA = antiga; else delete process.env.RITO_CHAVE_SEGREDOS_ANTIGA;
};
// como o Rito cifrava antes (v1, sem AAD)
function cifrarV1(texto, mestra) {
  const k = crypto.createHash('sha256').update(mestra).digest();
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', k, iv);
  const d = Buffer.concat([c.update(texto, 'utf8'), c.final()]);
  return `v1:${iv.toString('base64')}:${c.getAuthTag().toString('base64')}:${d.toString('base64')}`;
}

test('segredos: v2 com AAD abre só no contexto certo (copiar de um escritório para outro não abre)', () => {
  chave('chave-mestra-de-teste-numero-1');
  const c7 = cifrar('sk-escritorio-7', CONTEXTO.iaChave(7));
  assert.match(c7, /^v2:/);
  assert.equal(decifrar(c7, CONTEXTO.iaChave(7)), 'sk-escritorio-7');
  assert.equal(decifrar(c7, CONTEXTO.iaChave(8)), null, 'outro escritório');
  assert.equal(decifrar(c7, CONTEXTO.webhook(7)), null, 'outro tipo de segredo');
  assert.equal(decifrar(c7), null, 'sem contexto');
  const geral = cifrar('senha-do-pje');
  assert.equal(decifrar(geral), 'senha-do-pje', 'quem não passa contexto continua funcionando');
  assert.ok(estaAtualizado(c7, CONTEXTO.iaChave(7)));
});

test('segredos: o formato antigo (v1, sem AAD) continua abrindo e aparece como "a regravar"', () => {
  chave('chave-mestra-de-teste-numero-1');
  const v1 = cifrarV1('sk-antigo', 'chave-mestra-de-teste-numero-1');
  assert.equal(decifrar(v1, CONTEXTO.iaChave(7)), 'sk-antigo');
  assert.deepEqual(decifrarDetalhado(v1, CONTEXTO.iaChave(7)), { texto: 'sk-antigo', versao: 'v1', chave: 'atual' });
  assert.equal(estaAtualizado(v1, CONTEXTO.iaChave(7)), false);
});

test('segredos: trocar a chave mestra — a antiga só lê; o que é cifrado sai com a nova', () => {
  chave('chave-mestra-ANTIGA-de-teste-xyz');
  const velho = cifrar('segredo', CONTEXTO.webhook(3));
  chave('chave-mestra-NOVA-de-teste-abcde', 'chave-mestra-ANTIGA-de-teste-xyz');
  assert.deepEqual(decifrarDetalhado(velho, CONTEXTO.webhook(3)), { texto: 'segredo', versao: 'v2', chave: 'antiga' });
  assert.equal(estaAtualizado(velho, CONTEXTO.webhook(3)), false);
  const novo = cifrar('segredo', CONTEXTO.webhook(3));
  assert.equal(decifrarDetalhado(novo, CONTEXTO.webhook(3)).chave, 'atual');
  chave('chave-mestra-NOVA-de-teste-abcde'); // tirou a antiga cedo demais: o velho não abre mais, o novo sim
  assert.equal(decifrar(velho, CONTEXTO.webhook(3)), null);
  assert.equal(decifrar(novo, CONTEXTO.webhook(3)), 'segredo');
});

test('segredos: valor estranho ou adulterado não abre (e não derruba nada)', () => {
  chave('chave-mestra-de-teste-numero-1');
  const c = cifrar('x', CONTEXTO.iaChave(1));
  const [v, iv, tag, dados] = c.split(':');
  for (const ruim of ['', 'v3:a:b:c', 'v2:a:b', `${c}:extra`, `v2:${iv}:${tag}:${Buffer.from('outro').toString('base64')}`, `v2:${iv}:${Buffer.alloc(4).toString('base64')}:${dados}`, `v1:${iv}:${tag}:${dados}`]) {
    assert.equal(decifrar(ruim, CONTEXTO.iaChave(1)), null, ruim);
  }
  assert.equal(v, 'v2');
  delete process.env.RITO_CHAVE_SEGREDOS;
  assert.throws(() => cifrar('x'), /RITO_CHAVE_SEGREDOS/);
  assert.equal(decifrar(c, CONTEXTO.iaChave(1)), null);
});

test('segredos: segredo que não abre vai para o log (com motivo, sem o valor) e não repete a cada tentativa', (t) => {
  const erros = [];
  t.mock.method(console, 'error', (...a) => erros.push(a.join(' ')));
  chave('chave-mestra-de-teste-numero-1');
  const guardado = cifrar('valor-secreto-nao-logar', CONTEXTO.webhook(42));
  chave('outra-chave-mestra-qualquer-numero-2'); // troca acidental, sem a antiga
  assert.equal(decifrar(guardado, CONTEXTO.webhook(42)), null);
  assert.equal(decifrar(guardado, CONTEXTO.webhook(42)), null);
  assert.equal(erros.length, 1, 'uma linha só, mesmo com duas tentativas');
  assert.match(erros[0], /webhook:conta:42/);
  assert.match(erros[0], /não abre com a RITO_CHAVE_SEGREDOS atual/);
  assert.doesNotMatch(erros[0], /valor-secreto|v2:/);
  // dado corrompido tem motivo próprio
  decifrar('v9:lixo', CONTEXTO.webhook(43));
  assert.match(erros[1], /formato não reconhecido/);
  // quem relata por conta própria pode calar o log
  assert.equal(decifrarDetalhado(guardado, CONTEXTO.webhook(44), { avisar: false }), null);
  assert.equal(erros.length, 2);
});

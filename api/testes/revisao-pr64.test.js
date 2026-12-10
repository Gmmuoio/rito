// Pontos da revisão da PR #64: resumo de processo escondido de quem só vê processos selecionados, token de API fora de
// /api/conexoes, corpo grande do coletor só depois de autenticar, limite negativo no log do coletor, Meta exige verify
// token e App Secret, e caractere de controle fora do .docx.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
let pglite, socket, servidor, base, fecharBanco, db;

async function req(metodo, caminho, { corpo, cookie, cabecalhos = {}, bruto } = {}) {
  const res = await fetch(`${base}${caminho}`, {
    method: metodo,
    headers: { ...(corpo !== undefined || bruto !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), ...cabecalhos },
    body: bruto !== undefined ? bruto : corpo !== undefined ? JSON.stringify(corpo) : undefined,
  });
  const setCookie = res.headers.get('set-cookie');
  return { status: res.status, dados: await res.json().catch(() => null), cookie: setCookie ? setCookie.split(';')[0] : cookie };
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
    DB_PAPEL: 'rito_app', PG_MAX_CONEXOES: '1', MONITOR: '0', WHATSAPP_PROVEDOR: 'simulador', IA_PROVEDOR: 'nenhum',
    RITO_CHAVE_SEGREDOS: 'chave-mestra-de-teste-com-mais-de-32-caracteres-seguros',
  });
  db = await import('../src/db.js');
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

test('revisão #64: resumo escondido, token de API, coletor, limite, Meta e .docx', async () => {
  const cad = await req('POST', '/api/auth/cadastro', { corpo: { escritorio: 'Escritório Revisão', nome: 'Rita Dona', email: 'rita@rev.test', senha: 'SenhaForte123' } });
  assert.equal(cad.status, 201);
  const dona = cad.cookie;
  const contaId = cad.dados.conta.id;

  // 1) estagiária que só vê processos selecionados não lê o resumo de processo na caixa nova (nem na lista)
  const est = await req('POST', '/api/equipe', { cookie: dona, corpo: { nome: 'Eva Estagiária', email: 'eva@rev.test', papel: 'estagiario', acesso_processos: 'selecionados' } });
  assert.equal(est.status, 201, JSON.stringify(est.dados));
  const eva = (await req('POST', '/api/auth/entrar', { corpo: { email: 'eva@rev.test', senha: est.dados.senha_provisoria } })).cookie;
  // o assistente de atendimento (src/triagem.js) vem ligado; este teste confere o caminho com ele desligado (fila da equipe)
  assert.equal((await req('PUT', '/api/whatsapp/assistente', { cookie: dona, corpo: { ativo: false } })).status, 200);
  const conv = (await req('POST', '/api/whatsapp/inbox/simular', { cookie: dona, corpo: { numero: '11944443333', nome: 'Lia', texto: 'oi' } })).dados.conversa;
  await db.comConta(contaId, () => db.query(`INSERT INTO wa_mensagens (conversa_id, direcao, autor, texto) VALUES ($1, 'saida', 'modelo', 'Processo X: sentença de procedência')`, [conv.id]));
  const vistaEva = (await req('GET', `/api/whatsapp/inbox/${conv.id}`, { cookie: eva })).dados;
  assert.equal(vistaEva.mensagens.find((m) => m.autor === 'modelo').texto, '[resumo do processo enviado ao cliente]');
  assert.equal((await req('GET', '/api/whatsapp/inbox', { cookie: eva })).dados.conversas.find((c) => c.id === conv.id).ultima_mensagem, '[resumo do processo]');
  const vistaDona = (await req('GET', `/api/whatsapp/inbox/${conv.id}`, { cookie: dona })).dados;
  assert.match(vistaDona.mensagens.find((m) => m.autor === 'modelo').texto, /procedência/);
  // contadores contam no banco (não na lista de 200)
  const inbox = (await req('GET', '/api/whatsapp/inbox', { cookie: dona })).dados;
  assert.equal(typeof inbox.contadores.abertas, 'number');
  assert.equal(inbox.contadores.abertas >= 1, true);

  // 2) token de API pessoal não mexe em /api/conexoes
  const tk = await req('POST', '/api/tokens', { cookie: dona, corpo: { nome: 'integração', escopo: 'escrita' } });
  assert.equal(tk.status, 201, JSON.stringify(tk.dados));
  const bearer = { Authorization: `Bearer ${tk.dados.token}` };
  assert.equal((await req('GET', '/api/conexoes/whatsapp', { cabecalhos: bearer })).status, 403);
  assert.equal((await req('POST', '/api/conexoes/whatsapp/webhook/rotacionar', { cabecalhos: bearer, corpo: {} })).status, 403);

  // 3) corpo grande no coletor sem token válido: recusado sem ler o corpo (antes, bastava o formato do cabeçalho)
  const grande = JSON.stringify({ x: 'a'.repeat(9 * 1024 * 1024) });
  const r = await req('POST', '/api/coletor/agente/ola', { bruto: grande, cabecalhos: { Authorization: 'Bearer ritopat_1_falso' } });
  assert.equal(r.status, 401);

  // 4) ?limite=-5 no log do coletor não vira LIMIT -5 (500)
  assert.equal((await req('GET', '/api/coletor/log?limite=-5', { cookie: dona })).status, 200);

  // 5) Meta: verify token e App Secret são obrigatórios (sem eles o webhook aceitava mensagem de qualquer um)
  const semSegredo = await req('PUT', '/api/conexoes/whatsapp/provedor', { cookie: dona, corpo: { provedor: 'meta', campos: { phoneNumberId: '1', token: 'tk' } } });
  assert.equal(semSegredo.status, 400);
  assert.match(semSegredo.dados.erro, /Verify token|App Secret/);

  // 6) caractere de controle colado do Word some do cabeçalho/rodapé/cidade (o .docx abria corrompido)
  const { validarConfig, mesclarConfig } = await import('../src/pecas-doc.js');
  const cfg = validarConfig({ cabecalho: 'Escritório\u000bX', rodape: 'Rua\u0001 1', cidade: 'São\u001f Paulo' }, mesclarConfig({}));
  assert.deepEqual([cfg.cabecalho, cfg.rodape, cfg.cidade], ['EscritórioX', 'Rua 1', 'São Paulo']);
});

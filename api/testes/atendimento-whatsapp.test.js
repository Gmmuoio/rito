// Testes do módulo de Atendimento / CRM de WhatsApp (migração 034):
//   - setores padrão + criação/edição restrita ao dono
//   - simulador de entrada com triagem automática de setor e contadores do inbox
//   - transferência de setor, atribuição de responsável, resolver/reabrir e notas internas privadas
//   - isolamento estrito entre escritórios (RLS)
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

test('Atendimento WhatsApp: setores, triagem, notas internas, resolução e isolamento RLS', async () => {
  // Escritório A (dono + advogado)
  const cadA = await req('POST', '/api/auth/cadastro', {
    corpo: { escritorio: 'Escritório A', nome: 'Marina Dona', email: 'marina@wa.test', senha: 'SenhaForte123' },
  });
  assert.equal(cadA.status, 201);
  const cookieA = cadA.cookie;

  const adv = await req('POST', '/api/equipe', {
    cookie: cookieA,
    corpo: { nome: 'Lucas Adv', email: 'lucas@wa.test', papel: 'advogado' },
  });
  assert.equal(adv.status, 201);
  const loginAdv = await req('POST', '/api/auth/entrar', {
    corpo: { email: 'lucas@wa.test', senha: adv.dados.senha_provisoria },
  });
  assert.equal(loginAdv.status, 200);

  // Setores padrão são criados automaticamente; só o dono cria/edita setores
  const setoresIni = await req('GET', '/api/whatsapp/setores', { cookie: loginAdv.cookie });
  assert.equal(setoresIni.status, 200);
  assert.ok(setoresIni.dados.setores.length >= 4);

  const negadoSetor = await req('POST', '/api/whatsapp/setores', {
    cookie: loginAdv.cookie,
    corpo: { nome: 'Previdenciário', cor: '#2563eb' },
  });
  assert.equal(negadoSetor.status, 403);

  const novoSetor = await req('POST', '/api/whatsapp/setores', {
    cookie: cookieA,
    corpo: { nome: 'Previdenciário', cor: '#2563eb', descricao: 'Aposentadorias e perícias' },
  });
  assert.equal(novoSetor.status, 201);

  // Simula mensagem trabalhista → triagem automática para setor Trabalhista
  // o assistente de atendimento (src/triagem.js) vem ligado; este teste confere o caminho com ele desligado (fila da equipe)
  assert.equal((await req('PUT', '/api/whatsapp/assistente', { cookie: cookieA, corpo: { ativo: false } })).status, 200);
  const sim = await req('POST', '/api/whatsapp/inbox/simular', {
    cookie: cookieA,
    corpo: {
      numero: '11998761234',
      nome: 'Cliente Simulado',
      texto: 'Boa tarde, recebi intimação de audiência trabalhista e quero falar com advogado',
    },
  });
  assert.equal(sim.status, 200);
  assert.ok(sim.dados.conversa?.id);
  assert.match(sim.dados.conversa.setor_nome, /Trabalhista/i);
  assert.ok(sim.dados.passos.length >= 2);
  const convId = sim.dados.conversa.id;

  // Inbox lista a conversa e contadores
  const inbox = await req('GET', '/api/whatsapp/inbox', { cookie: cookieA });
  assert.equal(inbox.status, 200);
  assert.equal(inbox.dados.contadores.abertas, 1);

  // Transfere para Previdenciário e atribui ao advogado Lucas
  const upd = await req('PATCH', `/api/whatsapp/inbox/${convId}`, {
    cookie: cookieA,
    corpo: { setor_id: novoSetor.dados.setor.id, responsavel_id: adv.dados.usuario.id },
  });
  assert.equal(upd.status, 200);
  assert.equal(upd.dados.conversa.setor_id, novoSetor.dados.setor.id);
  assert.equal(upd.dados.conversa.responsavel_id, adv.dados.usuario.id);

  // Nota interna privada (não cria mensagem de saída no WhatsApp)
  const nota = await req('POST', `/api/whatsapp/inbox/${convId}/notas`, {
    cookie: loginAdv.cookie,
    corpo: { texto: 'Conferir CTPS e holerites antes da ligação.' },
  });
  assert.equal(nota.status, 201);

  const det = await req('GET', `/api/whatsapp/inbox/${convId}`, { cookie: loginAdv.cookie });
  assert.equal(det.status, 200);
  assert.equal(det.dados.notas.length, 1);
  assert.equal(det.dados.conversa.nao_lidas, 0);

  // Resolver e reabrir
  const resv = await req('PATCH', `/api/whatsapp/inbox/${convId}`, {
    cookie: loginAdv.cookie,
    corpo: { status: 'resolvida' },
  });
  assert.equal(resv.status, 200);
  assert.equal(resv.dados.conversa.status, 'resolvida');

  const inboxResv = await req('GET', '/api/whatsapp/inbox', { cookie: cookieA });
  assert.equal(inboxResv.dados.contadores.resolvidas, 1);
  assert.equal(inboxResv.dados.contadores.abertas, 0);

  // Isolamento RLS: Escritório B não enxerga conversa, nota nem setor do Escritório A
  const cadB = await req('POST', '/api/auth/cadastro', {
    corpo: { escritorio: 'Escritório B', nome: 'Carlos Dono', email: 'carlos@wb.test', senha: 'SenhaForte123' },
  });
  assert.equal(cadB.status, 201);
  const inboxB = await req('GET', '/api/whatsapp/inbox', { cookie: cadB.cookie });
  assert.equal(inboxB.status, 200);
  assert.equal(inboxB.dados.conversas.length, 0);

  const vazaDet = await req('GET', `/api/whatsapp/inbox/${convId}`, { cookie: cadB.cookie });
  assert.equal(vazaDet.status, 404);

  const vazaNota = await req('POST', `/api/whatsapp/inbox/${convId}/notas`, {
    cookie: cadB.cookie,
    corpo: { texto: 'Tentativa indevida' },
  });
  assert.equal(vazaNota.status, 404);
});

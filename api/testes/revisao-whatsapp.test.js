// Revisão do WhatsApp: segredo por conexão no webhook dos gateways (Evolution: cabeçalho; WAHA: HMAC), limite por IP,
// teto de respostas automáticas por conversa, resumo do advogado mascarado para a secretaria, fuso do escritório nas
// mensagens, data inválida na agenda (400) e aviso de processo que sai enquanto a IA escreve (sem repetir atos).
// Os gateways são um servidor HTTP local: nada sai da máquina.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
let pglite, socket, servidor, base, fecharBanco, falso, baseFalso;
const pedidos = [];
const ctx = {};

async function req(metodo, caminho, { corpo, cookie, bruto, cabecalhos = {} } = {}) {
  const res = await fetch(`${base}${caminho}`, {
    method: metodo,
    headers: { ...(corpo !== undefined || bruto !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), ...cabecalhos },
    body: bruto !== undefined ? bruto : corpo !== undefined ? JSON.stringify(corpo) : undefined,
  });
  const setCookie = res.headers.get('set-cookie');
  const texto = await res.text();
  let dados = null;
  try { dados = JSON.parse(texto); } catch { dados = texto; }
  return { status: res.status, dados, cookie: setCookie ? setCookie.split(';')[0] : cookie };
}
async function comoDono(sql, params) {
  await pglite.exec('RESET ROLE');
  try { return (await pglite.query(sql, params)).rows; } finally { await pglite.exec('SET ROLE rito_app'); }
}
const esperar = async (cond, ms = 3000) => { const fim = Date.now() + ms; while (Date.now() < fim) { if (await cond()) return true; await new Promise((r) => setTimeout(r, 50)); } return false; };

before(async () => {
  // Evolution e WAHA de mentira
  falso = http.createServer((rq, rs) => {
    let c = '';
    rq.on('data', (p) => { c += p; });
    rq.on('end', () => {
      pedidos.push({ metodo: rq.method, url: rq.url, cab: rq.headers, corpo: c && /json/.test(rq.headers['content-type'] || '') ? JSON.parse(c) : c || null });
      const json = (st, o) => { rs.writeHead(st, { 'Content-Type': 'application/json' }); rs.end(JSON.stringify(o)); };
      if (rq.url.startsWith('/api/')) return json(200, rq.url.startsWith('/api/sessions/') ? { status: 'WORKING', me: { id: '5511300000000@c.us' } } : { id: 'WAHA-1' });
      if (rq.headers.apikey !== 'chave-evo') return json(401, { message: 'Unauthorized' });
      if (rq.url === '/instance/connectionState/escritorio') return json(200, { instance: { state: 'open' } });
      if (rq.url === '/message/sendText/escritorio') return json(201, { key: { id: `EVO-${pedidos.length}` } });
      if (rq.url === '/webhook/set/escritorio') return json(201, { ok: true });
      return json(404, { message: 'not found' });
    });
  });
  await new Promise((ok) => falso.listen(0, '127.0.0.1', ok));
  baseFalso = `http://127.0.0.1:${falso.address().port}`;

  pglite = new PGlite();
  await pglite.exec('CREATE ROLE rito_app NOLOGIN');
  socket = new PGLiteSocketServer({ db: pglite, port: 0, host: '127.0.0.1' });
  await socket.start();
  const porta = socket.server?.address?.().port ?? Number(socket.getServerConn().split(':').pop());
  Object.assign(process.env, {
    CADASTRO_ABERTO: '1', // os testes criam vários escritórios (sem a variável, só a primeira conta)
    DATABASE_URL: `postgres://postgres@127.0.0.1:${porta}/postgres?sslmode=disable`,
    DB_PAPEL: 'rito_app', PG_MAX_CONEXOES: '1', MONITOR: '0', WHATSAPP_PROVEDOR: 'simulador', IA_PROVEDOR: 'nenhum',
    RITO_CHAVE_SEGREDOS: 'chave-mestra-de-teste-com-mais-de-32-caracteres-seguros', WA_PROVEDORES_TESTE: '1',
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
  if (falso) await new Promise((ok) => falso.close(ok));
  if (fecharBanco) await fecharBanco();
  if (socket) await socket.stop();
  if (pglite) await pglite.close();
  delete process.env.WA_PROVEDORES_TESTE;
});

const msgEvo = (id, texto = 'Olá, preciso de ajuda') => ({ event: 'messages.upsert', instance: 'escritorio',
  data: { key: { remoteJid: '5511912340000@s.whatsapp.net', fromMe: false, id }, pushName: 'Teste', message: { conversation: texto } } });

test('webhook do gateway: segredo por conexão (Evolution) e HMAC (WAHA); forjado sem segredo é recusado', async () => {
  const cad = await req('POST', '/api/auth/cadastro', { corpo: { escritorio: 'Escritório Gateway', nome: 'Dona Gateway', email: 'dona@gateway.test', senha: 'SenhaForte123' } });
  assert.equal(cad.status, 201);
  const dona = cad.cookie;
  let r = await req('PUT', '/api/conexoes/whatsapp/provedor', { cookie: dona, corpo: { provedor: 'evolution', campos: { url: baseFalso, instancia: 'escritorio', apiKey: 'chave-evo' } } });
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  const caminho = new URL((await req('GET', '/api/conexoes/whatsapp', { cookie: dona })).dados.webhook.url).pathname;

  // conexão antiga (sem segredo): continua recebendo, só pelo token da URL
  assert.equal((await req('POST', caminho, { corpo: msgEvo('G-0') })).status, 200);

  // "configurar webhook": a Evolution recebe o segredo no cabeçalho; o segredo nunca volta pela API
  r = await req('POST', '/api/conexoes/whatsapp/webhook/configurar', { cookie: dona, corpo: {} });
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  const segredo = pedidos.filter((p) => p.url === '/webhook/set/escritorio').pop().corpo.webhook.headers['x-rito-segredo'];
  assert.match(String(segredo), /^[0-9a-f]{48}$/);
  assert.equal(JSON.stringify((await req('GET', '/api/conexoes/whatsapp', { cookie: dona })).dados).includes(segredo), false);
  // cadastrar de novo reaproveita o mesmo segredo
  await req('POST', '/api/conexoes/whatsapp/webhook/configurar', { cookie: dona, corpo: {} });
  assert.equal(pedidos.filter((p) => p.url === '/webhook/set/escritorio').pop().corpo.webhook.headers['x-rito-segredo'], segredo);

  // até o gateway mandar o segredo pela 1ª vez, sem ele ainda entra; segredo errado nunca
  assert.equal((await req('POST', caminho, { corpo: msgEvo('G-1') })).status, 200);
  assert.equal((await req('POST', caminho, { corpo: msgEvo('G-2'), cabecalhos: { 'X-Rito-Segredo': 'f'.repeat(48) } })).status, 401);
  r = await req('POST', caminho, { corpo: msgEvo('G-3', 'mensagem verdadeira'), cabecalhos: { 'X-Rito-Segredo': segredo } });
  assert.deepEqual([r.status, r.dados], [200, { ok: true, recebidas: 1 }]);
  // depois do primeiro com segredo: o forjado (só com a URL) é recusado
  assert.equal((await req('POST', caminho, { corpo: msgEvo('G-4', 'mensagem forjada') })).status, 401);
  assert.equal((await req('POST', `${caminho}?s=${segredo}`, { corpo: msgEvo('G-5') })).status, 200, 'na URL (?s=) também vale');
  assert.ok(await esperar(async () => {
    const inbox = (await req('GET', '/api/whatsapp/inbox', { cookie: dona })).dados.conversas;
    const c = inbox?.find((x) => x.numero === '5511912340000');
    if (!c) return false;
    const msgs = (await req('GET', `/api/whatsapp/inbox/${c.id}`, { cookie: dona })).dados.mensagens.filter((m) => m.direcao === 'entrada').map((m) => m.texto);
    return msgs.includes('mensagem verdadeira') && !msgs.includes('mensagem forjada');
  }), 'a verdadeira entrou, a forjada não');

  // WAHA: com a chave HMAC cadastrada, só entra o que o WAHA assinou (HMAC-SHA512 do corpo)
  r = await req('PUT', '/api/conexoes/whatsapp/provedor', { cookie: dona, corpo: { provedor: 'waha', campos: { url: baseFalso, hmacKey: 'chave-hmac-waha' } } });
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  assert.equal(r.dados.provedores.waha.fields.find((f) => f.key === 'hmacKey').hasSecret, true);
  const corpoWaha = JSON.stringify({ event: 'message', session: 'default', payload: { id: 'W-1', from: '5511912340001@c.us', fromMe: false, body: 'oi' } });
  assert.equal((await req('POST', caminho, { bruto: corpoWaha })).status, 401, 'sem HMAC');
  assert.equal((await req('POST', caminho, { bruto: corpoWaha, cabecalhos: { 'X-Webhook-Hmac': 'a'.repeat(128) } })).status, 401, 'HMAC errado');
  const hmac = crypto.createHmac('sha512', 'chave-hmac-waha').update(corpoWaha).digest('hex');
  r = await req('POST', caminho, { bruto: corpoWaha, cabecalhos: { 'X-Webhook-Hmac': hmac, 'X-Webhook-Hmac-Algorithm': 'sha512' } });
  assert.deepEqual([r.status, r.dados], [200, { ok: true, recebidas: 1 }]);

  // limite por IP na rota pública (antes de consultar o banco)
  process.env.WA_WEBHOOK_LIMITE_IP = '1';
  try {
    await req('POST', caminho, { bruto: corpoWaha });
    assert.equal((await req('POST', caminho, { bruto: corpoWaha })).status, 429);
  } finally { delete process.env.WA_WEBHOOK_LIMITE_IP; }
});

test('resposta automática: no máximo 6 resumos por conversa por hora; a 7ª vai para a equipe sem mensagem', async () => {
  const cad = await req('POST', '/api/auth/cadastro', { corpo: { escritorio: 'Escritório Simulador', nome: 'Dona Simulador', email: 'dona@sim.test', senha: 'SenhaForte123' } });
  assert.equal(cad.status, 201);
  Object.assign(ctx, { dona: cad.cookie, conta: cad.dados.conta.id });
  const nova = await req('POST', '/api/equipe', { cookie: ctx.dona, corpo: { nome: 'Sara Secretária', email: 'sara@sim.test', papel: 'secretaria' } });
  assert.equal(nova.status, 201, JSON.stringify(nova.dados));
  ctx.sec = (await req('POST', '/api/auth/entrar', { corpo: { email: 'sara@sim.test', senha: nova.dados.senha_provisoria } })).cookie;
  const cli = await req('POST', '/api/clientes', { cookie: ctx.dona, corpo: { nome: 'Ana Cliente', telefone: '(11) 95555-4444', whatsapp_autorizado: true } });
  assert.equal(cli.status, 201, JSON.stringify(cli.dados));
  ctx.cliente = cli.dados.cliente.id;
  const [p] = await comoDono(`INSERT INTO processos (conta_id, numero_cnj, numero_limpo, tribunal, segmento, orgao_julgador, classe, monitorar)
    VALUES ($1, '0000002-00.2026.8.26.0001', '00000020020268260001', 'tjsp', 8, '1ª Vara Cível', 'Procedimento Comum Cível', false) RETURNING id`, [ctx.conta]);
  ctx.processo = p.id;
  await comoDono('INSERT INTO processo_clientes (conta_id, processo_id, cliente_id, whatsapp_consulta) VALUES ($1, $2, $3, true)', [ctx.conta, ctx.processo, ctx.cliente]);
  // conecta o simulador
  assert.equal((await req('POST', '/api/whatsapp/inbox/simular', { cookie: ctx.dona, corpo: { numero: '11900001234', texto: 'oi' } })).status, 200);

  const acoes = [];
  for (let i = 0; i < 7; i++) {
    const r = await req('POST', '/api/whatsapp/simulador/mensagem', { cookie: ctx.dona, corpo: { numero: '11955554444', texto: '1' } });
    assert.equal(r.status, 200, JSON.stringify(r.dados));
    acoes.push(r.dados.acao);
    if (i === 6) { assert.match(r.dados.motivo, /limite/); assert.equal(r.dados.resposta, undefined); }
  }
  assert.deepEqual(acoes, ['resumo', 'resumo', 'resumo', 'resumo', 'resumo', 'resumo', 'equipe']);
});

test('resumo que o advogado manda pela tela do processo fica mascarado para a secretaria', async () => {
  const texto = 'Ana, saiu a sentença do seu processo 0000002-00.2026.8.26.0001.';
  const r = await req('POST', `/api/processos/${ctx.processo}/avisar-cliente`, { cookie: ctx.dona, corpo: { cliente_id: ctx.cliente, texto } });
  assert.equal(r.status, 201, JSON.stringify(r.dados));
  const convId = r.dados.conversa_id;
  const ultimaDe = async (cookie) => (await req('GET', `/api/whatsapp/inbox/${convId}`, { cookie })).dados.mensagens.at(-1);
  assert.equal((await ultimaDe(ctx.dona)).texto, texto, 'o advogado lê');
  const daSec = await ultimaDe(ctx.sec);
  assert.equal(daSec.texto, '[resumo do processo enviado ao cliente]');
  assert.equal(daSec.autor, 'equipe', 'continua registrado como da equipe');
  // nas duas listas de conversas, a última mensagem também
  const naInbox = (await req('GET', '/api/whatsapp/inbox', { cookie: ctx.sec })).dados.conversas.find((c) => c.id === convId);
  assert.equal(naInbox.ultima_mensagem, '[resumo do processo]');
  const naLista = (await req('GET', '/api/whatsapp/conversas', { cookie: ctx.sec })).dados.conversas.find((c) => c.id === convId);
  assert.equal(naLista.ultima_mensagem, '[resumo do processo]');
  assert.equal((await req('GET', `/api/whatsapp/conversas/${convId}`, { cookie: ctx.sec })).dados.mensagens.at(-1).texto, '[resumo do processo enviado ao cliente]');
});

test('fuso do escritório nas mensagens (AC: UTC-5) e data inválida na agenda é 400', async () => {
  const { quandoTexto, foraDoExpediente, mesclarConfig } = await import('../src/secretaria.js');
  const agora = new Date('2026-12-07T13:30:00Z'); // 10h30 em São Paulo, 8h30 em Rio Branco
  assert.equal(quandoTexto('2026-12-07T17:30:00Z', agora, 'America/Sao_Paulo'), 'hoje às 14h30');
  assert.equal(quandoTexto('2026-12-07T17:30:00Z', agora, 'America/Rio_Branco'), 'hoje às 12h30');
  const cfg = mesclarConfig({});
  assert.equal(foraDoExpediente({ ...cfg, fuso: 'America/Sao_Paulo' }, agora), false);
  assert.equal(foraDoExpediente({ ...cfg, fuso: 'America/Rio_Branco' }, agora), true, 'antes das 9h no Acre');

  // o escritório escolhe o fuso em Ajustes: a agenda e o lembrete usam ele
  assert.equal((await req('PUT', '/api/ajustes', { cookie: ctx.dona, corpo: { fuso: 'America/Rio_Branco' } })).status, 200);
  const inicio = new Date(Date.now() + 5 * 86400000);
  inicio.setUTCHours(15, 0, 0, 0); // 10h no Acre, 12h em Brasília
  let r = await req('POST', '/api/compromissos', { cookie: ctx.dona, corpo: { tipo: 'atendimento', cliente_id: ctx.cliente, inicio: inicio.toISOString() } });
  assert.equal(r.status, 201, JSON.stringify(r.dados));
  assert.match(r.dados.compromisso.quando, /às 10h$/);
  r = await req('GET', `/api/compromissos/${r.dados.compromisso.id}`, { cookie: ctx.dona });
  assert.match(r.dados.previa_lembrete, /às 10h/);
  const config = (await req('GET', '/api/whatsapp/config', { cookie: ctx.dona })).dados.config;
  assert.equal(config.fuso, 'America/Rio_Branco');
  assert.equal((await req('PATCH', '/api/whatsapp/config', { cookie: ctx.dona, corpo: { pausa_horas: 6 } })).status, 200);
  assert.equal((await comoDono('SELECT config FROM wa_conexoes WHERE conta_id = $1', [ctx.conta]))[0].config.fuso, undefined, 'o fuso não é gravado na config');

  assert.equal((await req('GET', '/api/compromissos?de=banana', { cookie: ctx.dona })).status, 400);
  assert.equal((await req('GET', '/api/compromissos?ate=2026-13-45', { cookie: ctx.dona })).status, 400);
  r = await req('GET', `/api/compromissos?de=${encodeURIComponent(new Date().toISOString())}`, { cookie: ctx.dona });
  assert.equal(r.status, 200);
  assert.ok(r.dados.compromissos.every((c) => /às 10h$/.test(c.quando)));
});

test('aviso de processo que sai enquanto a IA escreve: o aviso novo leva só os atos novos', async () => {
  const { avisarNovidades } = await import('../src/cerebro.js');
  const { lerConfig } = await import('../src/secretaria.js');
  const { jidDoTelefone } = await import('../src/whatsapp.js');
  const mov = async (nome) => (await comoDono(`INSERT INTO movimentacoes (conta_id, processo_id, data_hora, codigo, nome, impressao)
    VALUES ($1, $2, now(), 9999, $3, $4) RETURNING id`, [ctx.conta, ctx.processo, nome, crypto.randomUUID()]))[0].id;
  const m1 = await mov('Procedência');
  const m2 = await mov('Trânsito em julgado');
  const avisos = () => comoDono(`SELECT id, situacao, texto, eventos FROM wa_fila WHERE conta_id = $1 AND tipo = 'atualizacao' ORDER BY id`, [ctx.conta]);
  const comIa = (ia) => async () => ({ ...(await lerConfig()), atualizar_cliente: { modo: 'automatico', ia } });

  // 1º ato: aviso pendente, sem IA
  assert.equal(await avisarNovidades(ctx.conta, ctx.processo, [m1], { jidDoTelefone, lerConfig: comIa(false) }), 1);
  const [primeiro] = await avisos();
  assert.deepEqual(primeiro.eventos.map((e) => e.id), [m1]);

  // 2º ato com IA; enquanto a IA escreve, o 1º aviso sai
  assert.equal((await req('PATCH', '/api/whatsapp/ia', { cookie: ctx.dona, corpo: { provedor: 'ollama' } })).status, 200);
  const fetchFn = async () => {
    await comoDono(`UPDATE wa_fila SET situacao = 'enviada', enviada_em = now() WHERE id = $1`, [primeiro.id]);
    return { ok: true, json: async () => ({ message: { content: 'texto qualquer da IA' } }) };
  };
  await avisarNovidades(ctx.conta, ctx.processo, [m2], { jidDoTelefone, lerConfig: comIa(true), fetchFn });
  const lista = await avisos();
  assert.equal(lista.length, 2);
  assert.equal(lista[0].situacao, 'enviada');
  assert.deepEqual(lista[0].eventos.map((e) => e.id), [m1], 'o que saiu fica como saiu');
  assert.deepEqual(lista[1].eventos.map((e) => e.id), [m2], 'o novo não repete o ato já enviado');
  assert.match(lista[1].texto, /não cabe mais recurso/);
  assert.doesNotMatch(lista[1].texto, /deu a sentença/);
});

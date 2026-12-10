// WhatsApp por provedor (migração 035): envio, situação e QR pelos gateways e pela Meta; webhook público de entrada
// (token na URL, assinatura da Meta), caixa de entrada no fluxo real (não lidas, setor, reabrir) e vínculo de cliente.
// Os "provedores" daqui são um servidor HTTP local que imita a Meta e a Evolution: nada sai da máquina.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { lerWebhook, assinaturaMetaValida } from '../src/wa-provedores.js';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
let pglite, socket, servidor, base, fecharBanco, falso, baseFalso;
const pedidos = [];
const estadoFalso = { evolutionConectada: true };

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
const esperar = async (cond, ms = 3000) => { const fim = Date.now() + ms; while (Date.now() < fim) { if (await cond()) return true; await new Promise((r) => setTimeout(r, 50)); } return false; };

before(async () => {
  // Meta + Evolution de mentira
  falso = http.createServer((rq, rs) => {
    let c = '';
    rq.on('data', (p) => { c += p; });
    rq.on('end', () => {
      pedidos.push({ metodo: rq.method, url: rq.url, cab: rq.headers, corpo: c && /json/.test(rq.headers['content-type'] || '') ? JSON.parse(c) : c || null });
      const json = (st, o) => { rs.writeHead(st, { 'Content-Type': 'application/json' }); rs.end(JSON.stringify(o)); };
      if (rq.url.startsWith('/v23.0/')) {
        if (rq.headers.authorization !== 'Bearer token-meta-teste') return json(401, { error: { message: 'Invalid OAuth access token' } });
        if (rq.url.endsWith('/messages')) return json(200, { messaging_product: 'whatsapp', messages: [{ id: 'wamid.TESTE1' }] });
        if (rq.url.endsWith('/media')) return json(200, { id: 'MIDIA-META-1' });
        return json(200, { display_phone_number: '+55 11 3000-0000', verified_name: 'Escritório Teste' });
      }
      if (rq.headers.apikey !== 'chave-evo') return json(401, { message: 'Unauthorized' });
      if (rq.url === '/instance/connectionState/escritorio') return json(200, { instance: { instanceName: 'escritorio', state: estadoFalso.evolutionConectada ? 'open' : 'close' } });
      if (rq.url === '/instance/connect/escritorio') return json(200, { code: '2@abc', base64: 'data:image/png;base64,iVBORw0KGgo=' });
      if (rq.url === '/message/sendText/escritorio') return json(201, { key: { id: 'EVO123', fromMe: true } });
      if (rq.url === '/webhook/set/escritorio') return json(201, { webhook: rq.headers ? 'ok' : '' });
      if (rq.url === '/message/sendMedia/escritorio' || rq.url === '/message/sendWhatsAppAudio/escritorio') return json(201, { key: { id: 'EVO-MIDIA-1' } });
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
    RITO_CHAVE_SEGREDOS: 'chave-mestra-de-teste-com-mais-de-32-caracteres-seguros',
    WA_PROVEDORES_TESTE: '1', WA_META_URL: baseFalso,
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
  for (const k of ['WA_PROVEDORES_TESTE', 'WA_META_URL']) delete process.env[k];
});

test('webhook: cada provedor traduzido para { numero, nome, texto, waId }; grupo, enviada pelo escritório e sem texto ficam de fora', () => {
  const meta = lerWebhook('meta', { object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: {
    contacts: [{ wa_id: '5511987654321', profile: { name: 'Maria' } }],
    messages: [{ from: '5511987654321', id: 'wamid.X', type: 'text', text: { body: 'Olá' } }, { from: '5511987654321', id: 'wamid.Y', type: 'reaction' }] } }] }] });
  assert.deepEqual(meta, [{ jid: '5511987654321@s.whatsapp.net', numero: '5511987654321', nome: 'Maria', texto: 'Olá', waId: 'wamid.X' }]);

  const evo = (key, extra = {}) => lerWebhook('evolution', { event: 'messages.upsert', instance: 'i', data: { key, pushName: 'João', message: { conversation: 'oi' }, ...extra } });
  assert.equal(evo({ remoteJid: '5511912345678@s.whatsapp.net', fromMe: false, id: 'A1' })[0].numero, '5511912345678');
  assert.equal(evo({ remoteJid: '5511912345678@s.whatsapp.net', fromMe: true, id: 'A2' }).length, 0, 'enviada pelo escritório');
  assert.equal(evo({ remoteJid: '120363@g.us', fromMe: false, id: 'A3' }).length, 0, 'grupo');
  assert.equal(evo({ remoteJid: '1234@lid', remoteJidAlt: '5511912345678@s.whatsapp.net', id: 'A4' })[0].numero, '5511912345678', '@lid com telefone alternativo');
  assert.equal(lerWebhook('evolution', { event: 'MESSAGES_UPSERT', data: { key: { remoteJid: '5511912345678@s.whatsapp.net', id: 'A5' }, message: { extendedTextMessage: { text: 'link' } } } })[0].texto, 'link');

  assert.equal(lerWebhook('waha', { event: 'message', session: 'default', payload: { id: 'w1', from: '5511912345678@c.us', fromMe: false, body: 'bom dia' } })[0].texto, 'bom dia');
  assert.equal(lerWebhook('waha', { event: 'message.any', payload: { id: 'w2', from: '5511912345678@c.us', fromMe: true, body: 'x' } }).length, 0);

  const z = lerWebhook('zapi', { type: 'ReceivedCallback', phone: '5511912345678', fromMe: false, isGroup: false, messageId: 'Z1', senderName: 'Ana', text: { message: 'preciso de ajuda' } });
  assert.deepEqual(z[0], { jid: '5511912345678@s.whatsapp.net', numero: '5511912345678', nome: 'Ana', texto: 'preciso de ajuda', waId: 'Z1' });
  assert.equal(lerWebhook('zapi', { type: 'ReceivedCallback', phone: '1203630-group', isGroup: true, text: { message: 'x' } }).length, 0);

  const ua = lerWebhook('uazapi', { EventType: 'messages', message: { chatid: '5511912345678@s.whatsapp.net', sender_pn: '5511912345678@s.whatsapp.net', senderName: 'Bia', text: 'oi', messageid: 'U1', fromMe: false, isGroup: false } });
  assert.equal(ua[0].numero, '5511912345678');
  assert.equal(lerWebhook('uazapi', { EventType: 'messages', message: { chatid: '5511912345678@s.whatsapp.net', text: 'eco', wasSentByApi: true } }).length, 0);

  const corpo = Buffer.from('{"a":"ção"}');
  const sig = `sha256=${crypto.createHmac('sha256', 'segredo-app').update(corpo).digest('hex')}`;
  assert.equal(assinaturaMetaValida('segredo-app', corpo, sig), true);
  assert.equal(assinaturaMetaValida('segredo-app', Buffer.from('{"a":"cao"}'), sig), false);
  assert.equal(assinaturaMetaValida('segredo-app', corpo, 'sha256=xyz'), false);
});

test('Evolution e Meta: escritório escolhe o provedor, envia por ele, recebe pelo webhook e a caixa de entrada se organiza sozinha', async () => {
  const cad = await req('POST', '/api/auth/cadastro', { corpo: { escritorio: 'Escritório Zap', nome: 'Dona Zap', email: 'dona@zap.test', senha: 'SenhaForte123' } });
  assert.equal(cad.status, 201);
  const dona = cad.cookie;

  // Evolution: salvar, situação, QR, testar envio e cadastrar o webhook no gateway
  let r = await req('PUT', '/api/conexoes/whatsapp/provedor', { cookie: dona, corpo: { provedor: 'evolution', campos: { url: baseFalso, instancia: 'escritorio', apiKey: 'chave-evo' } } });
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  r = await req('GET', '/api/conexoes/whatsapp', { cookie: dona });
  assert.equal(r.dados.provedor_ativo, 'evolution');
  assert.equal(r.dados.conexao.conectado, true, 'connectionState "open"');
  assert.equal(r.dados.conexao.provedor, 'evolution');
  assert.equal(JSON.stringify(r.dados).includes('chave-evo'), false, 'a chave nunca volta');
  const webhookUrl = new URL(r.dados.webhook.url);
  const caminhoWebhook = webhookUrl.pathname;

  r = await req('POST', '/api/conexoes/whatsapp/testar', { cookie: dona, corpo: { numero: '11987654321' } });
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  assert.equal(r.dados.wa_id, 'EVO123');
  const envio = pedidos.find((p) => p.url === '/message/sendText/escritorio');
  assert.deepEqual({ number: envio.corpo.number, apikey: envio.cab.apikey }, { number: '5511987654321', apikey: 'chave-evo' });

  r = await req('POST', '/api/conexoes/whatsapp/webhook/configurar', { cookie: dona, corpo: {} });
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  const set = pedidos.find((p) => p.url === '/webhook/set/escritorio');
  assert.equal(set.corpo.webhook.url.endsWith(caminhoWebhook), true);
  assert.deepEqual(set.corpo.webhook.events, ['MESSAGES_UPSERT']);

  // QR: com a instância desconectada, o QR do gateway aparece na tela
  estadoFalso.evolutionConectada = false;
  r = await req('POST', '/api/whatsapp/qr/iniciar', { cookie: dona, corpo: {} });
  if (r.status !== 404) {
    assert.equal(r.status, 200, JSON.stringify(r.dados));
    assert.match(String(r.dados.qr_png), /^data:image\/png;base64,/);
  }
  estadoFalso.evolutionConectada = true;

  // webhook: token errado não entra; mensagem da Evolution vira conversa com não lida e setor sugerido
  assert.equal((await req('POST', `/api/publico/webhook-whatsapp/${'0'.repeat(48)}`, { corpo: {} })).status, 404);
  const msgEvo = { event: 'messages.upsert', instance: 'escritorio', data: { key: { remoteJid: '5511912345678@s.whatsapp.net', fromMe: false, id: 'EVO-IN-1' }, pushName: 'Carlos', message: { conversation: 'Fui demitido e não recebi o FGTS' } } };
  r = await req('POST', caminhoWebhook, { corpo: msgEvo });
  assert.deepEqual(r.dados, { ok: true, recebidas: 1 });
  let conversa;
  assert.ok(await esperar(async () => {
    const inbox = await req('GET', '/api/whatsapp/inbox', { cookie: dona });
    conversa = inbox.dados.conversas?.find((c) => c.numero === '5511912345678');
    return !!conversa;
  }), 'conversa criada pelo webhook');
  assert.equal(conversa.nao_lidas, 1);
  assert.equal(conversa.setor_nome, 'Trabalhista', 'triagem pela mensagem real');
  // a mesma mensagem de novo (provedor reenviando) não duplica
  await req('POST', caminhoWebhook, { corpo: msgEvo });
  await new Promise((ok) => setTimeout(ok, 200));
  const det = await req('GET', `/api/whatsapp/inbox/${conversa.id}`, { cookie: dona });
  assert.equal(det.dados.mensagens.filter((m) => m.direcao === 'entrada').length, 1);
  // resolvida + nova mensagem = reabre
  await req('PATCH', `/api/whatsapp/inbox/${conversa.id}`, { cookie: dona, corpo: { status: 'resolvida' } });
  await req('POST', caminhoWebhook, { corpo: { ...msgEvo, data: { ...msgEvo.data, key: { ...msgEvo.data.key, id: 'EVO-IN-2' }, message: { conversation: 'oi de novo' } } } });
  assert.ok(await esperar(async () => (await req('GET', `/api/whatsapp/inbox/${conversa.id}`, { cookie: dona })).dados.conversa.status === 'aberta'), 'reabriu');

  // vínculo manual com cliente: telefone precisa ser o da conversa
  const outro = await req('POST', '/api/clientes', { cookie: dona, corpo: { nome: 'Outra Pessoa', telefone: '11900001111' } });
  assert.equal(outro.status, 201, JSON.stringify(outro.dados));
  r = await req('PATCH', `/api/whatsapp/inbox/${conversa.id}`, { cookie: dona, corpo: { cliente_id: outro.dados.cliente.id } });
  assert.equal(r.status, 400);
  assert.match(r.dados.erro, /telefone do cadastro/);

  // mídia pela Evolution: imagem por sendMedia (base64 puro), voz por sendWhatsAppAudio
  process.env.WA_MIDIA_PASTA = (await import('node:fs')).mkdtempSync(path.join((await import('node:os')).tmpdir(), 'rito-midia-'));
  r = await req('POST', `/api/whatsapp/conversas/${conversa.id}/midia`, { cookie: dona, corpo: { arquivo_base64: Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('img')]).toString('base64'), nome: 'foto.png', legenda: 'Veja' } });
  assert.equal(r.status, 201, JSON.stringify(r.dados));
  assert.equal(r.dados.mensagem.wa_id, 'EVO-MIDIA-1');
  let ped = pedidos.filter((p) => p.url === '/message/sendMedia/escritorio').pop();
  assert.deepEqual([ped.corpo.number, ped.corpo.mediatype, ped.corpo.mimetype, ped.corpo.fileName], ['5511912345678', 'image', 'image/png', 'foto.png']);
  assert.equal(Buffer.from(ped.corpo.media, 'base64').toString('latin1', 1, 4), 'PNG', 'base64 puro, sem data:');
  assert.match(ped.corpo.caption, /Veja$/);
  r = await req('POST', `/api/whatsapp/conversas/${conversa.id}/midia`, { cookie: dona, corpo: { arquivo_base64: Buffer.concat([Buffer.from('OggS'), Buffer.alloc(40)]).toString('base64'), nome: 'voz.ogg', voz: true } });
  assert.equal(r.status, 201, JSON.stringify(r.dados));
  ped = pedidos.filter((p) => p.url === '/message/sendWhatsAppAudio/escritorio').pop();
  assert.equal(ped.corpo.number, '5511912345678');

  // Meta: troca de provedor, verificação do webhook e assinatura obrigatória com App Secret
  r = await req('PUT', '/api/conexoes/whatsapp/provedor', { cookie: dona, corpo: { provedor: 'meta', campos: { phoneNumberId: '1042', token: 'token-meta-teste', verifyToken: 'verifica-rito', appSecret: 'segredo-app' } } });
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  r = await req('GET', '/api/conexoes/whatsapp', { cookie: dona });
  assert.equal(r.dados.conexao.conectado, true);
  assert.equal(r.dados.conexao.numero, '551130000000');
  r = await req('GET', `${caminhoWebhook}?hub.mode=subscribe&hub.verify_token=verifica-rito&hub.challenge=12345`);
  assert.deepEqual([r.status, r.dados], [200, 12345]);
  assert.equal((await req('GET', `${caminhoWebhook}?hub.mode=subscribe&hub.verify_token=errado&hub.challenge=1`)).status, 403);

  const corpoMeta = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: {
    contacts: [{ wa_id: '5521988887777', profile: { name: 'Júlia' } }], messages: [{ from: '5521988887777', id: 'wamid.IN1', type: 'text', text: { body: 'Quanto custa a consulta? ção' } }] } }] }] });
  assert.equal((await req('POST', caminhoWebhook, { bruto: corpoMeta, cabecalhos: { 'X-Hub-Signature-256': 'sha256=' + '0'.repeat(64) } })).status, 401, 'assinatura errada');
  const sig = `sha256=${crypto.createHmac('sha256', 'segredo-app').update(Buffer.from(corpoMeta)).digest('hex')}`;
  r = await req('POST', caminhoWebhook, { bruto: corpoMeta, cabecalhos: { 'X-Hub-Signature-256': sig } });
  assert.deepEqual(r.dados, { ok: true, recebidas: 1 });
  let julia;
  assert.ok(await esperar(async () => { julia = (await req('GET', '/api/whatsapp/inbox', { cookie: dona })).dados.conversas.find((c) => c.numero === '5521988887777'); return !!julia; }));
  assert.equal(julia.setor_nome, 'Financeiro');

  r = await req('POST', '/api/conexoes/whatsapp/testar', { cookie: dona, corpo: { numero: '21988887777' } });
  assert.equal(r.dados.wa_id, 'wamid.TESTE1');
  const envioMeta = pedidos.filter((p) => p.url === '/v23.0/1042/messages').pop();
  assert.deepEqual([envioMeta.corpo.to, envioMeta.corpo.type, envioMeta.corpo.messaging_product], ['5521988887777', 'text', 'whatsapp']);

  // mídia pela Meta: sobe o arquivo (multipart) e manda pelo id; voz com voice: true; documento com filename
  r = await req('POST', `/api/whatsapp/conversas/${julia.id}/midia`, { cookie: dona, corpo: { arquivo_base64: Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('img')]).toString('base64'), nome: 'foto.png', legenda: 'Comprovante' } });
  assert.equal(r.status, 201, JSON.stringify(r.dados));
  const subida = pedidos.filter((p) => p.url === '/v23.0/1042/media').pop();
  assert.match(subida.cab['content-type'], /^multipart\/form-data; boundary=/);
  assert.ok(subida.corpo.includes('name="messaging_product"\r\n\r\nwhatsapp'));
  assert.ok(subida.corpo.includes('name="file"; filename="foto.png"\r\nContent-Type: image/png'));
  let env = pedidos.filter((p) => p.url === '/v23.0/1042/messages').pop();
  assert.deepEqual([env.corpo.type, env.corpo.image.id], ['image', 'MIDIA-META-1']);
  assert.match(env.corpo.image.caption, /Comprovante$/);
  await req('POST', `/api/whatsapp/conversas/${julia.id}/midia`, { cookie: dona, corpo: { arquivo_base64: Buffer.concat([Buffer.from('OggS'), Buffer.alloc(40)]).toString('base64'), nome: 'voz.ogg', voz: true } });
  env = pedidos.filter((p) => p.url === '/v23.0/1042/messages').pop();
  assert.deepEqual(env.corpo.audio, { id: 'MIDIA-META-1', voice: true });
  await req('POST', `/api/whatsapp/conversas/${julia.id}/midia`, { cookie: dona, corpo: { arquivo_base64: Buffer.from('%PDF-1.4 x').toString('base64'), nome: 'peticao.pdf' } });
  env = pedidos.filter((p) => p.url === '/v23.0/1042/messages').pop();
  assert.deepEqual([env.corpo.type, env.corpo.document.filename], ['document', 'peticao.pdf']);

  // a Meta não tem QR nem "sair" pelo Rito; credencial errada vira mensagem clara
  r = await req('PUT', '/api/conexoes/whatsapp/provedor', { cookie: dona, corpo: { provedor: 'meta', campos: { token: 'token-errado' } } });
  r = await req('POST', '/api/conexoes/whatsapp/testar', { cookie: dona, corpo: { numero: '21988887777' } });
  assert.equal(r.status, 502);
  assert.match(r.dados.erro, /recusou a credencial/);
  assert.equal(r.dados.erro.includes('token-errado'), false);

  // webhook antigo deixa de valer quando o token é trocado
  r = await req('POST', '/api/conexoes/whatsapp/webhook/rotacionar', { cookie: dona, corpo: {} });
  assert.equal(r.status, 200);
  assert.equal((await req('POST', caminhoWebhook, { bruto: corpoMeta, cabecalhos: { 'X-Hub-Signature-256': sig } })).status, 404);
});

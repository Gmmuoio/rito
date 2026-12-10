// Meta (src/meta.js, migração 041): Lead Ads → lead (webhook assinado e busca pela API), Direct do Instagram na caixa
// da equipe (recebe, responde pela página) e resultado das campanhas cruzado com quem virou cliente. Graph API simulada;
// tudo fictício (tokens, ids, nomes).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const APP_SECRET = 'a'.repeat(32);
const TOKEN = 'token-do-app-ficticio';
const TOKEN_PAGINA = 'token-da-pagina-ficticio';
const PAGINA = '1111111111';
const IG = '2222222222';
let pglite, socket, servidor, base, fecharBanco, graphSrv;
const chamadas = [];

const LEAD = (id, extra = {}) => ({
  id, created_time: '2026-12-01T10:00:00+0000', ad_id: '901', ad_name: 'Anúncio revisão de aposentadoria',
  adset_name: 'Conjunto A', campaign_id: '777', campaign_name: 'Revisão de aposentadoria', form_id: 'F1', platform: 'ig',
  field_data: [
    { name: 'full_name', values: ['Joana Exemplo'] }, { name: 'phone_number', values: ['+55 11 91234-0000'] },
    { name: 'email', values: ['joana@exemplo.test'] }, { name: 'qual_o_seu_caso', values: ['Aposentadoria negada pelo INSS'] },
  ],
  ...extra,
});

before(async () => {
  graphSrv = http.createServer((req, res) => {
    let corpo = '';
    req.on('data', (p) => { corpo += p; });
    req.on('end', () => {
      const u = new URL(req.url, 'http://x');
      const auth = String(req.headers.authorization || '').replace(/^Bearer /, '');
      const prova = crypto.createHmac('sha256', APP_SECRET).update(auth).digest('hex');
      chamadas.push({ metodo: req.method, caminho: u.pathname, params: Object.fromEntries(u.searchParams), auth, corpo: corpo ? JSON.parse(corpo) : null, provaOk: u.searchParams.get('appsecret_proof') === prova });
      const ok = (d) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(d)); };
      const p = u.pathname.replace(/^\/v[\d.]+\//, '');
      const campos = u.searchParams.get('fields') || '';
      if (auth !== TOKEN && auth !== TOKEN_PAGINA) { res.writeHead(400); return res.end(JSON.stringify({ error: { code: 190, message: 'Invalid OAuth access token.' } })); }
      if (p === 'me') return ok({ id: '1', name: 'Usuário do sistema' });
      if (p === PAGINA && campos === 'access_token') return ok({ access_token: TOKEN_PAGINA, id: PAGINA });
      if (p === PAGINA) return ok({ id: PAGINA, name: 'Escritório Exemplo', instagram_business_account: { id: IG, username: 'escritorio.exemplo' } });
      if (p === `${PAGINA}/subscribed_apps`) return ok({ success: true });
      if (p === `${PAGINA}/messages`) return ok({ recipient_id: chamadas.at(-1).corpo.recipient.id, message_id: `mid.${chamadas.length}` });
      if (p === `${PAGINA}/leadgen_forms`) return ok({ data: [{ id: 'F1', name: 'Formulário A' }] });
      if (p === 'F1/leads') return ok({ data: [LEAD('L2', { field_data: [{ name: 'full_name', values: ['Pedro Exemplo'] }, { name: 'email', values: ['pedro@exemplo.test'] }] })] });
      if (p === 'L1') return ok(LEAD('L1'));
      if (p === '5555') return ok({ name: 'Maria do Instagram', username: 'maria.ig' });
      if (p === 'act_33333333/insights') {
        return ok({ data: [
          { campaign_id: '777', campaign_name: 'Revisão de aposentadoria', spend: '300.00', impressions: '10000', clicks: '250', actions: [{ action_type: 'lead', value: '3' }, { action_type: 'link_click', value: '250' }] },
          { campaign_id: '888', campaign_name: 'Trabalhista', spend: '100.50', impressions: '4000', clicks: '90', actions: [] },
        ] });
      }
      if (p === 'act_33333333') return ok({ name: 'Conta de anúncios', currency: 'BRL' });
      res.writeHead(404); res.end(JSON.stringify({ error: { code: 100, message: `sem rota ${p}` } }));
    });
  });
  await new Promise((ok) => graphSrv.listen(0, '127.0.0.1', ok));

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
    DATAJUD_URL: 'http://127.0.0.1:9', DATAJUD_API_KEY: 'chave-de-teste',
    META_GRAPH_URL: `http://127.0.0.1:${graphSrv.address().port}`, RITO_URL_PUBLICA: 'https://rito.exemplo.test',
    LEGISLACAO_INDICE: path.join(AQUI, 'nao-existe.sqlite'),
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
  const { fecharLegislacao } = await import('../src/legislacao.js');
  await fecharLegislacao();
  for (const s of [servidor, graphSrv]) if (s) await new Promise((ok) => s.close(ok));
  if (fecharBanco) await fecharBanco();
  if (socket) await socket.stop();
  if (pglite) await pglite.close();
});

async function req(metodo, caminho, { corpo, cookie, cru, cabecalhos = {} } = {}) {
  const res = await fetch(`${base}${caminho}`, {
    method: metodo,
    headers: { ...(corpo !== undefined || cru ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), ...cabecalhos },
    body: cru ?? (corpo !== undefined ? JSON.stringify(corpo) : undefined),
  });
  const setCookie = res.headers.get('set-cookie');
  const t = await res.text();
  let dados = null;
  try { dados = JSON.parse(t); } catch { dados = t; }
  return { status: res.status, dados, cookie: setCookie ? setCookie.split(';')[0] : cookie };
}
const assinar = (bruto, segredo = APP_SECRET) => `sha256=${crypto.createHmac('sha256', segredo).update(bruto).digest('hex')}`;
const esperar = async (cond, ms = 4000) => { const fim = Date.now() + ms; while (Date.now() < fim) { if (await cond()) return true; await new Promise((r) => setTimeout(r, 40)); } return false; };

test('Meta: Lead Ads vira lead, Direct do Instagram entra na caixa e o resultado das campanhas cruza com clientes', async () => {
  const cad = await req('POST', '/api/auth/cadastro', { corpo: { escritorio: 'Escritório Meta', nome: 'Dra. Ana Meta', email: 'ana@meta.test', senha: 'SenhaForte123' } });
  assert.equal(cad.status, 201, JSON.stringify(cad.dados));
  const dona = cad.cookie;
  const nova = await req('POST', '/api/equipe', { cookie: dona, corpo: { nome: 'Beto Advogado', email: 'beto@meta.test', papel: 'advogado' } });
  const beto = (await req('POST', '/api/auth/entrar', { corpo: { email: 'beto@meta.test', senha: nova.dados.senha_provisoria } })).cookie;

  // configuração (só o responsável); App Secret com formato da Meta
  assert.equal((await req('PUT', '/api/meta', { cookie: beto, corpo: { token: TOKEN } })).status, 403);
  assert.equal((await req('PUT', '/api/meta', { cookie: dona, corpo: { app_secret: 'curto' } })).status, 400);
  let r = await req('PUT', '/api/meta', { cookie: dona, corpo: { token: TOKEN, app_secret: APP_SECRET, pagina_id: PAGINA, conta_anuncios_id: '33333333' } });
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  assert.equal(r.dados.configurado, true);
  assert.equal(r.dados.conta_anuncios_id, 'act_33333333');
  assert.match(r.dados.webhook_url, /^https:\/\/rito\.exemplo\.test\/api\/publico\/webhook-meta\/[0-9a-f]{48}$/);
  const caminhoWh = new URL(r.dados.webhook_url).pathname;
  const verify = r.dados.verify_token;
  assert.ok(!JSON.stringify(r.dados).includes(TOKEN) && !JSON.stringify(r.dados).includes(APP_SECRET), 'segredos não voltam');
  const salvo = (await (async () => { await pglite.exec('RESET ROLE'); try { return (await pglite.query('SELECT token_cifrado, app_secret_cifrado FROM meta_integracao')).rows[0]; } finally { await pglite.exec('SET ROLE rito_app'); } })());
  assert.ok(!salvo.token_cifrado.includes(TOKEN) && !salvo.app_secret_cifrado.includes(APP_SECRET), 'cifrados no banco');
  assert.equal((await req('GET', '/api/meta', { cookie: beto })).dados.webhook_url, null, 'só o responsável vê a URL do webhook');

  // testar: lê a página e o Instagram ligado; toda chamada leva o appsecret_proof
  r = await req('POST', '/api/meta/testar', { cookie: dona, corpo: {} });
  assert.deepEqual([r.dados.pagina, r.dados.instagram?.usuario, r.dados.anuncios, r.dados.erros.length], ['Escritório Exemplo', 'escritorio.exemplo', 'Conta de anúncios', 0]);
  assert.ok(chamadas.every((c) => c.provaOk), 'appsecret_proof em todas as chamadas');
  assert.ok(chamadas.every((c) => !c.params.access_token), 'token nunca na URL');
  assert.equal((await req('POST', '/api/meta/assinar', { cookie: dona, corpo: {} })).status, 200);
  assert.equal(chamadas.at(-1).params.subscribed_fields, 'leadgen,messages');
  assert.equal(chamadas.at(-1).auth, TOKEN_PAGINA);

  // verificação do webhook
  assert.equal((await req('GET', `${caminhoWh}?hub.mode=subscribe&hub.verify_token=${verify}&hub.challenge=123abc`)).dados, '123abc');
  assert.equal((await req('GET', `${caminhoWh}?hub.mode=subscribe&hub.verify_token=errado&hub.challenge=1`)).status, 403);
  assert.equal((await req('GET', `/api/publico/webhook-meta/${'0'.repeat(48)}?hub.mode=subscribe`)).status, 404);

  // Lead Ads pelo webhook: sem assinatura não entra; com assinatura vira lead com campanha
  const conn = await req('POST', '/api/whatsapp/inbox/simular', { cookie: dona, corpo: { numero: '11988887777', nome: 'Teste', texto: 'oi' } });
  assert.equal(conn.status, 200, 'simulador conectado (para o aviso ao lead)');
  await req('PUT', '/api/meta', { cookie: dona, corpo: { lead_whatsapp: true } });
  const evLead = JSON.stringify({ object: 'page', entry: [{ id: PAGINA, time: 1, changes: [{ field: 'leadgen', value: { leadgen_id: 'L1', page_id: PAGINA, form_id: 'F1' } }] }] });
  assert.equal((await req('POST', caminhoWh, { cru: evLead })).status, 401);
  assert.equal((await req('POST', caminhoWh, { cru: evLead, cabecalhos: { 'X-Hub-Signature-256': assinar(evLead, 'b'.repeat(32)) } })).status, 401);
  assert.equal((await req('POST', caminhoWh, { cru: evLead, cabecalhos: { 'X-Hub-Signature-256': assinar(evLead) } })).status, 200);
  assert.ok(await esperar(async () => (await req('GET', '/api/leads', { cookie: dona })).dados.leads.some((l) => l.meta_lead_id === 'L1')));
  await req('POST', caminhoWh, { cru: evLead, cabecalhos: { 'X-Hub-Signature-256': assinar(evLead) } }); // repetido
  let leads = (await req('GET', '/api/leads', { cookie: dona })).dados.leads.filter((l) => l.origem === 'meta_ads');
  assert.equal(leads.length, 1, 'mesmo lead não duplica');
  const l1 = leads[0];
  assert.deepEqual([l1.nome, l1.telefone, l1.email, l1.campanha_id, l1.campanha_nome, l1.plataforma], ['Joana Exemplo', '+55 11 91234-0000', 'joana@exemplo.test', '777', 'Revisão de aposentadoria', 'ig']);
  assert.match(l1.mensagem, /qual o seu caso: Aposentadoria negada pelo INSS/);
  assert.equal(l1.respostas.qual_o_seu_caso, 'Aposentadoria negada pelo INSS');
  // mensagem informativa no WhatsApp (simulador) para o lead com telefone, na conversa ligada ao lead
  const inbox = (await req('GET', '/api/whatsapp/inbox', { cookie: dona })).dados.conversas;
  const convLead = inbox.find((c) => c.lead_id === l1.id);
  assert.ok(convLead, 'conversa do lead na caixa');
  const msgs = (await req('GET', `/api/whatsapp/inbox/${convLead.id}`, { cookie: dona })).dados.mensagens;
  assert.match(msgs.at(-1).texto, /^Olá, Joana! Recebemos o seu contato pelo formulário do Escritório Meta\./);

  // busca pela API (sem URL pública): formulários da página → leads novos
  r = await req('POST', '/api/meta/leads/buscar', { cookie: dona, corpo: {} });
  assert.deepEqual([r.dados.formularios, r.dados.novos], [1, 1], JSON.stringify(r.dados));
  assert.ok(chamadas.some((c) => c.caminho.endsWith('/F1/leads') && JSON.parse(c.params.filtering)[0].field === 'time_created'));
  r = await req('POST', '/api/meta/leads/buscar', { cookie: dona, corpo: {} });
  assert.deepEqual([r.dados.novos, r.dados.ja_tinha], [0, 1]);

  // Direct do Instagram: conversa com canal instagram, nome pela API, lead "instagram", aviso automático pela página
  const enviadasAntes = chamadas.filter((c) => c.caminho.endsWith(`/${PAGINA}/messages`)).length;
  const evIg = JSON.stringify({ object: 'instagram', entry: [{ id: IG, time: 1, messaging: [
    { sender: { id: '5555' }, recipient: { id: IG }, timestamp: 1, message: { mid: 'mIG1', text: 'Oi, vi o anúncio. Vocês fazem revisão de aposentadoria?' } },
    { sender: { id: IG }, recipient: { id: '5555' }, timestamp: 2, message: { mid: 'mIG0', text: 'eco', is_echo: true } },
  ] }] });
  assert.equal((await req('POST', caminhoWh, { cru: evIg, cabecalhos: { 'X-Hub-Signature-256': assinar(evIg) } })).status, 200);
  let convIg;
  assert.ok(await esperar(async () => { convIg = (await req('GET', '/api/whatsapp/inbox', { cookie: dona })).dados.conversas.find((c) => c.canal === 'instagram'); return !!convIg; }));
  assert.equal(convIg.nome, 'Maria do Instagram');
  const enviadasIg = chamadas.filter((c) => c.caminho.endsWith(`/${PAGINA}/messages`));
  assert.equal(enviadasIg.length, enviadasAntes + 1, 'aviso automático saiu pela página (o eco foi ignorado)');
  assert.deepEqual([enviadasIg.at(-1).corpo.recipient.id, enviadasIg.at(-1).auth, enviadasIg.at(-1).corpo.messaging_type], ['5555', TOKEN_PAGINA, 'RESPONSE']);
  leads = (await req('GET', '/api/leads', { cookie: dona })).dados.leads;
  assert.ok(leads.some((l) => l.origem === 'instagram' && l.nome === 'Maria do Instagram'));
  // mesma mensagem de novo (reenvio da Meta): não duplica
  await req('POST', caminhoWh, { cru: evIg, cabecalhos: { 'X-Hub-Signature-256': assinar(evIg) } });
  const det = (await req('GET', `/api/whatsapp/inbox/${convIg.id}`, { cookie: dona })).dados;
  assert.equal(det.mensagens.filter((x) => x.direcao === 'entrada').length, 1);
  // a equipe responde pela caixa: sai pela página, assinada
  r = await req('POST', `/api/whatsapp/conversas/${convIg.id}/responder`, { cookie: dona, corpo: { texto: 'Fazemos sim. Pode me contar o seu caso?' } });
  assert.equal(r.status, 201, JSON.stringify(r.dados));
  assert.equal(chamadas.at(-1).corpo.message.text, '*Ana:* Fazemos sim. Pode me contar o seu caso?');
  assert.ok(r.dados.mensagem.wa_id, 'id da mensagem da Meta guardado');

  // resultado das campanhas: gasto e leads da Meta + leads do Rito e quem virou cliente
  const vira = await req('POST', `/api/leads/${l1.id}/cliente`, { cookie: dona, corpo: {} });
  assert.ok([200, 201].includes(vira.status), JSON.stringify(vira.dados));
  assert.equal((await req('GET', '/api/meta/campanhas', { cookie: beto })).status, 403);
  r = await req('GET', '/api/meta/campanhas?dias=30', { cookie: dona });
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  const c777 = r.dados.campanhas.find((x) => x.campanha_id === '777');
  assert.deepEqual([c777.gasto, c777.leads_meta, c777.leads_rito, c777.clientes, c777.custo_por_lead, c777.custo_por_cliente], [300, 3, 2, 1, 100, 300]);
  const c888 = r.dados.campanhas.find((x) => x.campanha_id === '888');
  assert.deepEqual([c888.gasto, c888.leads_rito, c888.custo_por_cliente], [100.5, 0, null]);
  assert.equal(r.dados.total.gasto, 400.5);

  // token inválido vira mensagem clara
  await req('PUT', '/api/meta', { cookie: dona, corpo: { token: 'outro-token-invalido' } });
  r = await req('POST', '/api/meta/testar', { cookie: dona, corpo: {} });
  assert.match(r.dados.erros[0], /token da Meta venceu ou foi revogado/);
});

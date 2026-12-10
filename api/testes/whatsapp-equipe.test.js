// WhatsApp da equipe (migração 036), como na GPI: um número para todos, mensagem assinada com o nome de quem
// respondeu, puxar a conversa para si (e soltar) e respostas rápidas (do escritório e pessoais, com variáveis).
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
    headers: { ...(corpo !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
    body: corpo !== undefined ? JSON.stringify(corpo) : undefined,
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

test('variáveis da resposta rápida', async () => {
  const { preencherResposta } = await import('../src/rotas-atendimento-whatsapp.js');
  assert.equal(preencherResposta('Olá, {nome}! Aqui é {atendente}, do {escritorio}.', { contato: 'Maria da Silva', atendente: 'Ana Souza', escritorio: 'Escritório X' }),
    'Olá, Maria! Aqui é Ana, do Escritório X.');
  assert.equal(preencherResposta('Olá {NOME}, tudo bem?', {}), 'Olá, tudo bem?', 'sem contato, a variável some sem deixar espaço sobrando');
  assert.equal(preencherResposta('{cliente} · {outra}', { contato: 'João Lima' }), 'João Lima · {outra}', 'variável desconhecida fica como está');
});

test('equipe no mesmo número: assinatura, puxar/soltar conversa e respostas rápidas', async () => {
  const cad = await req('POST', '/api/auth/cadastro', { corpo: { escritorio: 'Escritório Equipe', nome: 'Dora Dona', email: 'dora@equipe.test', senha: 'SenhaForte123' } });
  assert.equal(cad.status, 201);
  const dona = cad.cookie;
  const nova = await req('POST', '/api/equipe', { cookie: dona, corpo: { nome: 'Sara Secretária', email: 'sara@equipe.test', papel: 'secretaria' } });
  assert.equal(nova.status, 201, JSON.stringify(nova.dados));
  const sara = (await req('POST', '/api/auth/entrar', { corpo: { email: 'sara@equipe.test', senha: nova.dados.senha_provisoria } })).cookie;

  // cliente escreve (simulador) e a dona responde: sai assinado e a conversa fica com ela
  let r = await req('POST', '/api/whatsapp/inbox/simular', { cookie: dona, corpo: { numero: '11955554444', nome: 'Paulo Cliente', texto: 'Bom dia, preciso de ajuda' } });
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  const convId = r.dados.conversa.id;
  r = await req('POST', `/api/whatsapp/conversas/${convId}/responder`, { cookie: dona, corpo: { texto: 'Bom dia! Já vejo isso.' } });
  assert.equal(r.status, 201, JSON.stringify(r.dados));
  assert.equal(r.dados.mensagem.texto, '*Dora:* Bom dia! Já vejo isso.');
  let det = (await req('GET', `/api/whatsapp/inbox/${convId}`, { cookie: dona })).dados;
  assert.equal(det.conversa.responsavel_id, det.mensagens.find((x) => x.autor === 'equipe').usuario_id, 'quem respondeu primeiro fica com a conversa');

  // a secretária puxa para si: tira da dona, pausa o assistente e deixa nota interna
  r = await req('POST', `/api/whatsapp/inbox/${convId}/puxar`, { cookie: sara, corpo: {} });
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  assert.equal(r.dados.conversa.responsavel_nome, 'Sara Secretária');
  assert.equal(r.dados.conversa.ia_pausada, true);
  assert.equal((await req('POST', `/api/whatsapp/inbox/${convId}/puxar`, { cookie: sara, corpo: {} })).status, 409, 'já está com ela');
  det = (await req('GET', `/api/whatsapp/inbox/${convId}`, { cookie: sara })).dados;
  assert.match(det.notas.at(-1).texto, /Sara Secretária puxou a conversa \(estava com Dora Dona\)/);
  r = await req('POST', `/api/whatsapp/conversas/${convId}/responder`, { cookie: sara, corpo: { texto: 'Oi, Paulo!' } });
  assert.equal(r.dados.mensagem.texto, '*Sara:* Oi, Paulo!');

  // entregar a outra pessoa é só da dona; cada um solta a própria
  const inbox = (await req('GET', '/api/whatsapp/inbox', { cookie: dona })).dados;
  const idDona = inbox.eu.id;
  assert.equal((await req('PATCH', `/api/whatsapp/inbox/${convId}`, { cookie: sara, corpo: { responsavel_id: idDona } })).status, 403);
  assert.equal((await req('PATCH', `/api/whatsapp/inbox/${convId}`, { cookie: dona, corpo: { responsavel_id: idDona } })).status, 200);
  assert.equal((await req('POST', `/api/whatsapp/inbox/${convId}/soltar`, { cookie: sara, corpo: {} })).status, 403, 'não está com ela');
  r = await req('POST', `/api/whatsapp/inbox/${convId}/soltar`, { cookie: dona, corpo: {} });
  assert.equal(r.status, 200);
  assert.equal(r.dados.conversa.responsavel_id, null);

  // assinatura desligada pela dona
  assert.equal((await req('PATCH', '/api/whatsapp/equipe', { cookie: sara, corpo: { assinar_equipe: false } })).status, 403);
  assert.equal((await req('PATCH', '/api/whatsapp/equipe', { cookie: dona, corpo: { assinar_equipe: false } })).status, 200);
  r = await req('POST', `/api/whatsapp/conversas/${convId}/responder`, { cookie: sara, corpo: { texto: 'Sem assinatura.' } });
  assert.equal(r.dados.mensagem.texto, 'Sem assinatura.');
  await req('PATCH', '/api/whatsapp/equipe', { cookie: dona, corpo: { assinar_equipe: true } });

  // respostas rápidas: do escritório (só a dona cria/edita) e pessoais (só a dona delas vê)
  assert.equal((await req('POST', '/api/whatsapp/respostas', { cookie: sara, corpo: { do_escritorio: true, titulo: 'X', texto: 'Y' } })).status, 403);
  r = await req('POST', '/api/whatsapp/respostas', { cookie: dona, corpo: { do_escritorio: true, titulo: 'Saudação', categoria: 'Início', atalho: '/Ola', texto: 'Olá, {nome}! Aqui é {atendente}, do {escritorio}.' } });
  assert.equal(r.status, 201, JSON.stringify(r.dados));
  assert.equal(r.dados.resposta.atalho, 'ola');
  const saudacao = r.dados.resposta.id;
  assert.equal((await req('POST', '/api/whatsapp/respostas', { cookie: dona, corpo: { do_escritorio: true, titulo: 'Outra', atalho: 'ola', texto: 'z' } })).status, 409, 'atalho repetido');
  assert.equal((await req('POST', '/api/whatsapp/respostas', { cookie: dona, corpo: { titulo: 'Ruim', atalho: 'com espaço', texto: 'z' } })).status, 400);
  r = await req('POST', '/api/whatsapp/respostas', { cookie: sara, corpo: { titulo: 'Documentos', atalho: 'docs', texto: 'Pode mandar foto do RG e do comprovante de residência?' } });
  assert.equal(r.status, 201);
  const pessoal = r.dados.resposta.id;
  // mesmo atalho de uma pessoal e de uma do escritório não colidem entre pessoas diferentes
  assert.equal((await req('POST', '/api/whatsapp/respostas', { cookie: dona, corpo: { titulo: 'Docs da Dora', atalho: 'docs', texto: 'outro texto' } })).status, 201);

  const daSara = (await req('GET', '/api/whatsapp/respostas', { cookie: sara })).dados.respostas.map((x) => x.titulo);
  const daDona = (await req('GET', '/api/whatsapp/respostas', { cookie: dona })).dados.respostas.map((x) => x.titulo);
  assert.deepEqual(daSara.sort(), ['Documentos', 'Saudação']);
  assert.equal(daDona.includes('Documentos'), false, 'pessoal da Sara não aparece para a dona');
  assert.equal((await req('PATCH', `/api/whatsapp/respostas/${saudacao}`, { cookie: sara, corpo: { texto: 'mudei' } })).status, 403);
  assert.equal((await req('DELETE', `/api/whatsapp/respostas/${pessoal}`, { cookie: dona, corpo: {} })).status, 404, 'a dona nem enxerga a pessoal da Sara');

  r = await req('POST', `/api/whatsapp/respostas/${saudacao}/usar`, { cookie: sara, corpo: { conversa_id: convId } });
  assert.equal(r.dados.texto, 'Olá, Paulo! Aqui é Sara, do Escritório Equipe.');
  const usada = (await req('GET', '/api/whatsapp/respostas', { cookie: sara })).dados.respostas.find((x) => x.id === saudacao);
  assert.equal(usada.usos, 1);
  r = await req('PATCH', `/api/whatsapp/respostas/${pessoal}`, { cookie: sara, corpo: { atalho: null, categoria: 'Documentos' } });
  assert.deepEqual([r.status, r.dados.resposta.atalho, r.dados.resposta.categoria], [200, null, 'Documentos']);
  assert.equal((await req('DELETE', `/api/whatsapp/respostas/${pessoal}`, { cookie: sara, corpo: {} })).status, 200);
});

test('mídia na conversa: imagem com legenda assinada, voz do navegador vira OGG, documento baixa, tipo e tamanho conferidos', async () => {
  const os = await import('node:os');
  const fs = await import('node:fs');
  process.env.WA_MIDIA_PASTA = fs.mkdtempSync(path.join(os.tmpdir(), 'rito-midia-'));
  const cad = await req('POST', '/api/auth/cadastro', { corpo: { escritorio: 'Escritório Mídia', nome: 'Mara Dona', email: 'mara@midia.test', senha: 'SenhaForte123' } });
  const dona = cad.cookie;
  let r = await req('POST', '/api/whatsapp/inbox/simular', { cookie: dona, corpo: { numero: '11955550000', nome: 'Caio', texto: 'oi' } });
  const convId = r.dados.conversa.id;
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('dados-da-imagem')]);

  r = await req('POST', `/api/whatsapp/conversas/${convId}/midia`, { cookie: dona, corpo: { arquivo_base64: `data:image/png;base64,${png.toString('base64')}`, nome: 'print.png', legenda: 'Segue o comprovante' } });
  assert.equal(r.status, 201, JSON.stringify(r.dados));
  assert.equal(r.dados.mensagem.texto, '*Mara:* Segue o comprovante');
  assert.deepEqual([r.dados.mensagem.midia.tipo, r.dados.mensagem.midia.mime], ['imagem', 'image/png']);
  const midiaId = r.dados.mensagem.midia.id;
  const arq = await fetch(`${base}/api/whatsapp/midias/${midiaId}`, { headers: { Cookie: dona } });
  assert.equal(arq.status, 200);
  assert.equal(arq.headers.get('content-type'), 'image/png');
  assert.match(arq.headers.get('content-disposition'), /^inline/);
  assert.equal(arq.headers.get('x-content-type-options'), 'nosniff');
  assert.deepEqual(Buffer.from(await arq.arrayBuffer()), png);
  // em partes (Range): o player pula para o meio sem baixar tudo
  const parte = await fetch(`${base}/api/whatsapp/midias/${midiaId}`, { headers: { Cookie: dona, Range: 'bytes=1-3' } });
  assert.equal(parte.status, 206);
  assert.equal(parte.headers.get('content-range'), `bytes 1-3/${png.length}`);
  assert.equal(Buffer.from(await parte.arrayBuffer()).toString('latin1'), 'PNG');
  assert.equal((await fetch(`${base}/api/whatsapp/midias/${midiaId}`, { headers: { Cookie: dona, Range: `bytes=${png.length + 5}-` } })).status, 416);

  // voz gravada no navegador (WebM/Opus) é guardada e enviada como OGG/Opus
  const vint = (n) => Buffer.from([0x80 | n]);
  const el = (id, d) => Buffer.concat([Buffer.from(id), vint(d.length), d]);
  const head = Buffer.alloc(19); head.write('OpusHead', 0, 'latin1'); head[8] = 1; head[9] = 1; head.writeUInt32LE(48000, 12);
  const webm = Buffer.concat([el([0x1a, 0x45, 0xdf, 0xa3], Buffer.from('webm')), Buffer.from([0x18, 0x53, 0x80, 0x67, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]),
    el([0x16, 0x54, 0xae, 0x6b], el([0xae], Buffer.concat([el([0xd7], Buffer.from([1])), el([0x86], Buffer.from('A_OPUS')), el([0x63, 0xa2], head)]))),
    Buffer.from([0x1f, 0x43, 0xb6, 0x75, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]), el([0xa3], Buffer.from([0x81, 0, 0, 0x80, 0xfc, 1, 2]))]);
  r = await req('POST', `/api/whatsapp/conversas/${convId}/midia`, { cookie: dona, corpo: { arquivo_base64: webm.toString('base64'), nome: 'voz.webm', voz: true, legenda: 'ignorada' } });
  assert.equal(r.status, 201, JSON.stringify(r.dados));
  assert.deepEqual([r.dados.mensagem.texto, r.dados.mensagem.midia.mime, r.dados.mensagem.midia.voz, r.dados.mensagem.midia.nome], ['[áudio]', 'audio/ogg; codecs=opus', true, 'voz.ogg']);

  // documento: baixa (nunca abre no navegador)
  r = await req('POST', `/api/whatsapp/conversas/${convId}/midia`, { cookie: dona, corpo: { arquivo_base64: Buffer.from('%PDF-1.7 contrato').toString('base64'), nome: 'contrato.pdf' } });
  assert.equal(r.dados.mensagem.texto, '[documento] contrato.pdf');
  const pdf = await fetch(`${base}/api/whatsapp/midias/${r.dados.mensagem.midia.id}`, { headers: { Cookie: dona } });
  assert.match(pdf.headers.get('content-disposition'), /^attachment/);

  // recusas: SVG/HTML, imagem grande demais, conversa de outro escritório
  assert.equal((await req('POST', `/api/whatsapp/conversas/${convId}/midia`, { cookie: dona, corpo: { arquivo_base64: Buffer.from('<svg onload=x>').toString('base64'), nome: 'a.svg' } })).status, 400);
  const grande = Buffer.concat([png, Buffer.alloc(5 * 1024 * 1024)]);
  assert.equal((await req('POST', `/api/whatsapp/conversas/${convId}/midia`, { cookie: dona, corpo: { arquivo_base64: grande.toString('base64'), nome: 'g.png' } })).status, 413);
  const outro = (await req('POST', '/api/auth/cadastro', { corpo: { escritorio: 'Outro', nome: 'Oto Dono', email: 'oto@midia.test', senha: 'SenhaForte123' } })).cookie;
  assert.equal((await fetch(`${base}/api/whatsapp/midias/${midiaId}`, { headers: { Cookie: outro } })).status, 404, 'RLS');
  assert.equal((await req('POST', `/api/whatsapp/conversas/${convId}/midia`, { cookie: outro, corpo: { arquivo_base64: png.toString('base64'), nome: 'x.png' } })).status, 404);

  // a conversa mostra a mídia
  const det = (await req('GET', `/api/whatsapp/inbox/${convId}`, { cookie: dona })).dados;
  assert.deepEqual(det.mensagens.filter((m) => m.midia).map((m) => m.midia.tipo), ['imagem', 'audio', 'documento']);
});

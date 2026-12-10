// Leitura dos autos (src/autos.js): PDF e HTML viram texto por página no servidor, cabeçalho/rodapé/carimbo repetidos
// saem, os trechos mais ligados à pergunta vão à IA e a resposta precisa citar [n] sem inventar número. No fim, o caminho
// inteiro com um PJe simulado (MNI por HTTPS, documento em MTOM) e um Ollama simulado. Tudo fictício.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { RESPOSTA_MNI } from './amostras/mni/resposta-mni.js';
import { gerarCertificado } from './amostras/mni/certificado-em-memoria.js';
import { montarPdf } from './amostras/pdf-simples.js';

const AQUI = path.dirname(fileURLToPath(import.meta.url));

const CABECALHO = 'PODER JUDICIARIO - JUSTICA FEDERAL EXEMPLO';
const RODAPE = 'Assinado eletronicamente por: JUIZA EXEMPLO - 07/12/2026 10:00:00';
const SENTENCA = montarPdf([
  [CABECALHO, 'SENTENÇA', 'Trata-se de ação de cobrança proposta pela parte autora contra a empresa ré.', RODAPE],
  [CABECALHO, 'A ré foi citada e apresentou contestação alegando pagamento parcial.', 'O laudo pericial confirmou a dívida.', RODAPE],
  [CABECALHO, 'Ante o exposto, JULGO PROCEDENTE o pedido e condeno a ré ao pagamento de R$ 15.000,00,', 'com correção monetária e juros de mora.', RODAPE],
]);

test('PDF vira texto por página, sem o cabeçalho e o carimbo de assinatura que se repetem', async () => {
  const { converterDocumento } = await import('../src/autos.js');
  const paginas = await converterDocumento(SENTENCA, 'application/pdf');
  assert.equal(paginas.length, 3);
  assert.match(paginas[0], /SENTENÇA/);
  assert.match(paginas[2], /condeno a ré ao pagamento de R\$ 15\.000,00/);
  for (const p of paginas) {
    assert.doesNotMatch(p, /PODER JUDICIARIO/, 'cabeçalho repetido sai');
    assert.doesNotMatch(p, /Assinado eletronicamente/, 'carimbo sai');
  }
  // escaneado (sem texto) e formato sem texto
  const vazio = await converterDocumento(montarPdf([[], []]), 'application/pdf');
  assert.ok(vazio.every((p) => !p.trim()));
  assert.equal(await converterDocumento(Buffer.from([0xff, 0xd8, 0xff]), 'image/jpeg'), null);
  await assert.rejects(converterDocumento(Buffer.from('%PDF-1.4 quebrado'), 'application/pdf'), /PDF inválido/);
});

test('HTML do editor do PJe vira texto, com entidades', async () => {
  const { converterDocumento } = await import('../src/autos.js');
  const [t] = await converterDocumento(Buffer.from('<html><head><style>p{}</style></head><body><p>Contesta&ccedil;&atilde;o</p><p>Art. 5&ordm;, &sect; 1&#186; &amp; mais</p><script>x()</script></body></html>'), 'text/html');
  assert.match(t, /Contestação\nArt\. 5º, § 1º & mais/);
  assert.doesNotMatch(t, /x\(\)|p\{\}/);
});

test('trechos guardam peça e página; a busca acha o trecho que responde', async () => {
  const { converterDocumento, partirEmTrechos, escolherTrechos, documentosProvaveis } = await import('../src/autos.js');
  const doc = { id_documento: '9', descricao: 'Sentença', tipo: 'Sentença', data_hora: '2026-12-07T10:00:00Z' };
  const trechos = partirEmTrechos(doc, await converterDocumento(SENTENCA, 'application/pdf'));
  assert.ok(trechos.every((t) => t.descricao === 'Sentença' && t.pagina >= 1));
  const [primeiro] = escolherTrechos(trechos, 'Qual o valor da condenação?');
  assert.equal(primeiro.pagina, 3);
  assert.deepEqual(escolherTrechos(trechos, 'xilofone marciano'), []);
  // trecho longo é partido sem perder texto útil
  const longo = partirEmTrechos(doc, ['linha de texto do processo '.repeat(300)]);
  assert.ok(longo.length >= 4 && longo.every((t) => t.texto.length <= 1400));
  // sem escolha do advogado: documentos cujo nome casa com a pergunta e decisões primeiro
  const lista = [
    { id_documento: '1', tipo: 'Procuração', descricao: 'Procuração', data_hora: '2026-01-01' },
    { id_documento: '2', tipo: 'Sentença', descricao: 'Sentença', data_hora: '2026-10-01' },
    { id_documento: '3', tipo: 'Laudo', descricao: 'Laudo pericial', data_hora: '2026-05-01' },
  ];
  assert.deepEqual(documentosProvaveis(lista, 'o que disse o laudo pericial?', 2).map((d) => d.id_documento), ['3', '2']);
});

test('IA: só vale resposta que cita os trechos e não inventa número', async () => {
  const { responderComIa } = await import('../src/autos.js');
  const trechos = [
    { descricao: 'Sentença', data: '2026-12-07', pagina: 3, texto: 'condeno a ré ao pagamento de R$ 15.000,00, com correção monetária' },
    { descricao: 'Contestação', data: '2026-05-01', pagina: 2, texto: 'alega pagamento parcial' },
  ];
  const cfg = { provedor: 'ollama', modelo: 'qwen3:4b', url: 'http://ollama.local', tempoMs: 5000 };
  const com = (conteudo) => async () => new Response(JSON.stringify({ message: { role: 'assistant', content: conteudo } }), { status: 200 });
  const enviado = [];
  const espiao = async (_url, op) => { enviado.push(JSON.parse(op.body)); return com('A sentença condenou a ré a pagar R$ 15.000,00 [1]. A ré alegou pagamento parcial [2][7].')(); };
  let r = await responderComIa('Qual o valor da condenação?', trechos, { fetchFn: espiao, cfg });
  assert.equal(r.texto, 'A sentença condenou a ré a pagar R$ 15.000,00 [1]. A ré alegou pagamento parcial [2].', 'citação [7] não existe e some');
  assert.deepEqual(r.citacoes, [1, 2]);
  assert.match(enviado[0].messages.at(-1).content, /\[1\] Sentença \(2026-12-07\), pág\. 3:\ncondeno/);
  r = await responderComIa('Qual o valor?', trechos, { fetchFn: com('A condenação foi de R$ 20.000,00 [1].'), cfg });
  assert.equal(r.texto, null, 'número inventado: descarta');
  assert.match(r.aviso, /descartada/);
  r = await responderComIa('Qual o valor?', trechos, { fetchFn: com('A condenação foi alta.'), cfg });
  assert.equal(r.texto, null, 'sem citar os autos: descarta');
  r = await responderComIa('Houve recurso?', trechos, { fetchFn: com('Não encontrei isso nos trechos lidos.'), cfg });
  assert.equal(r.texto, 'Não encontrei isso nos trechos lidos.');
  r = await responderComIa('Qual o valor?', trechos, { cfg: { provedor: 'nenhum' } });
  assert.equal(r.texto, null);
  assert.match(r.aviso, /desligada/);
});

// ---------- caminho inteiro ----------
let pglite, socket, servidor, base, fecharBanco, pje, ollama;
const ia = { resposta: 'A sentença condenou a ré a pagar R$ 15.000,00 [1].', pedidos: [] };
const mniPedidos = [];

before(async () => {
  const tribunal = gerarCertificado({ cn: 'PJe simulado', dns: ['localhost'], ips: ['127.0.0.1'] });
  pje = https.createServer({ key: tribunal.chavePem, cert: tribunal.certPem }, (req, res) => {
    let corpo = '';
    req.on('data', (p) => { corpo += p; });
    req.on('end', () => {
      const campo = (n) => (corpo.match(new RegExp(`<tip:${n}>([^<]*)</tip:${n}>`)) || [])[1];
      mniPedidos.push({ documento: campo('documento') || null });
      // a lista traz a sentença (1003) além da petição e da procuração da amostra
      const xml = RESPOSTA_MNI(campo('numeroProcesso')).replace('</processo>',
        '<ns2:documento idDocumento="1003" tipoDocumento="9" descricao="Sentença" dataHora="20261207100000" mimetype="application/pdf" nivelSigilo="0"/></processo>');
      if (campo('documento') === '1003') {
        const b = 'fronteira-mni';
        const comConteudo = xml.replace('descricao="Sentença" dataHora="20261207100000" mimetype="application/pdf" nivelSigilo="0"/>',
          'descricao="Sentença" dataHora="20261207100000" mimetype="application/pdf" nivelSigilo="0"><ns2:conteudo><xop:Include xmlns:xop="http://www.w3.org/2004/08/xop/include" href="cid:doc-1003"/></ns2:conteudo></ns2:documento>');
        res.writeHead(200, { 'Content-Type': `multipart/related; type="application/xop+xml"; boundary="${b}"` });
        return res.end(Buffer.concat([Buffer.from(`--${b}\r\nContent-Type: application/xop+xml\r\nContent-ID: <raiz>\r\n\r\n${comConteudo}\r\n--${b}\r\nContent-ID: <doc-1003>\r\n\r\n`), SENTENCA, Buffer.from(`\r\n--${b}--\r\n`)]));
      }
      res.writeHead(200, { 'Content-Type': 'text/xml; charset=utf-8' });
      res.end(xml);
    });
  });
  await new Promise((ok) => pje.listen(0, '127.0.0.1', ok));
  ollama = http.createServer((req, res) => {
    let c = '';
    req.on('data', (p) => { c += p; });
    req.on('end', () => {
      ia.pedidos.push(JSON.parse(c).messages.at(-1).content);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ message: { role: 'assistant', content: ia.resposta } }));
    });
  });
  await new Promise((ok) => ollama.listen(0, '127.0.0.1', ok));

  pglite = new PGlite();
  await pglite.exec('CREATE ROLE rito_app NOLOGIN');
  socket = new PGLiteSocketServer({ db: pglite, port: 0, host: '127.0.0.1' });
  await socket.start();
  const porta = socket.server?.address?.().port ?? Number(socket.getServerConn().split(':').pop());
  Object.assign(process.env, {
    CADASTRO_ABERTO: '1', // os testes criam vários escritórios (sem a variável, só a primeira conta)
    DATABASE_URL: `postgres://postgres@127.0.0.1:${porta}/postgres?sslmode=disable`,
    DB_PAPEL: 'rito_app', PG_MAX_CONEXOES: '1', MONITOR: '0', WHATSAPP_PROVEDOR: 'simulador',
    IA_PROVEDOR: 'ollama', OLLAMA_URL: `http://127.0.0.1:${ollama.address().port}`,
    RITO_CHAVE_SEGREDOS: 'chave-mestra-de-teste-com-mais-de-32-caracteres-seguros',
    DATAJUD_URL: 'http://127.0.0.1:9', DATAJUD_API_KEY: 'chave-de-teste', DATAJUD_INTERVALO_MS: '0', DATAJUD_ESPERA_MS: '0',
    MNI_PERMITIR_TESTE: '1', MNI_CA_TESTE: tribunal.certPem,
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
  for (const s of [servidor, pje, ollama]) if (s) await new Promise((ok) => s.close(ok));
  if (fecharBanco) await fecharBanco();
  if (socket) await socket.stop();
  if (pglite) await pglite.close();
});

async function req(metodo, caminho, { corpo, cookie } = {}) {
  const res = await fetch(`${base}${caminho}`, {
    method: metodo,
    headers: { ...(corpo !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
    body: corpo !== undefined ? JSON.stringify(corpo) : undefined,
  });
  const setCookie = res.headers.get('set-cookie');
  return { status: res.status, dados: await res.json().catch(() => null), cookie: setCookie ? setCookie.split(';')[0] : cookie };
}

test('perguntar aos autos: baixa pelo MNI, lê o PDF, responde citando peça e página, sem guardar o documento', async () => {
  const cad = await req('POST', '/api/auth/cadastro', { corpo: { escritorio: 'Escritório Autos', nome: 'Dra. Ana Autos', email: 'ana@autos.test', senha: 'SenhaForte123' } });
  assert.equal(cad.status, 201, JSON.stringify(cad.dados));
  const dona = cad.cookie;
  const nova = await req('POST', '/api/equipe', { cookie: dona, corpo: { nome: 'Sofia Secretária', email: 'sofia@autos.test', papel: 'secretaria' } });
  const sec = (await req('POST', '/api/auth/entrar', { corpo: { email: 'sofia@autos.test', senha: nova.dados.senha_provisoria } })).cookie;
  const pr = await req('POST', '/api/processos', { cookie: dona, corpo: { numero_cnj: '0000832-35.2018.4.01.3202' } });
  assert.equal(pr.status, 201, JSON.stringify(pr.dados));
  const id = pr.dados.processo.id;
  const perguntar = (corpo, cookie = dona) => req('POST', `/api/processos/${id}/autos/perguntar`, { cookie, corpo });

  assert.equal((await perguntar({ pergunta: 'Qual o valor da condenação?' }, sec)).status, 403, 'secretaria não lê os autos');
  assert.equal((await perguntar({ pergunta: 'oi' })).status, 400);
  let r = await perguntar({ pergunta: 'Qual o valor da condenação?' });
  assert.equal(r.status, 409, 'sem a lista de documentos ainda');
  assert.match(r.dados.erro, /consulte o processo pelo MNI/);

  const endpoint = `https://127.0.0.1:${pje.address().port}/pje/intercomunicacao`;
  r = await req('POST', '/api/mni/credenciais', { cookie: dona, corpo: { tribunal: 'trf1', endpoint, cpf: '52998224725', senha: 'senha-pje' } });
  assert.equal(r.status, 201, JSON.stringify(r.dados));
  r = await req('POST', `/api/processos/${id}/mni`, { cookie: dona, corpo: {} });
  assert.equal(r.status, 200, JSON.stringify(r.dados));

  r = await perguntar({ pergunta: 'Qual o valor da condenação na sentença?' });
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  assert.equal(r.dados.resposta, 'A sentença condenou a ré a pagar R$ 15.000,00 [1].');
  assert.deepEqual(r.dados.citacoes, [1]);
  assert.equal(r.dados.trechos[0].descricao, 'Sentença');
  assert.equal(r.dados.trechos[0].pagina, 3);
  const lido = r.dados.documentos.find((d) => d.id_documento === '1003');
  assert.deepEqual([lido.situacao, lido.paginas], ['lido', 3]);
  // à IA vão só trechos, sem o cabeçalho e o carimbo
  assert.match(ia.pedidos.at(-1), /\[1\] Sentença \(2026-12-07\), pág\. 3:/);
  assert.doesNotMatch(ia.pedidos.at(-1), /Assinado eletronicamente|PODER JUDICIARIO/);
  // a petição de exemplo (conteúdo fictício que não é PDF de verdade) só deu erro de leitura, sem derrubar a resposta
  assert.ok(r.dados.documentos.some((d) => d.situacao === 'erro' || d.situacao === 'lido'));

  // segunda pergunta sobre o mesmo documento: vem da memória, sem baixar de novo
  const baixadosAntes = mniPedidos.filter((x) => x.documento).length;
  ia.resposta = 'Não encontrei isso nos trechos lidos.';
  r = await perguntar({ pergunta: 'O laudo pericial confirmou a dívida?', documentos: ['1003'] });
  assert.equal(r.status, 200);
  assert.equal(mniPedidos.filter((x) => x.documento).length, baixadosAntes, 'não baixou de novo');
  assert.equal(r.dados.resposta, 'Não encontrei isso nos trechos lidos.');
  assert.equal(r.dados.trechos[0].pagina, 2, 'o trecho do laudo vem para o advogado conferir');

  // a IA inventou um número: a resposta cai, os trechos ficam
  ia.resposta = 'Condenou em R$ 99.000,00 [1].';
  r = await perguntar({ pergunta: 'Qual o valor da condenação?', documentos: ['1003'] });
  assert.equal(r.dados.resposta, null);
  assert.match(r.dados.aviso, /descartada/);
  assert.ok(r.dados.trechos.length > 0);

  // o documento não é gravado no banco; o download fica no registro de acessos
  const acessos = (await req('GET', '/api/mni/acessos', { cookie: dona })).dados.acessos;
  assert.ok(acessos.some((a) => a.acao === 'documento' && a.id_documento === '1003' && a.ok));
  await pglite.exec('RESET ROLE');
  try {
    const colunas = (await pglite.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'processo_documentos'`)).rows.map((x) => x.column_name);
    assert.ok(!colunas.some((c) => /conteudo|texto/.test(c)), 'sem coluna com o conteúdo do documento');
  } finally {
    await pglite.exec('SET ROLE rito_app');
  }
});

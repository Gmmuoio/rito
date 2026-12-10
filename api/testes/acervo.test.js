// Acervo de jurisprudência do escritório (src/acervo.js, migração 040): classificação do ato, resultado lido do
// dispositivo, ementa do acórdão, CPF/CNPJ mascarados, busca por prefixo sem acento, importação pelo MNI (só decisões),
// pergunta com IA citando a decisão, isolamento entre escritórios e exclusão. PJe e Ollama simulados; tudo fictício.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { gerarCertificado } from './amostras/mni/certificado-em-memoria.js';
import { montarPdf } from './amostras/pdf-simples.js';

const AQUI = path.dirname(fileURLToPath(import.meta.url));

test('tipo do ato, resultado do dispositivo, ementa e máscara de CPF/CNPJ', async () => {
  const { tipoDoAto, resultadoDoDispositivo, ementaDoTexto, mascararDocumentos, consultaPorPrefixo } = await import('../src/acervo.js');
  assert.equal(tipoDoAto('Acórdão'), 'acordao');
  assert.equal(tipoDoAto('Sentença'), 'sentenca');
  assert.equal(tipoDoAto('Decisão interlocutória'), 'decisao');
  assert.equal(tipoDoAto('Despacho'), 'despacho');
  assert.equal(tipoDoAto('Petição inicial'), 'outro');
  const fim = (t) => `${'Relatório do caso. '.repeat(40)}${t}`;
  assert.equal(resultadoDoDispositivo(fim('Ante o exposto, JULGO PROCEDENTE o pedido.')), 'procedente');
  assert.equal(resultadoDoDispositivo(fim('Ante o exposto, julgo parcialmente procedentes os pedidos.')), 'parcialmente_procedente');
  assert.equal(resultadoDoDispositivo(fim('Isso posto, JULGO IMPROCEDENTE o pedido.')), 'improcedente');
  assert.equal(resultadoDoDispositivo(fim('Acordam os Desembargadores em negar provimento ao recurso.')), 'nao_provido');
  assert.equal(resultadoDoDispositivo(fim('Voto por dar parcial provimento à apelação.')), 'parcialmente_provido');
  assert.equal(resultadoDoDispositivo(fim('Pelo exposto, DOU PROVIMENTO ao recurso.')), 'provido');
  assert.equal(resultadoDoDispositivo(fim('Extingo o processo sem resolução do mérito.')), 'extinto');
  assert.equal(resultadoDoDispositivo(fim('Intimem-se.')), null);
  const ac = ementaDoTexto('PODER JUDICIÁRIO\nEMENTA: CONSUMIDOR. NEGATIVAÇÃO INDEVIDA. DANO MORAL IN RE IPSA. Recurso não provido.\nACÓRDÃO\nVistos...');
  assert.deepEqual(ac, { ementa: 'CONSUMIDOR. NEGATIVAÇÃO INDEVIDA. DANO MORAL IN RE IPSA. Recurso não provido.', fonte: 'documento' });
  const se = ementaDoTexto('Relatório.\nFundamentação.\nAnte o exposto, julgo procedente o pedido para condenar a ré.');
  assert.equal(se.fonte, 'dispositivo');
  assert.match(se.ementa, /^Ante o exposto, julgo procedente/);
  assert.equal(mascararDocumentos('autor CPF 529.982.247-25, ré CNPJ 11.222.333/0001-81, CPF nº 52998224725'),
    'autor CPF ***.***.***-**, ré CNPJ **.***.***/****-**, CPF nº ***********');
  assert.equal(consultaPorPrefixo('danos morais por negativação'), 'dano:* | morai:* | negati:*');
  assert.equal(consultaPorPrefixo('de a o'), null);
});

// ---------- caminho inteiro ----------
let pglite, socket, servidor, base, fecharBanco, pje, ollama;
const ia = { resposta: '', pedidos: [] };

const SENTENCA = montarPdf([
  ['SENTENÇA', 'Autor: PARTE EXEMPLO, CPF 529.982.247-25.', 'A ré inscreveu o nome do autor em cadastro de inadimplentes sem dívida.'],
  ['A negativação indevida gera dano moral presumido.', 'Ante o exposto, JULGO PROCEDENTE o pedido e condeno a ré a pagar R$ 8.000,00 por danos morais.'],
]);
const ACORDAO = Buffer.from(`<html><body><p>PODER JUDICIÁRIO</p><p>EMENTA: CONSUMIDOR. NEGATIVAÇÃO INDEVIDA. DANO MORAL CONFIGURADO. VALOR MANTIDO.</p>
<p>ACÓRDÃO</p><p>Vistos. A turma entendeu que o valor de R$ 8.000,00 é razoável para o dano moral.</p>
<p>Acordam os juízes em negar provimento ao recurso da ré.</p></body></html>`);
const DOCS = {
  1003: { descricao: 'Sentença', data: '20261001100000', mime: 'application/pdf', conteudo: SENTENCA },
  1004: { descricao: 'Acórdão', data: '20261201100000', mime: 'text/html', conteudo: ACORDAO },
};

function respostaMni(numero, comConteudo) {
  const doc = (id, d) => `<ns2:documento idDocumento="${id}" tipoDocumento="9" descricao="${d.descricao}" dataHora="${d.data}" mimetype="${d.mime}" nivelSigilo="0">${
    comConteudo === id ? `<ns2:conteudo><xop:Include xmlns:xop="http://www.w3.org/2004/08/xop/include" href="cid:doc-${id}"/></ns2:conteudo>` : ''}</ns2:documento>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body>
<ns4:consultarProcessoResposta xmlns:ns2="http://www.cnj.jus.br/intercomunicacao-2.2.2" xmlns:ns4="http://www.cnj.jus.br/servico-intercomunicacao-2.2.2/">
<sucesso>true</sucesso><mensagem>ok</mensagem><processo>
<ns2:dadosBasicos numero="${numero}" classeProcessual="436" codigoLocalidade="3202" competencia="28" nivelSigilo="0" dataAjuizamento="20180305103000">
  <ns2:polo polo="AT"><ns2:parte><ns2:pessoa nome="PARTE EXEMPLO" numeroDocumentoPrincipal="529.982.247-25" tipoPessoa="fisica"/></ns2:parte></ns2:polo>
  <ns2:valorCausa>1000.00</ns2:valorCausa>
  <ns2:orgaoJulgador codigoOrgao="3202" nomeOrgao="Juizado Especial Exemplo" instancia="ORIG" codigoMunicipioIBGE="1304203"/>
</ns2:dadosBasicos>
<ns2:documento idDocumento="1001" tipoDocumento="57" descricao="Petição inicial" dataHora="20180305103000" mimetype="application/pdf" nivelSigilo="0"/>
${Object.entries(DOCS).map(([id, d]) => doc(id, d)).join('\n')}
</processo></ns4:consultarProcessoResposta></soap:Body></soap:Envelope>`;
}

before(async () => {
  const tribunal = gerarCertificado({ cn: 'PJe simulado', dns: ['localhost'], ips: ['127.0.0.1'] });
  pje = https.createServer({ key: tribunal.chavePem, cert: tribunal.certPem }, (req, res) => {
    let corpo = '';
    req.on('data', (p) => { corpo += p; });
    req.on('end', () => {
      const campo = (n) => (corpo.match(new RegExp(`<tip:${n}>([^<]*)</tip:${n}>`)) || [])[1];
      const numero = campo('numeroProcesso');
      const id = campo('documento');
      if (id && DOCS[id]) {
        const b = 'fronteira-mni';
        res.writeHead(200, { 'Content-Type': `multipart/related; type="application/xop+xml"; boundary="${b}"` });
        return res.end(Buffer.concat([Buffer.from(`--${b}\r\nContent-Type: application/xop+xml\r\nContent-ID: <raiz>\r\n\r\n${respostaMni(numero, id)}\r\n--${b}\r\nContent-ID: <doc-${id}>\r\n\r\n`),
          DOCS[id].conteudo, Buffer.from(`\r\n--${b}--\r\n`)]));
      }
      res.writeHead(200, { 'Content-Type': 'text/xml; charset=utf-8' });
      res.end(respostaMni(numero));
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

test('acervo: importa as decisões dos processos, busca, pergunta com IA citando a decisão, isola escritórios', async () => {
  const cad = await req('POST', '/api/auth/cadastro', { corpo: { escritorio: 'Escritório Acervo', nome: 'Dra. Ana Acervo', email: 'ana@acervo.test', senha: 'SenhaForte123' } });
  assert.equal(cad.status, 201, JSON.stringify(cad.dados));
  const dona = cad.cookie;
  const nova = await req('POST', '/api/equipe', { cookie: dona, corpo: { nome: 'Sofia Secretária', email: 'sofia@acervo.test', papel: 'secretaria' } });
  const sec = (await req('POST', '/api/auth/entrar', { corpo: { email: 'sofia@acervo.test', senha: nova.dados.senha_provisoria } })).cookie;
  const pr = await req('POST', '/api/processos', { cookie: dona, corpo: { numero_cnj: '0000832-35.2018.4.01.3202' } });
  assert.equal(pr.status, 201, JSON.stringify(pr.dados));
  const processoId = pr.dados.processo.id;

  assert.equal((await req('GET', '/api/acervo', { cookie: sec })).status, 403, 'secretaria não vê o acervo');
  let r = await req('POST', '/api/acervo/importar', { cookie: dona, corpo: {} });
  assert.equal(r.status, 409, 'sem credencial do PJe');

  const endpoint = `https://127.0.0.1:${pje.address().port}/pje/intercomunicacao`;
  assert.equal((await req('POST', '/api/mni/credenciais', { cookie: dona, corpo: { tribunal: 'trf1', endpoint, cpf: '52998224725', senha: 'senha-pje' } })).status, 201);
  assert.equal((await req('POST', `/api/processos/${processoId}/mni`, { cookie: dona, corpo: {} })).status, 200);

  // petição não entra
  r = await req('POST', '/api/acervo', { cookie: dona, corpo: { processo_id: processoId, id_documento: '1001' } });
  assert.equal(r.status, 422);
  assert.match(r.dados.erro, /Só sentenças, acórdãos/);

  // importação em lote: só as duas decisões
  r = await req('POST', '/api/acervo/importar', { cookie: dona, corpo: { limite: 10 } });
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  assert.deepEqual([r.dados.importadas, r.dados.restantes, r.dados.erros.length], [2, 0, 0]);
  r = await req('POST', '/api/acervo/importar', { cookie: dona, corpo: {} });
  assert.equal(r.dados.importadas, 0, 'não importa de novo');

  // lista com resultado e ementa lidos sem IA
  let lista = (await req('GET', '/api/acervo', { cookie: dona })).dados;
  assert.equal(lista.total, 2);
  const acordao = lista.decisoes.find((d) => d.tipo === 'acordao');
  const sentenca = lista.decisoes.find((d) => d.tipo === 'sentenca');
  assert.deepEqual([acordao.resultado, acordao.ementa_fonte], ['nao_provido', 'documento']);
  assert.match(acordao.ementa, /^CONSUMIDOR\. NEGATIVAÇÃO INDEVIDA\. DANO MORAL CONFIGURADO/);
  assert.deepEqual([sentenca.resultado, sentenca.ementa_fonte, sentenca.paginas], ['procedente', 'dispositivo', 2]);
  assert.equal(acordao.numero_cnj, '0000832-35.2018.4.01.3202');
  assert.equal(acordao.processo_id, processoId);

  // texto inteiro por página, com CPF mascarado
  const inteira = (await req('GET', `/api/acervo/${sentenca.id}`, { cookie: dona })).dados.decisao;
  assert.equal(inteira.paginas_texto.length, 2);
  assert.match(inteira.paginas_texto[0], /CPF \*\*\*\.\*\*\*\.\*\*\*-\*\*/);
  assert.doesNotMatch(JSON.stringify(inteira), /529\.982\.247-25/);

  // busca sem acento e por prefixo: "negativacao" acha "negativação"; "danos morais" acha "dano moral"
  lista = (await req('GET', `/api/acervo?q=${encodeURIComponent('negativacao indevida danos morais')}`, { cookie: dona })).dados;
  assert.equal(lista.decisoes.length, 2);
  assert.ok(lista.decisoes.every((d) => d.destaque && /negativa/i.test(d.destaque)));
  lista = (await req('GET', `/api/acervo?q=usucapiao`, { cookie: dona })).dados;
  assert.equal(lista.decisoes.length, 0);
  lista = (await req('GET', '/api/acervo?tipo=acordao&resultado=nao_provido', { cookie: dona })).dados;
  assert.deepEqual(lista.decisoes.map((d) => d.id), [acordao.id]);

  // texto colado de outra fonte: entra, sem processo; repetido não duplica
  const colado = { titulo: 'Sentença de outra vara (referência)', tipo: 'sentenca', tribunal: 'tjsp', data: '2026-06-01',
    texto: 'Relatório. A autora, CPF 529.982.247-25, alega cobrança indevida. Ante o exposto, JULGO IMPROCEDENTE o pedido de dano moral por mera cobrança.' };
  r = await req('POST', '/api/acervo', { cookie: dona, corpo: colado });
  assert.equal(r.status, 201, JSON.stringify(r.dados));
  assert.deepEqual([r.dados.decisao.resultado, r.dados.decisao.processo_id, r.dados.decisao.fonte], ['improcedente', null, 'texto']);
  const coladaId = r.dados.decisao.id;
  r = await req('POST', '/api/acervo', { cookie: dona, corpo: colado });
  assert.deepEqual([r.status, r.dados.nova], [200, false]);
  // PDF enviado
  r = await req('POST', '/api/acervo', { cookie: dona, corpo: { titulo: 'Sentença em PDF', arquivo_base64: SENTENCA.toString('base64').replace(/A/, 'A'), mimetype: 'application/pdf' } });
  assert.equal(r.status, 200, 'o mesmo PDF da sentença importada já estava (mesmo texto)');

  // pergunta: a IA recebe os trechos com decisão, processo, tribunal e página; a resposta cita [n]
  ia.resposta = 'Sim: a sentença reconheceu dano moral presumido pela negativação indevida [1] e o acórdão manteve o valor de R$ 8.000,00 [2].';
  r = await req('POST', '/api/acervo/perguntar', { cookie: dona, corpo: { pergunta: 'Já reconhecemos dano moral por negativação indevida?' } });
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  assert.ok(r.dados.resposta, JSON.stringify(r.dados));
  assert.ok(r.dados.citacoes.length >= 1);
  assert.match(ia.pedidos.at(-1), /\[1\] .+ · 0000832-35\.2018\.4\.01\.3202 · TRF1 · 2026-\d\d-\d\d · pág\. \d/);
  assert.ok(r.dados.trechos.every((t) => t.titulo && t.pagina >= 1));
  ia.resposta = 'Sim, com condenação de R$ 50.000,00 [1].';
  r = await req('POST', '/api/acervo/perguntar', { cookie: dona, corpo: { pergunta: 'Qual valor de dano moral por negativação?' } });
  assert.equal(r.dados.resposta, null, 'número inventado: descarta');
  assert.ok(r.dados.trechos.length > 0, 'os trechos ficam para o advogado');

  // ementa por IA (sentença sem ementa própria)
  ia.resposta = 'CONSUMIDOR. NEGATIVAÇÃO INDEVIDA. DANO MORAL PRESUMIDO. Pedido procedente.';
  r = await req('POST', `/api/acervo/${sentenca.id}/ementa`, { cookie: dona, corpo: {} });
  assert.deepEqual([r.dados.decisao.ementa_fonte, r.dados.decisao.ementa], ['ia', ia.resposta]);
  ia.resposta = 'CONSUMIDOR. Condenação de R$ 99.999,00.';
  r = await req('POST', `/api/acervo/${sentenca.id}/ementa`, { cookie: dona, corpo: {} });
  assert.match(r.dados.aviso, /descartada/);

  // edição: resultado, temas e notas
  r = await req('PATCH', `/api/acervo/${coladaId}`, { cookie: dona, corpo: { temas: ['cobrança indevida', 'dano moral'], notas: 'boa para contestação', resultado: 'improcedente' } });
  assert.deepEqual(r.dados.decisao.temas, ['cobrança indevida', 'dano moral']);
  lista = (await req('GET', `/api/acervo?tema=${encodeURIComponent('dano moral')}`, { cookie: dona })).dados;
  assert.deepEqual(lista.decisoes.map((d) => d.id), [coladaId]);

  // no próprio banco (migração 042): a secretaria não lê o acervo, mesmo vendo os processos; a responsável lê
  const db = await import('../src/db.js');
  const contaId = cad.dados.conta.id;
  const comoSecretaria = await db.comConta(contaId, async () => [
    (await db.linhas('SELECT id FROM acervo_decisoes')).length, (await db.linhas('SELECT id FROM acervo_trechos')).length,
    (await db.linhas('SELECT id FROM processos')).length,
  ], { usuarioId: nova.dados.usuario.id, veTodos: true });
  assert.deepEqual(comoSecretaria.slice(0, 2), [0, 0], 'secretaria não lê decisões nem trechos no banco');
  assert.ok(comoSecretaria[2] > 0, 'mas continua vendo a lista de processos');
  const comoDona = await db.comConta(contaId, async () => (await db.linhas('SELECT id FROM acervo_decisoes')).length, { usuarioId: cad.dados.usuario.id, veTodos: true });
  assert.ok(comoDona > 0);

  // outro escritório não vê nada
  const outro = await req('POST', '/api/auth/cadastro', { corpo: { escritorio: 'Outro Escritório', nome: 'Dr. Beto', email: 'beto@outro.test', senha: 'SenhaForte123' } });
  assert.equal((await req('GET', '/api/acervo', { cookie: outro.cookie })).dados.total, 0);
  assert.equal((await req('GET', `/api/acervo/${acordao.id}`, { cookie: outro.cookie })).status, 404);
  r = await req('POST', '/api/acervo/perguntar', { cookie: outro.cookie, corpo: { pergunta: 'dano moral por negativação indevida' } });
  assert.equal(r.dados.trechos.length, 0);

  // exclusão (auditada); os trechos saem junto
  assert.equal((await req('DELETE', `/api/acervo/${coladaId}`, { cookie: dona, corpo: {} })).status, 200);
  assert.equal((await req('GET', `/api/acervo/${coladaId}`, { cookie: dona })).status, 404);
  await pglite.exec('RESET ROLE');
  try {
    assert.equal((await pglite.query('SELECT count(*)::int AS n FROM acervo_trechos WHERE decisao_id = $1', [coladaId])).rows[0].n, 0);
    assert.equal((await pglite.query(`SELECT count(*)::int AS n FROM auditoria WHERE acao = 'acervo.remover'`)).rows[0].n, 1);
  } finally {
    await pglite.exec('SET ROLE rito_app');
  }
});

// Cliente MNI 2.2.2 (PJe): envelope, leitura da resposta (com prefixos de namespace e MTOM), endereço e certificado.
// Os certificados de testes/amostras/mni são FICTÍCIOS.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RESPOSTA_MNI } from './amostras/mni/resposta-mni.js';
import { envelopeConsulta, lerResposta, separarMtom, dataHoraMni, validarEndpoint, lerCertificado, lerXml, cpfIcpBrasil } from '../src/mni.js';
import { gerarCertificado } from './amostras/mni/certificado-em-memoria.js';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const PFX_TESTE = fs.readFileSync(path.join(AQUI, 'amostras', 'mni', 'advogada-teste.pfx'));

test('MNI: envelope SOAP 1.1 com os namespaces 2.2.2, na ordem do tipoConsultarProcesso, com escape', () => {
  const x = envelopeConsulta({ cpf: '52998224725', senha: 'a<b&c"', numero: '00008323520184013202', movimentos: true, documentos: true, idsDocumentos: ['1001'] });
  assert.match(x, /xmlns:soapenv="http:\/\/schemas\.xmlsoap\.org\/soap\/envelope\/"/);
  assert.match(x, /xmlns:ser="http:\/\/www\.cnj\.jus\.br\/servico-intercomunicacao-2\.2\.2\/"/);
  assert.match(x, /xmlns:tip="http:\/\/www\.cnj\.jus\.br\/tipos-servico-intercomunicacao-2\.2\.2"/);
  assert.match(x, /<tip:senhaConsultante>a&lt;b&amp;c&quot;<\/tip:senhaConsultante>/);
  const ordem = ['idConsultante', 'senhaConsultante', 'numeroProcesso', 'movimentos', 'incluirCabecalho', 'incluirDocumentos', 'documento'].map((n) => x.indexOf(`<tip:${n}>`));
  assert.deepEqual([...ordem].sort((a, b) => a - b), ordem);
  assert.ok(ordem.every((i) => i > 0));
});

test('MNI: lê capa, partes com CPF/CNPJ, advogados, valor da causa, movimentos e documentos (com vinculados)', () => {
  const r = lerResposta(RESPOSTA_MNI());
  assert.equal(r.valor_causa, 12345.67);
  assert.equal(r.classe_codigo, 436);
  assert.equal(r.competencia, 28);
  assert.equal(r.orgao_julgador.nome, 'Juizado Especial Federal Exemplo');
  assert.deepEqual(r.assuntos, [{ codigo: 6177, principal: true }]);
  assert.deepEqual(r.partes.map((p) => [p.polo, p.nome, p.documento, p.tipo_pessoa]), [
    ['AT', 'PARTE EXEMPLO A', '52998224725', 'fisica'], ['PA', 'EMPRESA EXEMPLO & CIA LTDA', '11222333000181', 'juridica']]);
  assert.deepEqual(r.partes[0].advogados, [{ nome: 'ADVOGADA EXEMPLO', oab: 'SP123456', tipo: 'A' }]);
  assert.equal(r.movimentos[0].codigo, 51);
  assert.equal(r.movimentos[0].data_hora, '2018-10-10T17:30:00.000Z', 'horário de Brasília convertido');
  assert.deepEqual(r.documentos.map((d) => [d.id_documento, d.descricao, d.vinculado_a]), [['1001', 'Petição inicial', null], ['1002', 'Procuração', '1001']]);
});

test('MNI: erro do tribunal (Fault ou sucesso=false) vira mensagem clara', () => {
  assert.throws(() => lerResposta('<soap:Envelope xmlns:soap="x"><soap:Body><soap:Fault><faultcode>s</faultcode><faultstring>Usuário ou senha inválidos</faultstring></soap:Fault></soap:Body></soap:Envelope>'), /Usuário ou senha inválidos/);
  assert.throws(() => lerResposta('<Envelope><Body><consultarProcessoResposta><sucesso>false</sucesso><mensagem>Processo não encontrado</mensagem></consultarProcessoResposta></Body></Envelope>'), /Processo não encontrado/);
  assert.throws(() => lerResposta('<html>erro</html>'), /fora do formato/);
});

test('MNI: documento por MTOM (anexo multipart) e por base64 no XML', () => {
  const xmlDoc = RESPOSTA_MNI().replace('mimetype="application/pdf" nivelSigilo="0">', 'mimetype="application/pdf" nivelSigilo="0"><ns2:conteudo><xop:Include xmlns:xop="http://www.w3.org/2004/08/xop/include" href="cid:doc1001%40pje"/></ns2:conteudo>');
  const pdf = Buffer.from('%PDF-1.4 teste');
  const b = 'uuid:fronteira';
  const corpo = Buffer.concat([Buffer.from(`--${b}\r\nContent-Type: application/xop+xml; charset=UTF-8\r\nContent-ID: <raiz>\r\n\r\n${xmlDoc}\r\n--${b}\r\nContent-Type: application/pdf\r\nContent-ID: <doc1001@pje>\r\n\r\n`), pdf, Buffer.from(`\r\n--${b}--\r\n`)]);
  const { xml, anexos } = separarMtom(corpo, `multipart/related; type="application/xop+xml"; boundary="${b}"`);
  assert.equal(lerResposta(xml, anexos).documentos[0].conteudo.toString(), '%PDF-1.4 teste');
  const b64 = RESPOSTA_MNI().replace('mimetype="application/pdf" nivelSigilo="0">', `mimetype="application/pdf" nivelSigilo="0"><ns2:conteudo>${pdf.toString('base64')}</ns2:conteudo>`);
  assert.equal(lerResposta(b64).documentos[0].conteudo.toString(), '%PDF-1.4 teste');
});

test('MNI: endereço só https de tribunal; certificado conferido sem expor a chave', () => {
  assert.equal(validarEndpoint('https://pje.tjmt.jus.br/pje/intercomunicacao'), 'https://pje.tjmt.jus.br/pje/intercomunicacao');
  assert.throws(() => validarEndpoint('http://pje.tjmt.jus.br/pje/intercomunicacao'), /https/);
  assert.throws(() => validarEndpoint('https://pje.tjmt.jus.br.atacante.com/x'), /\.jus\.br/);
  assert.throws(() => validarEndpoint('https://user:senha@pje.tjmt.jus.br/x'), /sem usuário/);
  const c = lerCertificado(PFX_TESTE, 'senha-teste');
  assert.equal(c.titular, 'ADVOGADA EXEMPLO');
  assert.equal(c.cpf, '52998224725');
  assert.equal(c.vencido, false);
  assert.throws(() => lerCertificado(PFX_TESTE, 'errada'), /Senha do certificado incorreta/);
  assert.equal(dataHoraMni('20261207093000'), '2026-12-07T12:30:00.000Z');
  assert.equal(lerXml('<a x="1&amp;2"><b>t</b></a>').filhos[0].attrs.x, '1&2');
});

test('certificado ICP-Brasil: CPF lido do subjectAltName (otherName 2.16.76.1.3.1) quando não está no CN', () => {
  // o valor do otherName é DDMMAAAA (nascimento) + CPF + NIS + RG...; o Node mostra só "othername:<unsupported>"
  assert.equal(cpfIcpBrasil(gerarCertificado({ cn: 'ADVOGADA EXEMPLO', cpfIcp: '52998224725' }).der), '52998224725');
  assert.equal(cpfIcpBrasil(gerarCertificado({ cn: 'ADVOGADA EXEMPLO', cpfIcp: '52998224725', nascimento: '31121980' }).der), '52998224725');
  assert.equal(cpfIcpBrasil(gerarCertificado({ cn: 'SEM CPF', dns: ['localhost'] }).der), null, 'sem o campo, sem CPF');
  assert.equal(cpfIcpBrasil(gerarCertificado({ cn: 'ZEROS', cpfIcp: '00000000000' }).der), null, 'CPF de dígitos repetidos é descartado');
  assert.equal(cpfIcpBrasil(gerarCertificado({ cn: 'DV ERRADO', cpfIcp: '52998224726' }).der), null, 'CPF com dígito verificador errado é descartado');
  // o mesmo OID fora da extensão subjectAltName não vale
  const valor = Buffer.from('0101199052998224725' + '0'.repeat(26));
  const solto = Buffer.concat([Buffer.from([0x06, 0x05, 0x60, 0x4c, 0x01, 0x03, 0x01, 0xa0, valor.length + 2, 0x04, valor.length]), valor]);
  assert.equal(cpfIcpBrasil(solto), null, 'otherName fora do subjectAltName é ignorado');
  assert.equal(cpfIcpBrasil(Buffer.from([0x06, 0x05, 0x60, 0x4c, 0x01, 0x03, 0x01, 0xa0, 0x7f])), null, 'DER cortado não quebra');
  assert.equal(cpfIcpBrasil('não é buffer'), null);
});

test('MNI: fuso do dataHora configurável (padrão Brasília) e entidade fora do Unicode não derruba a leitura', () => {
  assert.equal(dataHoraMni('20181010143000'), '2018-10-10T17:30:00.000Z');
  assert.equal(dataHoraMni('20181010143000', '-04:00'), '2018-10-10T18:30:00.000Z');
  assert.equal(dataHoraMni('20181010143000', '-05:00'), '2018-10-10T19:30:00.000Z');
  assert.equal(dataHoraMni('20181010143000', 'lixo'), '2018-10-10T17:30:00.000Z', 'fuso inválido volta ao padrão');
  const r = lerResposta(RESPOSTA_MNI().replace('Petição inicial', 'A &#x110000; B &#99999999; C &#xDC00; D &#233;'), new Map(), { fuso: '-04:00' });
  assert.equal(r.documentos[0].descricao, 'A � B � C � D é');
  assert.equal(r.data_ajuizamento, '2018-03-05T14:30:00.000Z');
});

test('MNI: endereço do site do PJe vira o do MNI; bloqueio do tribunal e silêncio viram mensagem clara (não "senha errada")', async () => {
  for (const s of ['https://pje1g.trf3.jus.br/', 'https://pje1g.trf3.jus.br', 'https://pje1g.trf3.jus.br/pje', 'https://pje1g.trf3.jus.br/pje/login.seam']) {
    assert.equal(validarEndpoint(s), 'https://pje1g.trf3.jus.br/pje/intercomunicacao', s);
  }
  assert.equal(validarEndpoint('https://pje.tjxx.jus.br/servico/mni'), 'https://pje.tjxx.jus.br/servico/mni', 'caminho próprio fica como veio');

  const https = await import('node:https');
  const { chamarMni } = await import('../src/mni.js');
  const t = gerarCertificado({ cn: 'PJe simulado', dns: ['localhost'], ips: ['127.0.0.1'] });
  const srv = https.createServer({ key: t.chavePem, cert: t.certPem }, (req, res) => {
    req.resume();
    if (req.url.includes('barrado')) { res.writeHead(403, { 'Content-Type': 'text/html' }); return res.end('<HTML><HEAD><TITLE>Access Denied</TITLE></HEAD></HTML>'); }
    if (req.url.includes('senha')) { res.writeHead(403); return res.end('forbidden'); }
    // "mudo": conexão aberta e nenhuma resposta
  });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  process.env.MNI_PERMITIR_TESTE = '1';
  process.env.MNI_CA_TESTE = t.certPem;
  const base = `https://127.0.0.1:${srv.address().port}`;
  try {
    await assert.rejects(chamarMni({ endpoint: `${base}/barrado`, xml: '<x/>' }), /bloqueia o acesso ao MNI.*Não é erro de senha/);
    await assert.rejects(chamarMni({ endpoint: `${base}/senha`, xml: '<x/>' }), /confira CPF, senha e certificado/);
    await assert.rejects(chamarMni({ endpoint: `${base}/mudo`, xml: '<x/>', tempoMs: 300 }), /não respondeu: o MNI pode estar fora do ar ou o tribunal bloqueia/);
  } finally {
    delete process.env.MNI_PERMITIR_TESTE;
    delete process.env.MNI_CA_TESTE;
    srv.closeAllConnections();
    srv.close();
  }
});

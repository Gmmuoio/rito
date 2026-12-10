// Peticionamento pelo MNI: assinatura CMS com o A1, envelope entregarManifestacaoProcessual, e o caminho inteiro
// (rascunho → conferência → protocolo → recibo) contra um PJe simulado. Certificado A1 FICTÍCIO gerado em memória
// a cada execução (nada de chave no repositório).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import forge from 'node-forge';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { RESPOSTA_MNI } from './amostras/mni/resposta-mni.js';
import { gerarCertificado } from './amostras/mni/certificado-em-memoria.js';
import { montarPdf } from './amostras/pdf-simples.js';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const SENHA_PFX = 'senha-do-a1-de-teste';

// A1 fictício: AC raiz → titular RSA 2048, empacotado como .pfx (3DES), como os do ICP-Brasil
function gerarA1() {
  const agora = new Date();
  const novo = (cn, chavePub, assinante, emissorCn, ac) => {
    const c = forge.pki.createCertificate();
    c.publicKey = chavePub;
    c.serialNumber = `0${crypto.randomBytes(8).toString('hex')}`;
    c.validity.notBefore = new Date(agora.getTime() - 3600_000);
    c.validity.notAfter = new Date(agora.getTime() + 30 * 86_400_000);
    c.setSubject([{ name: 'commonName', value: cn }]);
    c.setIssuer([{ name: 'commonName', value: emissorCn }]);
    if (ac) c.setExtensions([{ name: 'basicConstraints', cA: true }]);
    c.sign(assinante, forge.md.sha256.create());
    return c;
  };
  const raiz = forge.pki.rsa.generateKeyPair(2048);
  const acCert = novo('AC Ficticia de Teste', raiz.publicKey, raiz.privateKey, 'AC Ficticia de Teste', true);
  const tit = forge.pki.rsa.generateKeyPair(2048);
  const titular = novo('ADVOGADA FICTICIA:52998224725', tit.publicKey, raiz.privateKey, 'AC Ficticia de Teste', false);
  const p12 = forge.pkcs12.toPkcs12Asn1(tit.privateKey, [titular, acCert], SENHA_PFX, { algorithm: '3des' });
  return { pfx: Buffer.from(forge.asn1.toDer(p12).getBytes(), 'binary'), titularPem: forge.pki.certificateToPem(titular) };
}

// confere uma CMS destacada: hash do conteúdo nos atributos assinados e assinatura RSA sobre eles
function conferirCms(b64, conteudo, certPem) {
  const msg = forge.pkcs7.messageFromAsn1(forge.asn1.fromDer(forge.util.createBuffer(Buffer.from(b64, 'base64').toString('binary'))));
  const attrs = msg.rawCapture.authenticatedAttributes;
  const set = forge.asn1.create(forge.asn1.Class.UNIVERSAL, forge.asn1.Type.SET, true, attrs);
  const der = Buffer.from(forge.asn1.toDer(set).getBytes(), 'binary');
  const digest = Buffer.from(msg.rawCapture.digestAlgorithm, 'binary'); // OID do hash
  assert.ok(digest.length > 0);
  const md = attrs.find((a) => forge.asn1.derToOid(a.value[0].value) === forge.pki.oids.messageDigest);
  assert.equal(Buffer.from(md.value[1].value[0].value, 'binary').toString('hex'), crypto.createHash('sha256').update(conteudo).digest('hex'), 'hash do conteúdo');
  assert.ok(crypto.verify('sha256', der, certPem, Buffer.from(msg.rawCapture.signature, 'binary')), 'assinatura RSA confere');
  assert.equal(msg.rawCapture.content, undefined, 'destacada: sem o conteúdo dentro');
  return msg.certificates.length;
}

let a1;
const PDF_PETICAO = montarPdf([['EXCELENTISSIMO SENHOR JUIZ', 'Manifestacao sobre o laudo pericial.']]);
const PDF_ANEXO = montarPdf([['Documento anexo de teste.']]);

test('assinatura CMS destacada com o A1: SHA-256, atributos assinados e cadeia inclusa', async () => {
  a1 ??= gerarA1();
  const { abrirPfx, assinarDocumento, cadeiaPkiPath } = await import('../src/peticionar.js');
  await assert.rejects(abrirPfx(a1.pfx, 'errada'), /Senha do certificado incorreta/);
  const cert = await abrirPfx(a1.pfx, SENHA_PFX);
  assert.equal(cert.cadeia.length, 2, 'titular + AC');
  assert.match(cert.cadeia[0].subject.getField('CN').value, /ADVOGADA FICTICIA/);
  const b64 = await assinarDocumento(PDF_PETICAO, cert);
  assert.equal(conferirCms(b64, PDF_PETICAO, a1.titularPem), 2);
  // PkiPath: SEQUENCE com os 2 certificados, raiz primeiro
  const pki = forge.asn1.fromDer(forge.util.createBuffer(Buffer.from(await cadeiaPkiPath(cert.cadeia), 'base64').toString('binary')));
  assert.equal(pki.value.length, 2);
  assert.match(forge.pki.certificateFromAsn1(pki.value[0]).subject.getField('CN').value, /AC Ficticia/);
});

test('envelope do entregarManifestacaoProcessual: ordem dos campos, anexo vinculado, XML escapado', async () => {
  const { envelopeEntrega, lerRespostaEntrega, dataHoraBrasilia } = await import('../src/peticionar.js');
  assert.equal(dataHoraBrasilia(new Date('2026-12-09T15:04:05Z')), '20261209120405');
  const ass = { assinatura: 'QUJD', data: '20261209120405', cadeia: 'REVG' };
  const xml = envelopeEntrega({ cpf: '52998224725', senha: 's<e>', numero: '00008323520184013202', dataEnvio: '20261209120405',
    arquivos: [{ conteudo: Buffer.from('%PDF-a'), tipo_documento: '57', descricao: 'Petição "A"', assinatura: ass },
      { conteudo: Buffer.from('%PDF-b'), tipo_documento: '4050', descricao: 'Laudo', assinatura: ass }] });
  const ordem = ['idManifestante', 'senhaManifestante', 'numeroProcesso', 'documento', 'dataEnvio'].map((n) => xml.indexOf(`<tip:${n}`));
  assert.deepEqual([...ordem].sort((a, b) => a - b), ordem, 'na ordem do XSD');
  assert.match(xml, /<tip:senhaManifestante>s&lt;e&gt;<\/tip:senhaManifestante>/);
  assert.match(xml, /descricao="Petição &quot;A&quot;"/);
  assert.match(xml, /<int:documentoVinculado tipoDocumento="4050"[^>]*><int:conteudo>JVBERi1i<\/int:conteudo><int:assinatura [^>]*algoritmoHash="SHA256withRSA" codificacaoCertificado="PkiPath"\/><\/int:documentoVinculado><\/tip:documento>/);

  const ok = lerRespostaEntrega(`<S:Envelope><S:Body><ns2:entregarManifestacaoProcessualResposta><sucesso>true</sucesso><mensagem>Recebido</mensagem>
    <protocoloRecebimento>PROT-123</protocoloRecebimento><dataOperacao>20261209120501</dataOperacao><recibo>${Buffer.from('%PDF-recibo').toString('base64')}</recibo>
    </ns2:entregarManifestacaoProcessualResposta></S:Body></S:Envelope>`);
  assert.equal(ok.protocolo, 'PROT-123');
  assert.equal(ok.data_protocolo, '2026-12-09T15:05:01.000Z');
  assert.equal(ok.recibo.toString(), '%PDF-recibo');
  assert.throws(() => lerRespostaEntrega('<Envelope><Body><entregarManifestacaoProcessualResposta><sucesso>false</sucesso><mensagem>Tipo de documento inválido</mensagem></entregarManifestacaoProcessualResposta></Body></Envelope>'),
    (e) => e.recusado && /Tipo de documento inválido/.test(e.message));
});

// ---------- caminho inteiro ----------
let pglite, socket, servidor, base, fecharBanco, pje;
const pjeModo = { modo: 'ok', pedidos: [] };

before(async () => {
  a1 ??= gerarA1();
  const tribunal = gerarCertificado({ cn: 'PJe simulado', dns: ['localhost'], ips: ['127.0.0.1'] });
  pje = https.createServer({ key: tribunal.chavePem, cert: tribunal.certPem }, (req, res) => {
    let corpo = '';
    req.on('data', (p) => { corpo += p; });
    req.on('end', () => {
      const acao = String(req.headers.soapaction || '');
      if (/entregarManifestacaoProcessual/.test(acao)) {
        pjeModo.pedidos.push(corpo);
        if (pjeModo.modo === 'corte') return req.socket.destroy();
        const xml = pjeModo.modo === 'recusa'
          ? '<S:Envelope><S:Body><ns2:entregarManifestacaoProcessualResposta><sucesso>false</sucesso><mensagem>Tipo de documento não permitido</mensagem></ns2:entregarManifestacaoProcessualResposta></S:Body></S:Envelope>'
          : `<S:Envelope><S:Body><ns2:entregarManifestacaoProcessualResposta><sucesso>true</sucesso><mensagem>Documento(s) recebido(s)</mensagem><protocoloRecebimento>${pjeModo.pedidos.length}0099887</protocoloRecebimento><dataOperacao>20261209101500</dataOperacao><recibo>${Buffer.from('%PDF-recibo do tribunal').toString('base64')}</recibo></ns2:entregarManifestacaoProcessualResposta></S:Body></S:Envelope>`;
        res.writeHead(200, { 'Content-Type': 'text/xml; charset=utf-8' });
        return res.end(xml);
      }
      const numero = (corpo.match(/<tip:numeroProcesso>([^<]*)</) || [])[1];
      res.writeHead(200, { 'Content-Type': 'text/xml; charset=utf-8' });
      res.end(RESPOSTA_MNI(numero));
    });
  });
  await new Promise((ok) => pje.listen(0, '127.0.0.1', ok));

  pglite = new PGlite();
  await pglite.exec('CREATE ROLE rito_app NOLOGIN');
  socket = new PGLiteSocketServer({ db: pglite, port: 0, host: '127.0.0.1' });
  await socket.start();
  const porta = socket.server?.address?.().port ?? Number(socket.getServerConn().split(':').pop());
  Object.assign(process.env, {
    CADASTRO_ABERTO: '1', // os testes criam vários escritórios (sem a variável, só a primeira conta)
    DATABASE_URL: `postgres://postgres@127.0.0.1:${porta}/postgres?sslmode=disable`,
    DB_PAPEL: 'rito_app', PG_MAX_CONEXOES: '1', MONITOR: '0', WHATSAPP_PROVEDOR: 'simulador',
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
  for (const s of [servidor, pje]) if (s) await new Promise((ok) => s.close(ok));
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

test('peticionar: rascunho, conferência, protocolo assinado pelo MNI, recibo; recusa e envio incerto', async () => {
  const cad = await req('POST', '/api/auth/cadastro', { corpo: { escritorio: 'Escritório Petição', nome: 'Dra. Paula', email: 'paula@peticao.test', senha: 'SenhaForte123' } });
  assert.equal(cad.status, 201, JSON.stringify(cad.dados));
  const dona = cad.cookie;
  const nova = await req('POST', '/api/equipe', { cookie: dona, corpo: { nome: 'Sofia Secretária', email: 'sofia@peticao.test', papel: 'secretaria' } });
  const sec = (await req('POST', '/api/auth/entrar', { corpo: { email: 'sofia@peticao.test', senha: nova.dados.senha_provisoria } })).cookie;
  const pr = await req('POST', '/api/processos', { cookie: dona, corpo: { numero_cnj: '0000832-35.2018.4.01.3202' } });
  assert.equal(pr.status, 201, JSON.stringify(pr.dados));
  const id = pr.dados.processo.id;
  const b64 = (b) => b.toString('base64');
  const rascunho = (extra = {}) => req('POST', `/api/processos/${id}/peticoes`, { cookie: dona, corpo: {
    titulo: 'Manifestação sobre o laudo',
    arquivos: [{ nome: 'manifestacao.pdf', descricao: 'Manifestação', tipo_documento: '57', conteudo_base64: b64(PDF_PETICAO) },
      { nome: 'parecer.pdf', descricao: 'Parecer do assistente técnico', tipo_documento: '4050', conteudo_base64: b64(PDF_ANEXO) }],
    ...extra } });

  // validações do rascunho
  assert.equal((await req('POST', `/api/processos/${id}/peticoes`, { cookie: sec, corpo: { titulo: 'x', arquivos: [] } })).status, 403, 'secretaria não peticiona');
  let r = await rascunho({ arquivos: [{ nome: 'a.docx', tipo_documento: '57', conteudo_base64: b64(Buffer.from('PK\x03\x04docx')) }] });
  assert.equal(r.status, 400);
  assert.match(r.dados.erro, /não é PDF/);
  r = await rascunho({ arquivos: [{ nome: 'a.pdf', tipo_documento: '', conteudo_base64: b64(PDF_PETICAO) }] });
  assert.match(r.dados.erro, /tipo de documento/);

  r = await rascunho();
  assert.equal(r.status, 201, JSON.stringify(r.dados));
  const pet = r.dados.peticao;
  assert.equal(pet.situacao, 'rascunho');
  assert.deepEqual(pet.arquivos.map((a) => [a.ordem, a.tipo_documento]), [[0, '57'], [1, '4050']]);
  assert.match(pet.conferencia, /^[0-9a-f]{16}$/);
  assert.equal((await req('GET', `/api/processos/${id}/peticoes`, { cookie: sec })).status, 403);
  const baixado = await req('GET', `/api/peticoes/${pet.id}/arquivos/1`, { cookie: dona });
  assert.equal(Buffer.from(baixado.dados.arquivo.conteudo_base64, 'base64').toString('latin1'), PDF_ANEXO.toString('latin1'));

  const protocolar = (corpo = {}) => req('POST', `/api/peticoes/${pet.id}/protocolar`, { cookie: dona, corpo: { confirmar: pet.conferencia, ...corpo } });
  r = await protocolar({ confirmar: 'outra-versao' });
  assert.equal(r.status, 409);
  assert.match(r.dados.erro, /mudou desde que você conferiu/);
  r = await protocolar();
  assert.equal(r.status, 409, 'sem credencial do PJe');

  // credencial só com senha: protocolar pede o certificado (é ele que assina)
  const endpoint = `https://127.0.0.1:${pje.address().port}/pje/intercomunicacao`;
  r = await req('POST', '/api/mni/credenciais', { cookie: dona, corpo: { tribunal: 'trf1', endpoint, cpf: '52998224725', senha: 'senha-pje' } });
  assert.equal(r.status, 201, JSON.stringify(r.dados));
  r = await protocolar();
  assert.equal(r.status, 409);
  assert.match(r.dados.erro, /certificado A1/);
  assert.equal(pjeModo.pedidos.length, 0, 'nada saiu para o tribunal');

  r = await req('POST', '/api/mni/credenciais', { cookie: dona, corpo: { tribunal: 'trf1', endpoint, cpf: '52998224725', pfx_base64: b64(a1.pfx), pfx_senha: SENHA_PFX } });
  assert.equal(r.status, 201, JSON.stringify(r.dados));

  // 1) o tribunal recusa: fica "recusada" com a mensagem, e pode mandar de novo
  pjeModo.modo = 'recusa';
  r = await protocolar();
  assert.equal(r.status, 502, JSON.stringify(r.dados));
  assert.match(r.dados.erro, /Tipo de documento não permitido/);
  assert.equal((await req('GET', `/api/peticoes/${pet.id}`, { cookie: dona })).dados.peticao.situacao, 'recusada');

  // 2) a conexão cai depois do envio: "incerta", e não sai de novo sem conferir no PJe
  pjeModo.modo = 'corte';
  r = await protocolar();
  assert.equal(r.status, 504, JSON.stringify(r.dados));
  assert.match(r.dados.erro, /confira no PJe/);
  assert.equal((await req('GET', `/api/peticoes/${pet.id}`, { cookie: dona })).dados.peticao.situacao, 'incerta');
  const enviados = pjeModo.pedidos.length;
  r = await protocolar();
  assert.equal(r.status, 409);
  assert.equal(pjeModo.pedidos.length, enviados, 'não repetiu às cegas');

  // 3) conferiu no PJe que não entrou: protocola
  pjeModo.modo = 'ok';
  r = await protocolar({ conferi_no_pje: true });
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  assert.equal(r.dados.peticao.situacao, 'protocolada');
  assert.equal(r.dados.peticao.protocolo, '30099887');
  assert.equal(r.dados.peticao.data_protocolo, '2026-12-09T13:15:00.000Z');
  assert.equal(r.dados.peticao.protocolado_por, 'Dra. Paula');
  assert.equal(r.dados.peticao.tentativas, 3);

  // o que chegou ao tribunal: CPF, número, petição + anexo vinculado, cada um com a sua assinatura válida
  const env = pjeModo.pedidos.at(-1);
  assert.match(env, /<tip:idManifestante>52998224725<\/tip:idManifestante>/);
  assert.match(env, /<tip:numeroProcesso>00008323520184013202<\/tip:numeroProcesso>/);
  const docs = [...env.matchAll(/<int:conteudo>([^<]+)<\/int:conteudo><int:assinatura assinatura="([^"]+)"/g)];
  assert.equal(docs.length, 2);
  assert.equal(Buffer.from(docs[0][1], 'base64').toString('latin1'), PDF_PETICAO.toString('latin1'));
  conferirCms(docs[0][2], PDF_PETICAO, a1.titularPem);
  conferirCms(docs[1][2], PDF_ANEXO, a1.titularPem);
  assert.match(env, /<int:documentoVinculado tipoDocumento="4050"/);

  // recibo guardado; protocolada não se apaga nem sai de novo
  const recibo = await req('GET', `/api/peticoes/${pet.id}/recibo`, { cookie: dona });
  assert.equal(Buffer.from(recibo.dados.recibo.conteudo_base64, 'base64').toString(), '%PDF-recibo do tribunal');
  assert.equal((await protocolar()).status, 409);
  assert.equal((await req('DELETE', `/api/peticoes/${pet.id}`, { cookie: dona, corpo: {} })).status, 409);

  // registro de acessos ao MNI e auditoria
  const acessos = (await req('GET', '/api/mni/acessos', { cookie: dona })).dados.acessos.filter((a) => a.acao === 'peticao');
  assert.deepEqual(acessos.map((a) => a.ok), [true, false, false]);
  // senha do certificado e conteúdo não vão para o banco em claro
  await pglite.exec('RESET ROLE');
  try {
    const aud = (await pglite.query("SELECT acao, depois::text AS d FROM auditoria WHERE acao LIKE 'peticao.%' ORDER BY id")).rows;
    assert.ok(aud.some((x) => x.acao === 'peticao.protocolar' && /30099887/.test(x.d)));
    assert.ok(!aud.some((x) => /JVBER/.test(x.d)), 'sem conteúdo na auditoria');
    const cred = (await pglite.query('SELECT pfx_senha_cifrada FROM credenciais_mni')).rows[0];
    assert.ok(!String(cred.pfx_senha_cifrada).includes(SENHA_PFX));
  } finally {
    await pglite.exec('SET ROLE rito_app');
  }

  // tipos sugeridos: os que o tribunal devolveu na consulta do processo
  await req('POST', `/api/processos/${id}/mni`, { cookie: dona, corpo: {} });
  const tipos = await req('GET', `/api/peticoes/tipos?processo=${id}`, { cookie: dona });
  assert.equal(tipos.status, 200, JSON.stringify(tipos.dados));
  assert.ok(tipos.dados.tipos.length > 0);

  // rascunho apaga
  const outro = (await rascunho()).dados.peticao;
  assert.equal((await req('DELETE', `/api/peticoes/${outro.id}`, { cookie: dona, corpo: {} })).status, 200);

  // ---------- segunda etapa: editar, prazo, preparo, fila ----------
  const prazo = await req('POST', '/api/prazos', { cookie: dona, corpo: { descricao: 'Manifestação sobre o laudo', vencimento: '2027-01-20', processo_id: id } });
  assert.equal(prazo.status, 201, JSON.stringify(prazo.dados));
  const prazoId = prazo.dados.prazo.id;
  const ls = await req('GET', `/api/processos/${id}/peticoes`, { cookie: dona });
  assert.ok(ls.dados.prazos.some((z) => z.id === prazoId && z.vencimento === '2027-01-20'), 'prazos abertos para ligar');

  r = await rascunho({ titulo: 'Impugnação ao laudo', prazo_id: prazoId });
  assert.equal(r.status, 201, JSON.stringify(r.dados));
  let p2 = r.dados.peticao;
  assert.equal(p2.prazo.id, prazoId);
  assert.equal(p2.paginas, 2, 'páginas contadas na conferência');

  // editar: anexo vira o 1º? não — troca a ordem dos anexos, troca o tipo e acrescenta um novo; PDF protegido é barrado
  const protegido = Buffer.from(PDF_ANEXO.toString('latin1').replace('trailer', '/Encrypt 9 0 R\ntrailer'), 'latin1');
  r = await req('PATCH', `/api/peticoes/${p2.id}`, { cookie: dona, corpo: { arquivos: [{ de: 0, tipo_documento: '57' }, { nome: 'x.pdf', tipo_documento: '4050', conteudo_base64: b64(protegido) }] } });
  assert.equal(r.status, 400);
  assert.match(r.dados.erro, /protegido por senha/);
  const antes = p2.conferencia;
  r = await req('PATCH', `/api/peticoes/${p2.id}`, { cookie: dona, corpo: { titulo: 'Impugnação ao laudo pericial', arquivos: [
    { de: 0, tipo_documento: '57', descricao: 'Impugnação' },
    { nome: 'quesitos.pdf', descricao: 'Quesitos complementares', tipo_documento: '4050', conteudo_base64: b64(PDF_ANEXO) },
    { de: 1, tipo_documento: '4051' }] } });
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  p2 = r.dados.peticao;
  assert.deepEqual(p2.arquivos.map((a) => [a.ordem, a.descricao, a.tipo_documento]),
    [[0, 'Impugnação', '57'], [1, 'Quesitos complementares', '4050'], [2, 'Parecer do assistente técnico', '4051']]);
  assert.notEqual(p2.conferencia, antes, 'editou: o código de conferência muda');
  assert.equal((await req('POST', `/api/peticoes/${p2.id}/protocolar`, { cookie: dona, corpo: { confirmar: antes } })).status, 409, 'versão antiga não sai');

  // preparo: quem assina e os avisos
  const prep = await req('GET', `/api/peticoes/${p2.id}/preparo`, { cookie: dona });
  assert.equal(prep.status, 200, JSON.stringify(prep.dados));
  assert.deepEqual(prep.dados.impedimentos, []);
  assert.match(prep.dados.assinante.titular, /ADVOGADA FICTICIA/);
  assert.equal(prep.dados.tribunal.endereco, `127.0.0.1:${pje.address().port}`);

  // fila do escritório: pendente, com o prazo
  let fila = await req('GET', '/api/peticoes', { cookie: dona });
  assert.equal(fila.status, 200);
  assert.ok(fila.dados.peticoes.some((x) => x.id === p2.id && x.prazo?.vencimento === '2027-01-20' && x.numero_cnj));
  assert.equal(fila.dados.contagem.a_protocolar, 1);
  assert.equal((await req('GET', '/api/peticoes', { cookie: sec })).status, 403);

  // protocola: o prazo ligado vira cumprido
  r = await req('POST', `/api/peticoes/${p2.id}/protocolar`, { cookie: dona, corpo: { confirmar: p2.conferencia } });
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  assert.equal(r.dados.prazo_cumprido, true);
  assert.match(r.dados.aviso, /prazo ligado a ela foi marcado como cumprido/);
  assert.match(r.dados.peticao.assinante.titular, /ADVOGADA FICTICIA/);
  assert.equal(r.dados.peticao.prazo.situacao, 'cumprido');
  assert.equal(pjeModo.pedidos.at(-1).match(/<int:documentoVinculado /g).length, 2);
  assert.equal((await req('PATCH', `/api/peticoes/${p2.id}`, { cookie: dona, corpo: { titulo: 'x' } })).status, 409, 'protocolada não se edita');
  fila = await req('GET', '/api/peticoes?situacao=protocoladas', { cookie: dona });
  assert.ok(fila.dados.peticoes.some((x) => x.id === p2.id));
});

test('conferência do PDF: barra cortado e protegido, conta páginas e avisa quando não há texto', async () => {
  const { conferirPdf } = await import('../src/peticionar.js');
  assert.match((await conferirPdf(Buffer.from('PK\x03\x04'))).erro, /não é PDF/);
  assert.match((await conferirPdf(PDF_PETICAO.subarray(0, PDF_PETICAO.length - 60))).erro, /cortado/);
  assert.match((await conferirPdf(Buffer.from(PDF_PETICAO.toString('latin1').replace('trailer', '/Encrypt 9 0 R\ntrailer'), 'latin1'))).erro, /senha/);
  const ok = await conferirPdf(montarPdf([['Página um com texto suficiente para ser pesquisável no PJe.'], ['Página dois também com bastante texto aqui.']]));
  assert.deepEqual([ok.erro, ok.paginas, ok.avisos], [undefined, 2, []]);
  const escaneado = await conferirPdf(montarPdf([[]]));
  assert.equal(escaneado.paginas, 1);
  assert.match(escaneado.avisos[0], /sem texto pesquisável/);
});

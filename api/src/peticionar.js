// Protocolo de petição intermediária pelo MNI 2.2.2 (operação entregarManifestacaoProcessual), assinada com o
// certificado A1 do advogado: o mesmo .pfx que ele já cadastrou em Configurações › Tribunais (PJe) para consultar.
//
// Assinatura: CMS/PKCS#7 destacada (SignedData sem o conteúdo), SHA-256 com RSA, com os atributos assinados
// contentType, messageDigest e signingTime, e a cadeia do certificado dentro dela. Feita com node-forge (dependência
// opcional): o Node lê o .pfx para o TLS mas não entrega a chave privada, e o .pfx do ICP-Brasil costuma vir com os
// certificados cifrados em RC2, que o OpenSSL 3 não abre sem o provedor legado.
//
// Requisição (tipoEntregarManifestacaoProcessual): idManifestante, senhaManifestante, numeroProcesso, documento (a
// petição; os anexos vão como documentoVinculado dela), dataEnvio. Resposta: sucesso, mensagem, protocoloRecebimento,
// dataOperacao, recibo (PDF, em base64 ou anexo MTOM).
//
// A CONFERIR NO PRIMEIRO PJe REAL (o XSD deixa margem e cada PJe tem a sua tabela):
//   • os códigos de tipoDocumento são os da tabela do PJe do tribunal (não são nacionais). O Rito sugere os códigos que
//     o próprio tribunal devolveu nas consultas (processo_documentos.tipo + descrição);
//   • formato aceito em cadeiaCertificado/codificacaoCertificado (aqui: PkiPath em base64) e algoritmoHash
//     ("SHA256withRSA");
//   • se o tribunal prefere os anexos como documentoVinculado (aqui) ou como documentos irmãos.
// Nunca repete o envio sozinho: protocolo em dobro é pior do que um aviso para conferir no PJe.
import crypto from 'node:crypto';
import { chamarMni, lerXml, buscar, filho, textoDe, esc, dataHoraMni, ErroMni, NS_SERVICO, NS_TIPOS } from './mni.js';

const NS_INTER = 'http://www.cnj.jus.br/intercomunicacao-2.2.2';
const LIMITE_RESPOSTA = 15 * 1024 * 1024;

let forge = null;
async function carregarForge() {
  if (forge) return forge;
  try { forge = (await import('node-forge')).default; } catch {
    throw new ErroMni('Falta o componente de assinatura no servidor (node-forge). Rode npm install na pasta api.');
  }
  return forge;
}

// ---------- conferência do PDF antes de ir ao tribunal ----------
// Barra o que o PJe recusa (PDF cortado, protegido por senha, danificado) e avisa o que alguns tribunais reclamam
// (sem texto pesquisável). Páginas e texto pelo pdf.js (dependência opcional); sem ele, conta as páginas no próprio PDF.
export async function conferirPdf(buf) {
  if (buf.subarray(0, 5).toString('latin1') !== '%PDF-') return { erro: 'não é PDF (o PJe recebe petição e anexos em PDF)' };
  if (!buf.subarray(Math.max(0, buf.length - 2048)).toString('latin1').includes('%%EOF')) return { erro: 'o arquivo parece cortado (falta o fim do PDF): exporte de novo' };
  const bruto = buf.toString('latin1');
  if (/\/Encrypt\s/.test(bruto)) return { erro: 'está protegido por senha ou com restrições: o PJe recusa. Salve uma cópia sem proteção' };
  const avisos = [];
  if (/\/ByteRange\s*\[/.test(bruto) && /\/Sig\b/.test(bruto)) avisos.push('já tem assinatura digital dentro; no envio ele é assinado de novo com o seu certificado');
  let paginas = null;
  let lib = null;
  try { lib = await import('pdfjs-dist/legacy/build/pdf.mjs'); } catch { /* sem leitor: conta no PDF */ }
  if (lib) {
    const tarefa = lib.getDocument({ data: new Uint8Array(buf), isEvalSupported: false, disableFontFace: true, useSystemFonts: false, verbosity: 0 });
    let doc;
    try { doc = await tarefa.promise; } catch (e) {
      await tarefa.destroy().catch(() => {});
      return { erro: /password/i.test(`${e?.name} ${e?.message}`) ? 'está protegido por senha: o PJe recusa. Salve uma cópia sem proteção' : 'está danificado (o leitor de PDF não abriu)' };
    }
    try {
      paginas = doc.numPages;
      let letras = 0;
      const amostra = Math.min(paginas, 3);
      for (let i = 1; i <= amostra; i++) {
        const p = await doc.getPage(i);
        letras += (await p.getTextContent()).items.reduce((s, it) => s + ('str' in it ? it.str.replace(/\s/g, '').length : 0), 0);
        p.cleanup();
      }
      if (letras < 30 * amostra) avisos.push('parece digitalizado sem texto pesquisável (sem OCR): alguns tribunais pedem PDF pesquisável');
    } finally {
      await tarefa.destroy().catch(() => {});
    }
  } else {
    paginas = (bruto.match(/\/Type\s*\/Page(?![s\w])/g) || []).length || null;
  }
  if (paginas === 0) return { erro: 'não tem nenhuma página' };
  return { paginas, avisos };
}

// "AAAAMMDDHHMMSS" no horário de Brasília (o MNI define assim)
export function dataHoraBrasilia(d = new Date()) {
  const b = new Date(d.getTime() - 3 * 3600_000);
  const p = (n) => String(n).padStart(2, '0');
  return `${b.getUTCFullYear()}${p(b.getUTCMonth() + 1)}${p(b.getUTCDate())}${p(b.getUTCHours())}${p(b.getUTCMinutes())}${p(b.getUTCSeconds())}`;
}

// ---------- certificado e assinatura ----------
// abre o .pfx (só na memória, só durante o protocolo): chave privada + certificado do titular + cadeia
export async function abrirPfx(pfx, senha) {
  const f = await carregarForge();
  let p12;
  try {
    const asn = f.asn1.fromDer(f.util.createBuffer(pfx.toString('binary')));
    p12 = f.pkcs12.pkcs12FromAsn1(asn, false, String(senha ?? ''));
  } catch (e) {
    throw new ErroMni(/mac|password|invalid/i.test(String(e.message)) ? 'Senha do certificado incorreta.' : 'Não foi possível abrir o certificado A1.');
  }
  const chaves = [
    ...(p12.getBags({ bagType: f.pki.oids.pkcs8ShroudedKeyBag })[f.pki.oids.pkcs8ShroudedKeyBag] || []),
    ...(p12.getBags({ bagType: f.pki.oids.keyBag })[f.pki.oids.keyBag] || []),
  ].filter((b) => b.key);
  const certs = (p12.getBags({ bagType: f.pki.oids.certBag })[f.pki.oids.certBag] || []).map((b) => b.cert).filter(Boolean);
  if (!chaves.length || !certs.length) throw new ErroMni('O certificado A1 não tem a chave de assinatura.');
  const chave = chaves[0].key;
  if (!chave.n) throw new ErroMni('Só certificado A1 com chave RSA (o padrão do ICP-Brasil) assina por aqui.');
  // o do titular é o que casa com a chave; o resto é a cadeia (AC intermediária, raiz)
  const titular = certs.find((c) => c.publicKey?.n && c.publicKey.n.equals(chave.n));
  if (!titular) throw new ErroMni('O certificado A1 não corresponde à chave guardada.');
  if (titular.validity.notAfter < new Date()) throw new ErroMni(`Certificado vencido em ${titular.validity.notAfter.toISOString().slice(0, 10)}.`);
  // cadeia em ordem: titular, depois quem o emitiu, e assim por diante
  const cadeia = [titular];
  const resto = certs.filter((c) => c !== titular);
  for (let atual = titular; ;) {
    const emissor = resto.find((c) => !cadeia.includes(c) && c.subject.hash === atual.issuer.hash && c !== atual);
    if (!emissor) break;
    cadeia.push(emissor);
    if (emissor.subject.hash === emissor.issuer.hash) break;
    atual = emissor;
  }
  const cn = (c) => c.subject.getField('CN')?.value || null;
  return { chave, cadeia, resumo: { titular: cn(titular), emissor: titular.issuer.getField('CN')?.value || null, valido_ate: titular.validity.notAfter.toISOString() } };
}

// CMS destacada: SHA-256/RSA, atributos assinados, cadeia inclusa. Devolve o DER em base64.
export async function assinarDocumento(conteudo, { chave, cadeia }, quando = new Date()) {
  const f = await carregarForge();
  const p7 = f.pkcs7.createSignedData();
  p7.content = f.util.createBuffer(conteudo.toString('binary'));
  for (const c of cadeia) p7.addCertificate(c);
  p7.addSigner({
    key: chave, certificate: cadeia[0], digestAlgorithm: f.pki.oids.sha256,
    authenticatedAttributes: [
      { type: f.pki.oids.contentType, value: f.pki.oids.data },
      { type: f.pki.oids.messageDigest },
      { type: f.pki.oids.signingTime, value: quando },
    ],
  });
  p7.sign({ detached: true });
  return Buffer.from(f.asn1.toDer(p7.toAsn1()).getBytes(), 'binary').toString('base64');
}

// PkiPath (SEQUENCE OF Certificate, da raiz para o titular), em base64
export async function cadeiaPkiPath(cadeia) {
  const f = await carregarForge();
  const seq = f.asn1.create(f.asn1.Class.UNIVERSAL, f.asn1.Type.SEQUENCE, true, [...cadeia].reverse().map((c) => f.pki.certificateToAsn1(c)));
  return Buffer.from(f.asn1.toDer(seq).getBytes(), 'binary').toString('base64');
}

// ---------- requisição ----------
// arquivos: [{ conteudo: Buffer, tipo_documento, descricao, assinatura: { assinatura, data, cadeia } }], o 1º é a petição
export function envelopeEntrega({ cpf, senha, numero, arquivos, dataEnvio }) {
  const t = (n, v) => (v === undefined || v === null || v === '' ? '' : `<tip:${n}>${esc(v)}</tip:${n}>`);
  const doc = (a, tag, filhos = '') => `<${tag} tipoDocumento="${esc(a.tipo_documento)}" dataHora="${esc(dataEnvio)}" mimetype="application/pdf" nivelSigilo="0" descricao="${esc(a.descricao)}">`
    + `<int:conteudo>${a.conteudo.toString('base64')}</int:conteudo>`
    + `<int:assinatura assinatura="${esc(a.assinatura.assinatura)}" dataAssinatura="${esc(a.assinatura.data)}" cadeiaCertificado="${esc(a.assinatura.cadeia)}" algoritmoHash="SHA256withRSA" codificacaoCertificado="PkiPath"/>`
    + filhos + `</${tag}>`;
  const [peticao, ...anexos] = arquivos;
  return `<?xml version="1.0" encoding="UTF-8"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ser="${NS_SERVICO}" xmlns:tip="${NS_TIPOS}" xmlns:int="${NS_INTER}">`
    + '<soapenv:Header/><soapenv:Body><ser:entregarManifestacaoProcessual>'
    + t('idManifestante', cpf) + t('senhaManifestante', senha) + t('numeroProcesso', numero)
    + doc(peticao, 'tip:documento', anexos.map((a) => doc(a, 'int:documentoVinculado')).join(''))
    + t('dataEnvio', dataEnvio)
    + '</ser:entregarManifestacaoProcessual></soapenv:Body></soapenv:Envelope>';
}

// ---------- resposta ----------
export function lerRespostaEntrega(xml, anexos = new Map(), { fuso = '-03:00' } = {}) {
  let doc;
  try { doc = lerXml(xml); } catch { throw new ErroMni('Resposta do tribunal fora do formato esperado.', { temporario: true }); }
  const falta = buscar(doc, 'Fault');
  if (falta) throw new ErroMni(`O tribunal recusou: ${textoDe(buscar(falta, 'faultstring')) || 'erro no MNI'}`, { recusado: true });
  const resp = buscar(doc, 'entregarManifestacaoProcessualResposta');
  if (!resp) throw new ErroMni('Resposta do MNI fora do formato esperado.', { temporario: true });
  const sucesso = textoDe(filho(resp, 'sucesso')) === 'true';
  const mensagem = textoDe(filho(resp, 'mensagem'));
  if (!sucesso) throw new ErroMni(mensagem ? `O tribunal não aceitou: ${mensagem}` : 'O tribunal não aceitou a petição.', { recusado: true });
  const protocolo = textoDe(filho(resp, 'protocoloRecebimento'));
  let recibo = null;
  const r = filho(resp, 'recibo');
  if (r) {
    const inc = filho(r, 'Include');
    recibo = inc ? anexos.get(decodeURIComponent(String(inc.attrs.href || '').replace(/^cid:/, ''))) || null
      : (r.texto.replace(/\s+/g, '') ? Buffer.from(r.texto.replace(/\s+/g, ''), 'base64') : null);
  }
  return { protocolo, mensagem, data_protocolo: dataHoraMni(textoDe(filho(resp, 'dataOperacao')), fuso), recibo };
}

// ---------- protocolo ----------
// Erro com `incerto` = o pedido saiu inteiro e a resposta não chegou: pode ter entrado. Recusa do tribunal (Fault,
// sucesso=false, HTTP 4xx) e falha antes de enviar não são incertas.
export async function protocolarPeticao({ endpoint, cpf, senha, pfx, pfxSenha, numero, arquivos, fuso = '-03:00', agora = new Date() }) {
  if (!pfx) throw new ErroMni('Para protocolar, cadastre o certificado A1 em Configurações › Tribunais (PJe): a petição é assinada com ele.', { recusado: true });
  const cert = await abrirPfx(pfx, pfxSenha);
  const data = dataHoraBrasilia(agora);
  const cadeia = await cadeiaPkiPath(cert.cadeia);
  const assinados = [];
  for (const a of arquivos) {
    if (a.conteudo.subarray(0, 5).toString('latin1') !== '%PDF-') throw new ErroMni(`"${a.descricao}" não é PDF.`, { recusado: true });
    assinados.push({ ...a, assinatura: { assinatura: await assinarDocumento(a.conteudo, cert, agora), data, cadeia } });
  }
  const xml = envelopeEntrega({ cpf, senha, numero, arquivos: assinados, dataEnvio: data });
  let resposta;
  try {
    resposta = await chamarMni({ endpoint, xml, pfx, pfxSenha, acao: 'entregarManifestacaoProcessual', limite: LIMITE_RESPOSTA, tempoMs: 120000, prazoTotalMs: 180000 });
  } catch (e) {
    const err = e instanceof ErroMni ? e : new ErroMni('Sem conexão com o tribunal.', { temporario: true });
    // HTTP 4xx sem Fault = o tribunal barrou antes de processar
    err.incerto = !!e.enviado && !(e.status >= 400 && e.status < 500);
    throw err;
  }
  try {
    return { ...lerRespostaEntrega(resposta.xml, resposta.anexos, { fuso }), assinante: cert.resumo, sha256: arquivos.map((a) => crypto.createHash('sha256').update(a.conteudo).digest('hex')) };
  } catch (e) {
    // resposta que não se entende, sem recusa clara: pode ter entrado
    if (e instanceof ErroMni && !e.recusado) e.incerto = true;
    throw e;
  }
}


// Cliente do MNI (Modelo Nacional de Interoperabilidade do CNJ, versão 2.2.2), operação consultarProcesso, como o PJe
// oferece para sistemas de escritório. Sem dependências: monta o envelope SOAP 1.1 e lê a resposta com um leitor de
// XML pequeno (que ignora prefixos de namespace) e entende resposta MTOM (documentos como anexo multipart).
//
// Conferido no WSDL e no XSD oficiais 2.2.2 (servico-intercomunicacao-2.2.2.wsdl e intercomunicacao-2.2.2.xsd):
//   SOAP 1.1, style document; SOAPAction http://www.cnj.jus.br/servico-intercomunicacao-2.2.2/consultarProcesso;
//   namespaces servico (ser) e tipos-servico (tip); dataHora no formato AAAAMMDDHHMMSS; polos AT PA TC FL TJ AD VI.
// A ordem dos campos da requisição segue o tipoConsultarProcesso (idConsultante, senhaConsultante, numeroProcesso,
// dataReferencia, movimentos, incluirCabecalho, incluirDocumentos, documento): conferida no WSDL do PJe do TJMT em
// 07/12/2026 (elementos qualificados; resposta com sucesso, mensagem e processo).
//
// Credencial (pessoal do advogado): idConsultante = CPF, senhaConsultante = senha do PJe; se o tribunal exigir TLS
// mútuo, o certificado A1 (.pfx) vai no aperto de mão. consultarProcesso NÃO registra ciência de intimação (quem
// registra é consultarTeorComunicacao, que o Rito não usa).
//
// A CONFERIR NO PRIMEIRO PJe REAL (varia entre versões do PJe):
//   • com incluirDocumentos=false, se o tribunal ainda devolve os METADADOS dos documentos (idDocumento, tipo, data).
//     A consulta pede assim para não baixar os autos inteiros; se a lista vier vazia, a rota avisa
//     (`aviso_documentos`) e o caminho é pedir incluirDocumentos=true só na consulta da lista.
//   • certificados A1 que trazem o CPF só no subjectAltName (otherName 2.16.76.1.3.1), fora do CN: lidos por
//     cpfIcpBrasil() abaixo; vale confirmar com um certificado real de cada AC.
import https from 'node:https';
import crypto from 'node:crypto';
import tls from 'node:tls';

export const NS_SERVICO = 'http://www.cnj.jus.br/servico-intercomunicacao-2.2.2/';
export const NS_TIPOS = 'http://www.cnj.jus.br/tipos-servico-intercomunicacao-2.2.2';
// limite do que se lê em memória: consulta sem documento é pequena; com documento (um por vez), até 40 MB
// (medido: XML de 33 MB com documento de 25 MB em base64 lê em ~0,1 s e soma ~50 MB de memória)
const LIMITE_CONSULTA = 15 * 1024 * 1024;
const LIMITE_DOCUMENTO = 40 * 1024 * 1024;

export class ErroMni extends Error {
  constructor(msg, { temporario = false, status, recusado = false } = {}) { super(msg); this.temporario = temporario; this.status = status; this.recusado = recusado; }
}

// ---------- endereço e certificado ----------
// modo de teste (localhost e AC de teste): nunca com NODE_ENV=production
const modoTeste = () => process.env.MNI_PERMITIR_TESTE === '1' && process.env.NODE_ENV !== 'production';
export function validarEndpoint(bruto) {
  let u;
  try { u = new URL(String(bruto || '').trim()); } catch { throw new ErroMni('Endereço do MNI inválido: cole o endereço completo, começando com https://'); }
  // quem copia do tribunal costuma trazer o "?wsdl" do fim: é o mesmo serviço
  if (/^\?wsdl$/i.test(u.search)) u.search = '';
  // quem cola o endereço do site do PJe (raiz, /pje ou a tela de login) quer o MNI desse PJe: o caminho padrão é
  // /pje/intercomunicacao. Qualquer outro caminho fica como veio (há tribunal com endereço próprio).
  if (/^\/(pje\/?)?$/i.test(u.pathname) || /^\/pje\/[^/]*\.seam$/i.test(u.pathname)) u.pathname = '/pje/intercomunicacao';
  if (u.protocol !== 'https:') throw new ErroMni('O endereço do MNI precisa ser https://.');
  if (u.username || u.password || u.search || u.hash) throw new ErroMni('Use só o endereço do serviço, sem usuário, senha ou parâmetros.');
  // a senha do PJe só pode ir para um tribunal
  if (!u.hostname.endsWith('.jus.br') && !(modoTeste() && ['127.0.0.1', 'localhost'].includes(u.hostname))) {
    throw new ErroMni('O endereço do MNI precisa ser de um tribunal (domínio .jus.br).');
  }
  return u.toString();
}

// CPF do titular no subjectAltName do certificado ICP-Brasil (DOC-ICP-04): otherName com OID 2.16.76.1.3.1, cujo valor
// começa pela data de nascimento (DDMMAAAA) seguida do CPF (11 dígitos), depois NIS, RG... O Node não decodifica
// otherName (mostra "othername:<unsupported>"), então lemos o DER: OID → [0] EXPLICIT → string (OCTET/Printable/UTF8/IA5).
// Só dentro da extensão subjectAltName (o mesmo OID em outro lugar do certificado é ignorado) e só CPF válido.
const OID_CPF_ICP = Buffer.from([0x06, 0x05, 0x60, 0x4c, 0x01, 0x03, 0x01]);
const OID_SAN = Buffer.from([0x06, 0x03, 0x55, 0x1d, 0x11]); // 2.5.29.17
const cpfValido = (c) => {
  if (!/^\d{11}$/.test(c) || /^(\d)\1{10}$/.test(c)) return false;
  const dv = (n) => { let s = 0; for (let i = 0; i < n; i++) s += Number(c[i]) * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  return dv(9) === Number(c[9]) && dv(10) === Number(c[10]);
};
function lerTamanho(buf, i) {
  const b = buf[i];
  if (b === undefined) return null;
  if (b < 0x80) return { tam: b, prox: i + 1 };
  const n = b & 0x7f;
  if (!n || n > 4 || i + n >= buf.length) return null;
  let tam = 0;
  for (let k = 1; k <= n; k++) tam = tam * 256 + buf[i + k];
  return { tam, prox: i + 1 + n };
}
// conteúdo (OCTET STRING) da extensão subjectAltName: SEQ { OID 2.5.29.17, [BOOLEAN crítico], OCTET STRING {...} }
function trechoDoSan(der) {
  const i = der.indexOf(OID_SAN);
  if (i === -1) return null;
  let p = i + OID_SAN.length;
  if (der[p] === 0x01 && der[p + 1] === 0x01) p += 3; // critical
  if (der[p] !== 0x04) return null;
  const o = lerTamanho(der, p + 1);
  if (!o || o.prox + o.tam > der.length) return null;
  return der.subarray(o.prox, o.prox + o.tam);
}
export function cpfIcpBrasil(der) {
  if (!Buffer.isBuffer(der)) return null;
  const san = trechoDoSan(der);
  if (!san) return null;
  for (let i = san.indexOf(OID_CPF_ICP); i !== -1; i = san.indexOf(OID_CPF_ICP, i + 1)) {
    let p = i + OID_CPF_ICP.length;
    if (san[p] !== 0xa0) continue;                       // [0] EXPLICIT
    const ext = lerTamanho(san, p + 1);
    if (!ext) continue;
    p = ext.prox;
    if (![0x04, 0x13, 0x0c, 0x16].includes(san[p])) continue;
    const v = lerTamanho(san, p + 1);
    if (!v || v.prox + v.tam > san.length) continue;
    const cpf = san.subarray(v.prox, v.prox + v.tam).toString('latin1').slice(8, 19);
    if (cpfValido(cpf)) return cpf;
  }
  return null;
}

// confere o .pfx e a senha; devolve titular, emissor e validade (nunca a chave)
export function lerCertificado(pfx, senha) {
  let ctx;
  try { ctx = tls.createSecureContext({ pfx, passphrase: senha }); } catch (e) {
    throw new ErroMni(/mac verify|bad decrypt|password/i.test(e.message) ? 'Senha do certificado incorreta.' : 'Arquivo de certificado inválido (use o .pfx/.p12 do A1).');
  }
  const der = ctx.context.getCertificate?.();
  if (!der) throw new ErroMni('Não achei o certificado dentro do arquivo.');
  const x = new crypto.X509Certificate(der);
  const campo = (s, k) => (s.match(new RegExp(`(?:^|\\n)${k}=([^\\n]+)`)) || [])[1] || null;
  const cn = campo(x.subject, 'CN') || '';
  return {
    // CPF: no fim do CN ("NOME:12345678900") ou, em certificados que não o põem ali, no subjectAltName (ICP-Brasil)
    titular: cn.split(':')[0] || cn, cpf: (cn.match(/:(\d{11})$/) || [])[1] || cpfIcpBrasil(x.raw), emissor: campo(x.issuer, 'CN'),
    valido_de: new Date(x.validFrom).toISOString(), valido_ate: new Date(x.validTo).toISOString(),
    vencido: new Date(x.validTo) < new Date(), impressao: x.fingerprint256,
  };
}

// ---------- XML ----------
export const esc = (s) => String(s).replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));
// entidade numérica fora do Unicode (&#x110000;, &#99999999;, metade de par substituto) vira U+FFFD em vez de derrubar a leitura
const caractere = (cp) => (Number.isInteger(cp) && cp >= 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff) ? String.fromCodePoint(cp) : '�');
const desc = (s) => s.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-f]+);/gi, (_, e) => ({ lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }[e.toLowerCase()]
  ?? caractere(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10))));
const local = (n) => n.slice(n.indexOf(':') + 1);

// leitor de XML: devolve { nome, attrs, filhos, texto } (nomes sem prefixo). Linear no tamanho da entrada (avança com
// indexOf, sem regex que volte atrás), com limites de tag, profundidade e nós: XML hostil (do tribunal ou mandado por
// um coletor) não trava o servidor. DOCTYPE é ignorado (nenhuma entidade é expandida).
const LIMITE_TAG = 64 * 1024, LIMITE_PROFUNDIDADE = 256, LIMITE_NOS = 500000;
function lerAtributos(s, attrs) { // nome="valor" | nome='valor', varrendo uma vez só
  const branco = (c) => c === ' ' || c === '\n' || c === '\r' || c === '\t';
  let i = 0;
  while (i < s.length) {
    while (i < s.length && branco(s[i])) i++;
    const ini = i;
    while (i < s.length && s[i] !== '=' && !branco(s[i])) i++;
    const nome = s.slice(ini, i);
    while (i < s.length && branco(s[i])) i++;
    if (!nome || s[i] !== '=') { i++; continue; } // atributo sem valor: ignora
    i++;
    while (i < s.length && branco(s[i])) i++;
    const aspa = s[i];
    if (aspa !== '"' && aspa !== "'") continue;
    const f = s.indexOf(aspa, i + 1);
    if (f === -1) break;
    if (!nome.startsWith('xmlns')) attrs[local(nome)] = desc(s.slice(i + 1, f));
    i = f + 1;
  }
}
const foraDoFormato = () => new ErroMni('Resposta do tribunal fora do formato esperado.', { temporario: true });
function fimDaTag(xml, i) { // posição do '>' que fecha a tag, fora de aspas
  let aspa = '';
  for (const fim = Math.min(xml.length, i + LIMITE_TAG); i < fim; i++) {
    const c = xml[i];
    if (aspa) { if (c === aspa) aspa = ''; } else if (c === '"' || c === "'") aspa = c; else if (c === '>') return i;
  }
  return -1;
}
export function lerXml(xml) {
  const raiz = { nome: '#raiz', attrs: Object.create(null), filhos: [], texto: '' };
  const pilha = [raiz];
  const n = xml.length;
  let i = 0, nos = 0;
  const pular = (fecho, de) => { const f = xml.indexOf(fecho, de); return f === -1 ? n : f + fecho.length; };
  while (i < n) {
    const lt = xml.indexOf('<', i);
    const topo = pilha[pilha.length - 1];
    if (lt === -1 || lt > i) topo.texto += desc(xml.slice(i, lt === -1 ? n : lt));
    if (lt === -1) break;
    if (xml.startsWith('<!--', lt)) { i = pular('-->', lt + 4); continue; }
    if (xml.startsWith('<![CDATA[', lt)) { const f = xml.indexOf(']]>', lt + 9); topo.texto += xml.slice(lt + 9, f === -1 ? n : f); i = f === -1 ? n : f + 3; continue; }
    if (xml.startsWith('<?', lt)) { i = pular('?>', lt + 2); continue; }
    if (xml.startsWith('<!', lt)) { i = pular('>', lt + 2); continue; }
    const gt = fimDaTag(xml, lt + 1);
    if (gt === -1) throw foraDoFormato();
    const dentro = xml.slice(lt + 1, gt);
    i = gt + 1;
    if (dentro[0] === '/') { // fecha até a tag de mesmo nome (tolerante a tag sem fechamento)
      const nome = local(dentro.slice(1).trim());
      for (let k = pilha.length - 1; k > 0; k--) if (pilha[k].nome === nome) { pilha.length = k; break; }
      continue;
    }
    const auto = dentro.endsWith('/');
    const corpo = auto ? dentro.slice(0, -1) : dentro;
    const espaco = corpo.search(/\s/);
    const nomeTag = espaco === -1 ? corpo : corpo.slice(0, espaco);
    if (!nomeTag) throw foraDoFormato();
    if (++nos > LIMITE_NOS) throw foraDoFormato();
    const attrs = Object.create(null);
    if (espaco !== -1) lerAtributos(corpo.slice(espaco), attrs);
    const no = { nome: local(nomeTag), attrs, filhos: [], texto: '' };
    topo.filhos.push(no);
    if (!auto) { if (pilha.length > LIMITE_PROFUNDIDADE) throw foraDoFormato(); pilha.push(no); }
  }
  return raiz;
}
export const filho = (no, nome) => no?.filhos.find((f) => f.nome === nome) || null;
const filhos = (no, nome) => (no?.filhos || []).filter((f) => f.nome === nome);
export const buscar = (no, nome) => { // em profundidade, sem recursão
  const fila = no ? [no] : [];
  while (fila.length) { const x = fila.pop(); if (x.nome === nome) return x; for (let k = x.filhos.length - 1; k >= 0; k--) fila.push(x.filhos[k]); }
  return null;
};
export const textoDe = (no) => (no ? no.texto.trim() : null);

// "AAAAMMDDHHMMSS" → ISO. Padrão: horário de Brasília (-03:00), como o MNI define. Se um tribunal mandar no horário local
// (AC -05:00; AM, MT, MS, RO, RR -04:00), o fuso vem da tabela de tribunais (tribunais_sistemas.fuso_mni), depois de conferido.
const FUSO_VALIDO = /^[+-](0\d|1[0-4]):[0-5]\d$/;
export function dataHoraMni(s, fuso = '-03:00') {
  if (!FUSO_VALIDO.test(String(fuso))) fuso = '-03:00';
  const d = String(s || '').replace(/\D/g, '');
  if (d.length < 8) return null;
  const p = (a, b) => d.slice(a, b) || '00';
  const iso = `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}T${p(8, 10)}:${p(10, 12)}:${p(12, 14)}${fuso}`;
  const t = new Date(iso);
  return Number.isNaN(t.getTime()) ? null : t.toISOString();
}

// ---------- requisição ----------
export function envelopeConsulta({ cpf, senha, numero, movimentos = true, cabecalho = true, documentos = false, idsDocumentos = [] }) {
  const t = (n, v) => (v === undefined || v === null ? '' : `<tip:${n}>${esc(v)}</tip:${n}>`);
  return `<?xml version="1.0" encoding="UTF-8"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ser="${NS_SERVICO}" xmlns:tip="${NS_TIPOS}">`
    + '<soapenv:Header/><soapenv:Body><ser:consultarProcesso>'
    + t('idConsultante', cpf) + t('senhaConsultante', senha) + t('numeroProcesso', numero)
    + t('movimentos', String(!!movimentos)) + t('incluirCabecalho', String(!!cabecalho)) + t('incluirDocumentos', String(!!documentos))
    + idsDocumentos.map((id) => t('documento', id)).join('')
    + '</ser:consultarProcesso></soapenv:Body></soapenv:Envelope>';
}

// resposta MTOM (multipart/related): devolve o XML e os anexos por Content-ID
export function separarMtom(corpo, contentType) {
  const b = (String(contentType).match(/boundary="?([^";]+)"?/i) || [])[1];
  if (!/multipart\/related/i.test(contentType) || !b) return { xml: corpo.toString('utf8'), anexos: new Map() };
  // a fronteira vale só no começo de linha ("\r\n--fronteira"): um "--fronteira" dentro do binário não corta o anexo
  const primeira = Buffer.from(`--${b}`);
  const sep = Buffer.from(`\r\n--${b}`);
  const partes = [];
  let i = corpo.indexOf(primeira);
  let tamSep = primeira.length;
  while (i !== -1) {
    const inicio = i + tamSep;
    if (corpo.slice(inicio, inicio + 2).toString() === '--') break;
    const prox = corpo.indexOf(sep, inicio);
    if (prox === -1) break;
    partes.push(corpo.slice(inicio, prox));
    i = prox;
    tamSep = sep.length;
  }
  const anexos = new Map();
  let xml = null;
  for (const p of partes) {
    const fim = p.indexOf('\r\n\r\n');
    if (fim === -1) continue;
    const cab = p.slice(0, fim).toString('latin1');
    let dados = p.slice(fim + 4);
    if (/content-transfer-encoding:\s*base64/i.test(cab)) dados = Buffer.from(dados.toString('latin1').replace(/\s+/g, ''), 'base64');
    const cid = (cab.match(/content-id:\s*<?([^>\r\n]+)>?/i) || [])[1];
    if (xml === null && /xml/i.test(cab)) xml = dados.toString('utf8');
    else if (cid) anexos.set(cid.trim(), dados);
  }
  return { xml: xml || '', anexos };
}

// lê a resposta do consultarProcesso
export function lerResposta(xml, anexos = new Map(), { fuso = '-03:00' } = {}) {
  const doc = lerXml(xml);
  const falta = buscar(doc, 'Fault');
  if (falta) throw new ErroMni(`O tribunal recusou: ${textoDe(buscar(falta, 'faultstring')) || 'erro no MNI'}`);
  const resp = buscar(doc, 'consultarProcessoResposta');
  if (!resp) throw new ErroMni('Resposta do MNI fora do formato esperado.', { temporario: true });
  const sucesso = textoDe(filho(resp, 'sucesso')) === 'true';
  const mensagem = textoDe(filho(resp, 'mensagem'));
  if (!sucesso) throw new ErroMni(mensagem ? `O tribunal respondeu: ${mensagem}` : 'O tribunal não devolveu o processo.');
  const proc = filho(resp, 'processo');
  const db = filho(proc, 'dadosBasicos');
  if (!db) throw new ErroMni('O tribunal não devolveu os dados do processo.');
  const conteudoDe = (doc) => {
    const c = filho(doc, 'conteudo');
    if (!c) return null;
    const inc = filho(c, 'Include');
    if (inc) return anexos.get(decodeURIComponent(String(inc.attrs.href || '').replace(/^cid:/, ''))) || null;
    const b = c.texto.replace(/\s+/g, '');
    return b ? Buffer.from(b, 'base64') : null;
  };
  const lerDoc = (d, vinculadoA = null) => ({
    id_documento: d.attrs.idDocumento, tipo: d.attrs.tipoDocumento || null, descricao: d.attrs.descricao || null,
    data_hora: dataHoraMni(d.attrs.dataHora, fuso), mimetype: d.attrs.mimetype || null,
    nivel_sigilo: d.attrs.nivelSigilo != null ? Number(d.attrs.nivelSigilo) : null, vinculado_a: vinculadoA, conteudo: conteudoDe(d),
  });
  const documentos = [];
  for (const d of filhos(proc, 'documento')) {
    if (!d.attrs.idDocumento) continue;
    documentos.push(lerDoc(d));
    for (const v of filhos(d, 'documentoVinculado')) if (v.attrs.idDocumento) documentos.push(lerDoc(v, d.attrs.idDocumento));
  }
  const valor = textoDe(filho(db, 'valorCausa'));
  return {
    mensagem,
    numero: db.attrs.numero || null,
    classe_codigo: db.attrs.classeProcessual ? Number(db.attrs.classeProcessual) : null,
    codigo_localidade: db.attrs.codigoLocalidade || null,
    competencia: db.attrs.competencia ? Number(db.attrs.competencia) : null,
    nivel_sigilo: db.attrs.nivelSigilo != null ? Number(db.attrs.nivelSigilo) : null,
    data_ajuizamento: dataHoraMni(db.attrs.dataAjuizamento, fuso),
    valor_causa: valor && !Number.isNaN(Number(valor)) ? Number(valor) : null,
    orgao_julgador: filho(db, 'orgaoJulgador') ? { codigo: filho(db, 'orgaoJulgador').attrs.codigoOrgao || null, nome: filho(db, 'orgaoJulgador').attrs.nomeOrgao || null,
      instancia: filho(db, 'orgaoJulgador').attrs.instancia || null } : null,
    assuntos: filhos(db, 'assunto').map((a) => ({ codigo: Number(textoDe(filho(a, 'codigoNacional'))) || null, principal: a.attrs.principal === 'true' })).filter((a) => a.codigo),
    partes: filhos(db, 'polo').flatMap((p) => filhos(p, 'parte').map((pt) => {
      const pessoa = filho(pt, 'pessoa');
      return {
        polo: p.attrs.polo || null, nome: pessoa?.attrs.nome || null, tipo_pessoa: pessoa?.attrs.tipoPessoa || null,
        // como o cadastro de clientes guarda (maiúsculas, sem pontuação): o CNPJ alfanumérico casa com o cliente
        documento: (pessoa?.attrs.numeroDocumentoPrincipal || '').toUpperCase().replace(/[^0-9A-Z]/g, '') || null,
        advogados: filhos(pt, 'advogado').map((a) => ({ nome: a.attrs.nome || null, oab: a.attrs.inscricao || null, tipo: a.attrs.tipoRepresentante || null })),
      };
    })).filter((p) => p.nome),
    movimentos: filhos(proc, 'movimento').map((mv) => ({
      data_hora: dataHoraMni(mv.attrs.dataHora, fuso), codigo: Number(filho(mv, 'movimentoNacional')?.attrs.codigoNacional) || null,
      complementos: [...filhos(mv, 'complemento'), ...filhos(filho(mv, 'movimentoNacional'), 'complemento')].map(textoDe).filter(Boolean),
    })),
    documentos,
  };
}

// ---------- chamada ----------
const MSG_BLOQUEIO = 'O tribunal bloqueia o acesso ao MNI vindo de fora (só libera para quem ele credenciou). Não é erro de senha: peça ao tribunal o credenciamento para o MNI.';
// acao: operação do serviço (SOAPAction). Todo erro sai com `enviado` = o pedido chegou a ser escrito inteiro na conexão
// (para o protocolo, conexão caída DEPOIS disso é "talvez tenha entrado", e não pode ser repetida às cegas).
export function chamarMni({ endpoint, xml, pfx = null, pfxSenha = null, tempoMs = 60000, limite = LIMITE_CONSULTA, prazoTotalMs = 120000, acao = 'consultarProcesso' }) {
  const url = validarEndpoint(endpoint);
  return new Promise((ok, erro) => {
    let feito = false;
    let enviado = false;
    const terminar = (fn, v) => { if (!feito) { feito = true; clearTimeout(prazo); if (v instanceof Error) v.enviado = enviado; fn(v); } };
    const opcoes = {
      method: 'POST', timeout: tempoMs,
      headers: { 'Content-Type': 'text/xml; charset=utf-8', SOAPAction: `"${NS_SERVICO}${acao}"`, 'Content-Length': Buffer.byteLength(xml) },
      ...(pfx ? { pfx, passphrase: pfxSenha } : {}),
      ...(modoTeste() && process.env.MNI_CA_TESTE ? { ca: process.env.MNI_CA_TESTE } : {}),
    };
    let respondeu = false;
    const req = https.request(url, opcoes, (res) => {
      respondeu = true;
      const pedacos = [];
      let tam = 0;
      res.on('data', (p) => { tam += p.length; if (tam > limite) { req.destroy(new ErroMni('Resposta do tribunal grande demais.')); return; } pedacos.push(p); });
      // resposta cortada no meio: sem isso a promessa ficava pendurada para sempre
      res.on('aborted', () => terminar(erro, new ErroMni('O tribunal cortou a resposta.', { temporario: true })));
      res.on('error', () => terminar(erro, new ErroMni('O tribunal cortou a resposta.', { temporario: true })));
      res.on('end', () => {
        const corpo = Buffer.concat(pedacos);
        // SOAP manda erro com HTTP 500 e um Fault no corpo: deixa o leitor explicar
        const inicio = corpo.toString('utf8', 0, 4000);
        if (res.statusCode >= 400 && !/Fault/.test(inicio)) {
          // 403 com página HTML (ex.: "Access Denied" da Akamai) não é a senha: é o tribunal barrando o MNI para quem ele
          // não credenciou. Com isso o advogado não fica trocando senha à toa.
          const barrado = res.statusCode === 403 && /<html|access denied|edgesuite|cloudflare/i.test(inicio);
          return terminar(erro, new ErroMni(barrado ? MSG_BLOQUEIO
            : res.statusCode === 401 || res.statusCode === 403 ? 'O tribunal recusou o acesso (confira CPF, senha e certificado).'
              : `O tribunal respondeu HTTP ${res.statusCode}.`, { temporario: res.statusCode >= 500 || res.statusCode === 429, status: res.statusCode }));
        }
        try { terminar(ok, separarMtom(corpo, res.headers['content-type'] || '')); } catch { terminar(erro, new ErroMni('Resposta do tribunal fora do formato esperado.', { temporario: true })); }
      });
    });
    // prazo TOTAL (o timeout do socket só mede silêncio: um tribunal mandando aos poucos passaria dele)
    const prazo = setTimeout(() => req.destroy(new ErroMni('O tribunal não terminou de responder a tempo.', { temporario: true })), prazoTotalMs);
    // conexão aberta e nenhuma resposta: é como o tribunal que barra o MNI costuma se comportar com quem não credenciou
    req.on('timeout', () => req.destroy(new ErroMni(respondeu ? 'O tribunal não respondeu a tempo.'
      : `O tribunal não respondeu: o MNI pode estar fora do ar ou ${MSG_BLOQUEIO.charAt(0).toLowerCase()}${MSG_BLOQUEIO.slice(1)}`, { temporario: true })));
    req.on('error', (e) => terminar(erro, e instanceof ErroMni ? e : new ErroMni(/certificate|handshake|ssl|tls/i.test(e.message)
      ? 'Falha na conexão segura com o tribunal (o certificado pode ser exigido ou estar vencido).' : 'Sem conexão com o tribunal.', { temporario: true })));
    req.on('close', () => terminar(erro, new ErroMni('A conexão com o tribunal caiu.', { temporario: true })));
    req.on('finish', () => { enviado = true; });
    req.end(xml);
  });
}

// Limites no servidor inteiro: até 4 consultas ao tribunal ao mesmo tempo e poucos downloads de documento (cada um pode
// ocupar dezenas de MB). Fila curta: passou dela, responde "tente de novo" em vez de empilhar conexões do banco.
function limitador(simultaneas, filaMax) {
  let ativas = 0;
  const fila = [];
  const soltar = () => { ativas--; const p = fila.shift(); if (p) { ativas++; p(); } };
  return async (fn) => {
    if (ativas >= simultaneas) {
      if (fila.length >= filaMax) throw new ErroMni('Muitas consultas ao tribunal agora. Tente de novo em instantes.', { temporario: true });
      await new Promise((ok) => fila.push(ok));
    } else ativas++;
    try { return await fn(); } finally { soltar(); }
  };
}
const naVezConsulta = limitador(4, 8);
// download de documento: 1 por tribunal (fila de 2), para um tribunal lento (até 120 s por download) não travar os
// downloads de todos os escritórios nos outros tribunais; e no máximo 3 ao mesmo tempo no servidor (memória)
const naVezDocumentoServidor = limitador(3, 6);
const filasDocumento = new Map();
function naVezDocumento(endpoint, fn) {
  let chave;
  try { chave = new URL(endpoint).host; } catch { chave = ''; }
  let fila = filasDocumento.get(chave);
  if (!fila) { fila = limitador(1, 2); filasDocumento.set(chave, fila); }
  return fila(() => naVezDocumentoServidor(fn));
}

export async function consultarProcessoMni({ endpoint, cpf, senha, pfx, pfxSenha, numero, movimentos = true, idsDocumentos = [], fuso = '-03:00' }) {
  const comDocumento = idsDocumentos.length > 0;
  const xml = envelopeConsulta({ cpf, senha, numero, movimentos, cabecalho: true, documentos: comDocumento, idsDocumentos });
  const executar = async () => {
    const { xml: resposta, anexos } = await chamarMni({ endpoint, xml, pfx, pfxSenha, limite: comDocumento ? LIMITE_DOCUMENTO : LIMITE_CONSULTA });
    return lerRespostaSegura(resposta, anexos, { fuso });
  };
  return comDocumento ? naVezDocumento(endpoint, executar) : naVezConsulta(executar);
}

// lerResposta que nunca lança erro que não seja ErroMni (resposta estranha = erro do tribunal, nunca 500 do Rito)
export function lerRespostaSegura(xml, anexos, opcoes) {
  try {
    return lerResposta(xml, anexos, opcoes);
  } catch (e) {
    if (e instanceof ErroMni) throw e;
    throw new ErroMni('Resposta do tribunal fora do formato esperado.', { temporario: true });
  }
}

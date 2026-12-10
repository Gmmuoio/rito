// Leitura dos autos: o advogado pergunta algo sobre o processo e o Rito responde com base nos DOCUMENTOS dos autos,
// citando a peça e a página. Em vez de mandar o PDF inteiro para a IA (que pula decisão, troca data e inventa
// fundamento em arquivo de centenas de páginas), o Rito:
//   1. baixa pelo MNI só os documentos escolhidos (ou os mais prováveis para a pergunta), com a credencial do advogado;
//   2. converte no próprio servidor: PDF com o pdf.js (Mozilla, sem rede) e HTML do editor do PJe para texto, página a
//      página; tira cabeçalho, rodapé e carimbo de assinatura que se repetem; nada de OCR na nuvem;
//   3. parte em trechos, guarda a peça e a página de cada um e escolhe os que mais respondem à pergunta;
//   4. manda à IA só esses trechos, numerados, pedindo que cite [n] em cada afirmação e diga "não encontrei" quando a
//      resposta não estiver neles. Citação para trecho que não existe some; resposta com número que não está nos
//      trechos é descartada (fica a lista de trechos, que já responde muita coisa).
// O documento NÃO é gravado no Rito: o texto convertido fica só na memória, por 10 minutos, para a pergunta seguinte
// sobre o mesmo processo não baixar tudo de novo. Cada download fica no registro de acessos ao MNI.
import { linha, linhas, query, ctx } from './db.js';
import { falha } from './http.js';
import { exigirAdvogado } from './auth.js';
import { decifrar, CONTEXTO } from './segredos.js';
import { consultarProcessoMni, ErroMni } from './mni.js';
import { fusoDoTribunal, comVagaMni, comPrazo } from './mni-gravar.js';
import { iaConfiavel } from './analise.js';
import { lerPdfEmWorker, ErroLeitura } from './pdf-worker.js';

const MAX_DOCUMENTOS = 8;            // por pergunta
// A pergunta roda dentro do comConta da requisição (server.js): a conexão do banco fica presa enquanto os documentos
// descem do tribunal. Por isso há prazo total e teto de bytes; o que não coube volta como "não lido" (não trava a API).
const PRAZO_PERGUNTA_MS = Number(process.env.AUTOS_PRAZO_MS) || 90000;
const MAX_BYTES_PERGUNTA = 60 * 1024 * 1024;
const MAX_PAGINAS = 1500;            // por documento
const TAM_TRECHO = 1400;             // caracteres
const ORCAMENTO_IA = 14000;          // caracteres de trechos enviados à IA
const MAX_TRECHOS = 12;
const CACHE_MS = 10 * 60000;
const MAX_CACHE = 40;

// ---------- conversão ----------
// O pdf.js roda num worker_thread com teto de memória e de tempo (src/pdf-worker.js), nunca no event loop da API.
export { ErroLeitura };

/** PDF → lista de páginas (texto). Sem texto em nenhuma página = documento escaneado (o Rito não faz OCR). */
export async function paginasDoPdf(buf, { tempoMs } = {}) {
  return lerPdfEmWorker(buf, { maxPaginas: MAX_PAGINAS, ...(tempoMs ? { tempoMs } : {}) });
}

const ENTIDADES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ordm: 'º', ordf: 'ª', sect: '§', ccedil: 'ç', atilde: 'ã', otilde: 'õ',
  aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', acirc: 'â', ecirc: 'ê', ocirc: 'ô', agrave: 'à', Ccedil: 'Ç', Atilde: 'Ã', Aacute: 'Á', Eacute: 'É', Iacute: 'Í', Oacute: 'Ó', Uacute: 'Ú', Ecirc: 'Ê' };
/** HTML do editor do PJe → texto (uma "página" só) */
export function textoDoHtml(html) {
  return String(html)
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6]|table|blockquote)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Math.min(Number(n), 0x10ffff)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(Math.min(parseInt(n, 16), 0x10ffff)))
    .replace(/&([a-z]+);/gi, (m, n) => ENTIDADES[n] ?? m);
}

const normalizarLinha = (l) => l.replace(/\d+/g, '#').replace(/\s+/g, ' ').trim().toLowerCase();
// carimbo do PJe que vem em toda página ("Assinado eletronicamente por ... Número do documento: ...")
const CARIMBO = /^(assinado eletronicamente por|documento assinado eletronicamente|este documento foi gerado pelo usu[aá]rio|n[uú]mero do (processo|documento)\s*:|https?:\/\/pje|num\.\s*\d+\s*-\s*p[aá]g\.)/i;

/** tira linhas que se repetem no topo/rodapé de muitas páginas e os carimbos de assinatura */
export function limparPaginas(paginas) {
  const conta = new Map();
  const bordas = paginas.map((p) => {
    const ls = p.split('\n').map((l) => l.trim()).filter(Boolean);
    const b = new Set([...ls.slice(0, 3), ...ls.slice(-3)].map(normalizarLinha).filter(Boolean));
    for (const x of b) conta.set(x, (conta.get(x) || 0) + 1);
    return ls;
  });
  const limite = paginas.length >= 3 ? Math.ceil(paginas.length * 0.5) : Infinity;
  return bordas.map((ls) => ls
    .filter((l) => !CARIMBO.test(l) && !((conta.get(normalizarLinha(l)) || 0) >= limite))
    .join('\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim());
}

/** documento baixado → páginas limpas; null quando o formato não é lido (imagem, áudio...) */
export async function converterDocumento(conteudo, mimetype, { tempoMs } = {}) {
  const tipo = String(mimetype || '').toLowerCase();
  const ehPdf = tipo.includes('pdf') || conteudo.subarray(0, 5).toString('latin1') === '%PDF-';
  let paginas;
  if (ehPdf) paginas = await paginasDoPdf(conteudo, { tempoMs });
  else if (tipo.includes('html') || /^\s*<(!doctype|html|p|div|body)/i.test(conteudo.subarray(0, 200).toString('utf8'))) paginas = [textoDoHtml(conteudo.toString('utf8'))];
  else if (tipo.startsWith('text/')) paginas = [conteudo.toString('utf8')];
  else return null;
  return limparPaginas(paginas);
}

// ---------- CPF/CNPJ ----------
// CNPJ alfanumérico (IN RFB 2.229/2024): 12 posições de letra maiúscula ou dígito + 2 dígitos verificadores
const CNPJ_FORMATADO = /\b[0-9A-Z]{2}\.[0-9A-Z]{3}\.[0-9A-Z]{3}\/[0-9A-Z]{4}-\d{2}\b/g;
// número logo depois da palavra CPF/CNPJ, com até 20 caracteres que não são dígito no meio ("CPF/MF sob o n.º ",
// "CNPJ nº ", "CPF: "); o número pode vir com ou sem pontuação
const CPF_ROTULADO = /(\bCPF\D{0,20}?)(\d{3}\.?\d{3}\.?\d{3}-?\d{2})(?![\dA-Za-z])/gi;
const CNPJ_ROTULADO = /(\b[Cc][Nn][Pp][Jj]\D{0,20}?)([0-9A-Z]{2}\.?[0-9A-Z]{3}\.?[0-9A-Z]{3}\/?[0-9A-Z]{4}-?\d{2})(?![\dA-Za-z])/g;
const estrelas = (s) => s.replace(/[0-9A-Za-z]/g, '*');

/** CPF e CNPJ (numérico e alfanumérico) mascarados: no texto do acervo e nos trechos que vão para a IA */
export function mascararDocumentos(texto) {
  return String(texto)
    .replace(/\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g, '***.***.***-**')
    .replace(CNPJ_FORMATADO, '**.***.***/****-**')
    .replace(CPF_ROTULADO, (_, rotulo, num) => rotulo + estrelas(num))
    // alfanumérico sem pontuação só com o rótulo e com dígito na raiz (palavra em caixa alta não vira "CNPJ")
    .replace(CNPJ_ROTULADO, (m, rotulo, num) => (/\d/.test(num.slice(0, -2)) ? rotulo + estrelas(num) : m));
}

// ---------- trechos e busca ----------
export const semAcento = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const PARADAS = new Set(('a o as os de da do das dos e em no na nos nas um uma uns umas por para com sem que se ao aos foi ser sao esta este essa esse isso '
  + 'qual quais quando onde como porque processo autos sobre houve tem ha mais menos ja nao sim pelo pela pelos pelas seu sua seus suas').split(' '));
export const termos = (s) => semAcento(s).match(/[a-z0-9§]{2,}/g)?.filter((t) => !PARADAS.has(t)) || [];
// raiz curta: "condenou", "condenação", "condenado" casam
export const raiz = (t) => (t.length > 6 ? t.slice(0, 6) : t);

export function partirEmTrechos(doc, paginas) {
  const trechos = [];
  paginas.forEach((texto, i) => {
    let resto = texto;
    while (resto.length) {
      let corte = resto.length <= TAM_TRECHO ? resto.length : resto.lastIndexOf('\n', TAM_TRECHO);
      if (corte < TAM_TRECHO * 0.5) corte = resto.lastIndexOf(' ', TAM_TRECHO);
      if (corte <= 0) corte = Math.min(TAM_TRECHO, resto.length);
      const t = resto.slice(0, corte).trim();
      if (t.length >= 30) trechos.push({ documento: doc.id_documento, descricao: doc.descricao, tipo: doc.tipo, data: doc.data_hora, pagina: i + 1, texto: t });
      resto = resto.slice(corte);
    }
  });
  return trechos;
}

/** ordena os trechos pela pergunta (BM25 simples sobre raízes); decisões e sentenças ganham um empurrão leve */
export function escolherTrechos(trechos, pergunta, { orcamento = ORCAMENTO_IA, max = MAX_TRECHOS } = {}) {
  const q = [...new Set(termos(pergunta).map(raiz))];
  if (!trechos.length) return [];
  const docsT = trechos.map((t) => termos(t.texto).map(raiz));
  const media = docsT.reduce((s, d) => s + d.length, 0) / docsT.length || 1;
  const df = new Map(q.map((x) => [x, docsT.filter((d) => d.includes(x)).length]));
  const N = trechos.length;
  const pont = trechos.map((t, i) => {
    const d = docsT[i];
    // palavra que é o nome da própria peça ("sentença" num trecho da sentença) serviu para escolher o documento, não o trecho
    const doNome = new Set(termos(`${t.tipo || ''} ${t.descricao || ''}`).map(raiz));
    let s = 0;
    for (const x of q) {
      if (doNome.has(x)) continue;
      const f = d.filter((y) => y === x).length;
      if (!f) continue;
      const idf = Math.log(1 + (N - df.get(x) + 0.5) / (df.get(x) + 0.5));
      s += idf * ((f * 2.2) / (f + 1.2 * (0.25 + 0.75 * (d.length / media))));
    }
    if (s > 0 && /senten|decis|acord|despacho/i.test(semAcento(`${t.tipo} ${t.descricao}`))) s *= 1.15;
    return { t, s };
  });
  const ordenados = pont.filter((x) => x.s > 0).sort((a, b) => b.s - a.s);
  const escolhidos = [];
  let usado = 0;
  for (const { t } of ordenados) {
    if (escolhidos.length >= max || usado + t.texto.length > orcamento) break;
    escolhidos.push(t);
    usado += t.texto.length;
  }
  return escolhidos;
}

/** sem lista do advogado: decisões/sentenças mais recentes + documentos cujo nome casa com a pergunta */
export function documentosProvaveis(lista, pergunta, max = MAX_DOCUMENTOS) {
  const q = new Set(termos(pergunta).map(raiz));
  const nota = (d) => {
    const nome = termos(`${d.tipo || ''} ${d.descricao || ''}`).map(raiz);
    let s = nome.filter((x) => q.has(x)).length * 3;
    if (/senten|decis|acord/.test(semAcento(`${d.tipo} ${d.descricao}`))) s += 2;
    if (/inicial|contesta|recurso|apela/.test(semAcento(`${d.tipo} ${d.descricao}`))) s += 1;
    return s;
  };
  return [...lista]
    .sort((a, b) => nota(b) - nota(a) || String(b.data_hora || '').localeCompare(String(a.data_hora || '')))
    .slice(0, max);
}

// ---------- IA ----------
export const SISTEMA_AUTOS = [
  'Você ajuda um advogado brasileiro a responder uma pergunta sobre um processo judicial usando SOMENTE os trechos dos autos',
  'recebidos. Cada trecho vem numerado como [n] com a peça e a página.',
  'Regras obrigatórias:',
  '- Responda em português do Brasil, direto, sem markdown, em até 12 linhas.',
  '- Depois de cada afirmação, cite o trecho entre colchetes, como [2] ou [1][4].',
  '- Use só o que está nos trechos. Não invente datas, valores, nomes, artigos, prazos ou decisões.',
  '- Se a resposta não estiver nos trechos, escreva exatamente: Não encontrei isso nos trechos lidos.',
  '- Se os trechos forem contraditórios ou ambíguos, diga isso e cite os dois.',
  '- Não dê opinião sobre chances nem calcule prazo.',
].join('\n');

const NAO_ACHOU = 'Não encontrei isso nos trechos lidos.';

/** rótulo de cada trecho para a IA: "peça (data), pág. p" (o acervo usa decisão + processo + tribunal) */
const rotuloAutos = (t) => `${t.descricao || t.tipo || 'Documento'}${t.data ? ` (${String(t.data).slice(0, 10)})` : ''}, pág. ${t.pagina}`;

export async function responderComIa(pergunta, trechos, { fetchFn, cfg, sistema = SISTEMA_AUTOS, rotulo = rotuloAutos, titulo = 'Trechos dos autos' } = {}) {
  const { gerarTexto, lerIa, PROVEDORES } = await import('./ia.js');
  const conf = cfg || (await lerIa());
  if (!conf || conf.provedor === 'nenhum') return { texto: null, aviso: 'A IA do escritório está desligada: veja abaixo os trechos que mais respondem à pergunta.' };
  if (!trechos.length) return { texto: NAO_ACHOU, citacoes: [] };
  const fatos = trechos.map((t, i) => `[${i + 1}] ${rotulo(t)}:\n${t.texto}`).join('\n\n');
  const gerado = await gerarTexto({ sistema, usuario: `Pergunta: ${pergunta}\n\n${titulo}:\n${fatos}` }, { fetchFn, cfg: conf });
  const nome = PROVEDORES[conf.provedor]?.nome ?? conf.provedor;
  if (!gerado) return { texto: null, aviso: `A IA (${nome}) não respondeu agora: veja abaixo os trechos que mais respondem à pergunta.` };
  // tira citação para trecho que não existe; a conferência de números ignora os próprios marcadores [n]
  const limpo = gerado.trim().replace(/\[(\d+)\]/g, (m, n) => (Number(n) >= 1 && Number(n) <= trechos.length ? m : ''));
  const semMarcas = limpo.replace(/\[\d+\]/g, '');
  if (!iaConfiavel(`${pergunta}\n${fatos}`, semMarcas, { max: 4000 })) {
    return { texto: null, aviso: 'A resposta da IA trazia dado que não está nos trechos e foi descartada: veja os trechos abaixo.' };
  }
  const citadas = [...new Set([...limpo.matchAll(/\[(\d+)\]/g)].map((x) => Number(x[1])))].sort((a, b) => a - b);
  if (!citadas.length && !limpo.startsWith('Não encontrei')) {
    return { texto: null, aviso: 'A IA respondeu sem citar os autos e a resposta foi descartada: veja os trechos abaixo.' };
  }
  return { texto: limpo, citacoes: citadas, provedor: nome };
}

// ---------- cache em memória (o texto não vai para o banco) ----------
const cache = new Map(); // conta:usuario:processo:documento → { paginas, ate }
function doCache(chave) {
  const c = cache.get(chave);
  if (!c) return null;
  if (c.ate < Date.now()) { cache.delete(chave); return null; }
  return c.paginas;
}
function guardar(chave, paginas) {
  cache.delete(chave);
  cache.set(chave, { paginas, ate: Date.now() + CACHE_MS });
  while (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value);
}
export function _limparCacheAutos() { cache.clear(); }

// ---------- credencial do PJe (pessoal: só quem cadastrou usa) ----------
export async function credencialPje(u, tribunal) {
  const c = await linha('SELECT * FROM credenciais_mni WHERE usuario_id = $1 AND tribunal = $2', [u.id, tribunal]);
  if (!c) return null;
  const k = CONTEXTO.pje(c.conta_id, c.usuario_id);
  return {
    endpoint: c.endpoint, cpf: c.cpf, senha: decifrar(c.senha_cifrada, k),
    pfx: c.pfx_cifrado ? Buffer.from(decifrar(c.pfx_cifrado, k) || '', 'base64') : null, pfxSenha: decifrar(c.pfx_senha_cifrada, k),
  };
}

// ---------- rota ----------
// POST /api/processos/:id/autos/perguntar { pergunta, documentos?: [id_documento] }
export async function rotasAutos(req, caminho, corpo, u, _params, { fetchFn, baixar = consultarProcessoMni } = {}) {
  const r = caminho.match(/^\/api\/processos\/(\d+)\/autos\/perguntar$/);
  if (!r || req.method !== 'POST') return null;
  exigirAdvogado(u);
  if (u.via_token) falha(403, 'Leia os autos com login, não com token de API.');
  const pergunta = String(corpo?.pergunta || '').trim();
  if (pergunta.length < 5) falha(400, 'Escreva a pergunta (ex.: "qual foi o valor da condenação na sentença?").');
  if (pergunta.length > 600) falha(400, 'Pergunta longa demais (até 600 caracteres).');

  const p = await linha('SELECT id, numero_limpo, tribunal, nivel_sigilo FROM processos WHERE id = $1', [Number(r[1])]);
  if (!p) falha(404, 'Processo não encontrado.');
  if (Number(p.nivel_sigilo) > 0) falha(403, 'Processo em segredo de justiça: o Rito não lê os documentos. Consulte no PJe.');
  const lista = await linhas(`SELECT id_documento, tipo, descricao, data_hora, mimetype, nivel_sigilo FROM processo_documentos
    WHERE processo_id = $1 AND COALESCE(nivel_sigilo, 0) = 0 ORDER BY data_hora DESC NULLS LAST`, [p.id]);
  if (!lista.length) falha(409, 'Ainda não há lista de documentos deste processo: consulte o processo pelo MNI antes.');

  const pedidos = Array.isArray(corpo?.documentos) ? corpo.documentos.map(String).filter((x) => /^[A-Za-z0-9._-]{1,80}$/.test(x)) : [];
  const escolhidos = pedidos.length
    ? lista.filter((d) => pedidos.includes(d.id_documento)).slice(0, MAX_DOCUMENTOS)
    : documentosProvaveis(lista, pergunta);
  if (!escolhidos.length) falha(400, 'Nenhum dos documentos escolhidos está na lista deste processo.');

  const cred = await credencialPje(u, p.tribunal);
  const fuso = await fusoDoTribunal(p.tribunal);
  const contaId = ctx()?.contaId ?? u.conta_id;

  const lidos = [];
  let trechos = [];
  const faltando = escolhidos.filter((d) => !doCache(`${contaId}:${u.id}:${p.id}:${d.id_documento}`));
  if (faltando.length && !cred) falha(409, `Cadastre a sua credencial do PJe do ${String(p.tribunal).toUpperCase()} (Configurações > Tribunais) para ler os autos.`);
  const ler = async () => {
    const prazo = Date.now() + PRAZO_PERGUNTA_MS;
    let bytes = 0;
    for (const d of escolhidos) {
      const chave = `${contaId}:${u.id}:${p.id}:${d.id_documento}`;
      let paginas = doCache(chave);
      const info = { id_documento: d.id_documento, descricao: d.descricao, tipo: d.tipo, data: d.data_hora, paginas: 0, situacao: 'lido' };
      if (!paginas) {
        // sem tempo ou sem orçamento de bytes: os que faltam ficam para a próxima pergunta (os lidos já estão no cache)
        if (Date.now() >= prazo) { lidos.push({ ...info, situacao: 'erro', erro: 'Não lido: o tempo da pergunta acabou. Pergunte de novo para ler os que faltaram.' }); continue; }
        if (bytes >= MAX_BYTES_PERGUNTA) { lidos.push({ ...info, situacao: 'erro', erro: 'Não lido: os documentos desta pergunta já somam 60 MB. Escolha menos documentos.' }); continue; }
        let res;
        try {
          // só a descida pela rede corre contra o prazo (o registro no banco vem depois, aqui mesmo)
          res = await comPrazo(baixar({ ...cred, numero: p.numero_limpo, movimentos: false, idsDocumentos: [d.id_documento], fuso }), prazo - Date.now());
        } catch (e) {
          const msg = e instanceof ErroMni ? e.message : 'Falha ao baixar.';
          await query('INSERT INTO mni_acessos (usuario_id, processo_id, acao, id_documento, ok, erro) VALUES ($1, $2, $3, $4, false, $5)', [u.id, p.id, 'documento', d.id_documento, msg]);
          lidos.push({ ...info, situacao: 'erro', erro: msg });
          continue;
        }
        const doc = res.documentos.find((x) => x.id_documento === d.id_documento && x.conteudo);
        await query('INSERT INTO mni_acessos (usuario_id, processo_id, acao, id_documento, ok, erro) VALUES ($1, $2, $3, $4, $5, $6)',
          [u.id, p.id, 'documento', d.id_documento, !!doc, doc ? null : 'sem conteúdo']);
        if (!doc) { lidos.push({ ...info, situacao: 'erro', erro: 'O tribunal não devolveu o conteúdo (pode ser sigiloso para o seu acesso).' }); continue; }
        bytes += doc.conteudo.length;
        if (bytes > MAX_BYTES_PERGUNTA) { lidos.push({ ...info, situacao: 'erro', erro: 'Não lido: os documentos desta pergunta passaram de 60 MB. Escolha menos documentos.' }); continue; }
        try {
          paginas = await converterDocumento(doc.conteudo, doc.mimetype || d.mimetype, { tempoMs: Math.max(1000, Math.min(30000, prazo - Date.now())) });
        } catch (e) {
          lidos.push({ ...info, situacao: 'erro', erro: e instanceof ErroLeitura ? e.message : 'Não foi possível ler o arquivo.' });
          continue;
        }
        if (!paginas) { lidos.push({ ...info, situacao: 'formato', erro: 'Formato sem texto (imagem, áudio ou vídeo).' }); continue; }
        guardar(chave, paginas);
      }
      info.paginas = paginas.length;
      if (!paginas.some((x) => x.trim().length > 20)) { lidos.push({ ...info, situacao: 'escaneado', erro: 'Documento escaneado, sem texto: o Rito não faz OCR.' }); continue; }
      lidos.push(info);
      trechos = trechos.concat(partirEmTrechos(d, paginas));
    }
  };
  // tudo no cache: não usa o tribunal nem ocupa vaga de leitura pelo MNI
  if (faltando.length) await comVagaMni(ler, () => falha(503, 'Muitas leituras dos autos ao mesmo tempo no servidor: tente de novo em instantes.'));
  else await ler();
  if (!lidos.some((x) => x.situacao === 'lido')) {
    return [200, { resposta: null, aviso: 'Nenhum documento pôde ser lido.', documentos: lidos, trechos: [] }];
  }
  const melhores = escolherTrechos(trechos, pergunta);
  // para a IA (serviço externo) o CPF/CNPJ das partes vai mascarado; o advogado vê os trechos como estão nos autos
  const ia = await responderComIa(pergunta, melhores.map((t) => ({ ...t, texto: mascararDocumentos(t.texto) })), { fetchFn });
  return [200, {
    resposta: ia.texto,
    citacoes: ia.citacoes || [],
    provedor: ia.provedor || null,
    aviso: ia.aviso || (melhores.length ? null : 'Nenhum trecho dos documentos lidos fala disso: tente outras palavras ou escolha outros documentos.'),
    documentos: lidos,
    trechos: melhores.map((t, i) => ({ n: i + 1, id_documento: t.documento, descricao: t.descricao, tipo: t.tipo, data: t.data, pagina: t.pagina, texto: t.texto })),
  }];
}

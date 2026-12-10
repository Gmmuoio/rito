// Importa um modelo de peça a partir de um arquivo do escritório: Word (.docx), texto (.txt) ou Markdown (.md).
// Vira o documento do editor (blocos e trechos, src/pecas-doc.js): títulos, citação longa, listas, negrito/itálico/
// sublinhado, alinhamento, quebra de página e imagens PNG/JPEG. Os campos {{...}} ficam como estão e os marcadores
// comuns de modelo ("[NOME DO CLIENTE]", "«VARA»", "<<CPF>>") viram campos que o Rito preenche ou destaca.
// Nada aqui executa o arquivo: o .docx é lido como ZIP + XML, com limites de tamanho (inclusive descompactado).
import zlib from 'node:zlib';
import { falha } from './http.js';
import { validarDoc, medidasImagem, LIMITE_IMAGEM } from './pecas-doc.js';

export const LIMITE_ARQUIVO = 5 * 1024 * 1024; // o arquivo como veio
const LIMITE_DESCOMPACTADO = 40 * 1024 * 1024; // soma do que sai do ZIP (barra "zip bomb")
const LIMITE_ENTRADAS = 2000;

// ---------- ZIP (só leitura, com limites) ----------
export function lerZipSeguro(buf, { quer = () => true } = {}) {
  const assinatura = Buffer.from([0x50, 0x4b, 0x05, 0x06]);
  const fim = buf.lastIndexOf(assinatura);
  if (fim < 0 || fim + 22 > buf.length) falha(400, 'O arquivo não é um .docx válido (ZIP corrompido).');
  const total = buf.readUInt16LE(fim + 10);
  if (total > LIMITE_ENTRADAS) falha(400, 'O .docx tem arquivos internos demais.');
  let p = buf.readUInt32LE(fim + 16);
  let descompactado = 0;
  const out = {};
  for (let i = 0; i < total; i++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) falha(400, 'O arquivo não é um .docx válido (índice do ZIP corrompido).');
    const metodo = buf.readUInt16LE(p + 10);
    const tamComp = buf.readUInt32LE(p + 20), tam = buf.readUInt32LE(p + 24);
    const nLen = buf.readUInt16LE(p + 28), extra = buf.readUInt16LE(p + 30), coment = buf.readUInt16LE(p + 32), local = buf.readUInt32LE(p + 42);
    const nome = buf.subarray(p + 46, p + 46 + nLen).toString('utf8');
    p += 46 + nLen + extra + coment;
    if (!quer(nome) || nome.endsWith('/')) continue;
    if (local + 30 > buf.length) falha(400, 'O arquivo não é um .docx válido.');
    const ini = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const dados = buf.subarray(ini, ini + tamComp);
    descompactado += tam;
    if (descompactado > LIMITE_DESCOMPACTADO) falha(413, 'O .docx descompactado passa de 40 MB.');
    if (metodo === 0) out[nome] = Buffer.from(dados);
    else if (metodo === 8) {
      try { out[nome] = zlib.inflateRawSync(dados, { maxOutputLength: Math.min(LIMITE_DESCOMPACTADO, Math.max(tam, 1) + 1024) }); }
      catch { falha(400, `Não foi possível ler "${nome}" dentro do .docx.`); }
    } else falha(400, 'O .docx usa uma compressão que o Rito não lê.');
  }
  return out;
}

// ---------- XML do Word ----------
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const desescapar = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
  if (e[0] === '#') { const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1)); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ''; }
  return ENT[e.toLowerCase()] ?? m;
});
const atributo = (tag, nome) => new RegExp(`\\b${nome}="([^"]*)"`).exec(tag)?.[1];
const ligado = (rpr, tag) => { const m = new RegExp(`<w:${tag}(\\s[^>]*)?/?>`).exec(rpr); if (!m) return false; const v = atributo(m[0], 'w:val'); return !v || !/^(0|false|off|none)$/i.test(v); };

// estilos: id → { nome, nivel (título), citacao }
function lerEstilos(xml = '') {
  const estilos = {};
  for (const m of xml.matchAll(/<w:style\b([^>]*)>([\s\S]*?)<\/w:style>/g)) {
    const id = atributo(m[1], 'w:styleId');
    if (!id) continue;
    const nome = desescapar(atributo(/<w:name\b[^>]*>/.exec(m[2])?.[0] ?? '', 'w:val') ?? id);
    const lvl = atributo(/<w:outlineLvl\b[^>]*>/.exec(m[2])?.[0] ?? '', 'w:val');
    const t = /(?:heading|t[ií]tulo|titulo)\s*([1-9])/i.exec(nome) || /^(?:heading|ttulo|titulo)([1-9])$/i.exec(id);
    estilos[id] = {
      nome,
      nivel: t ? Number(t[1]) : (lvl !== undefined && Number(lvl) <= 2 ? Number(lvl) + 1 : null),
      citacao: /quote|cita[cç][aã]o|citacao/i.test(`${nome} ${id}`),
      lista: /list|lista/i.test(`${nome} ${id}`),
    };
  }
  return estilos;
}

// numeração: numId → ordenada? (o nível 0 decide: bullet = marcador, o resto = a), b), c) no editor)
function lerNumeracao(xml = '') {
  const abstratos = {};
  for (const m of xml.matchAll(/<w:abstractNum\b([^>]*)>([\s\S]*?)<\/w:abstractNum>/g)) {
    const fmt = atributo(/<w:numFmt\b[^>]*>/.exec(m[2])?.[0] ?? '', 'w:val');
    abstratos[atributo(m[1], 'w:abstractNumId')] = fmt !== 'bullet';
  }
  const nums = {};
  for (const m of xml.matchAll(/<w:num\b([^>]*)>([\s\S]*?)<\/w:num>/g)) {
    nums[atributo(m[1], 'w:numId')] = abstratos[atributo(/<w:abstractNumId\b[^>]*>/.exec(m[2])?.[0] ?? '', 'w:val')] ?? true;
  }
  return nums;
}

const lerRels = (xml = '') => Object.fromEntries([...xml.matchAll(/<Relationship\b([^>]*)\/?>/g)].map((m) => [atributo(m[1], 'Id'), atributo(m[1], 'Target')]));
const JC = { left: 'esquerda', start: 'esquerda', center: 'centro', right: 'direita', end: 'direita', both: 'justificado', distribute: 'justificado' };
const EMU_TEXTO = 16 * 360000; // largura útil ABNT (21 − 3 − 2 cm), para converter o tamanho da imagem em %

// um parágrafo do Word → partes: [{ trechos }, { quebra }, { imagem: { rid, cx } }]
function lerParagrafo(xml) {
  const ppr = /<w:pPr>([\s\S]*?)<\/w:pPr>/.exec(xml)?.[1] ?? '';
  const info = {
    estilo: atributo(/<w:pStyle\b[^>]*>/.exec(ppr)?.[0] ?? '', 'w:val'),
    jc: JC[atributo(/<w:jc\b[^>]*>/.exec(ppr)?.[0] ?? '', 'w:val')],
    numId: atributo(/<w:numId\b[^>]*>/.exec(ppr)?.[0] ?? '', 'w:val'),
    quebraAntes: /<w:pageBreakBefore(\s[^>]*)?\/>/.test(ppr) && ligado(ppr, 'pageBreakBefore'),
    lvl: atributo(/<w:outlineLvl\b[^>]*>/.exec(ppr)?.[0] ?? '', 'w:val'),
  };
  const corpo = xml.replace(/<w:pPr>[\s\S]*?<\/w:pPr>/, '').replace(/<w:del\b[\s\S]*?<\/w:del>/g, ''); // texto apagado no controle de alterações sai
  const partes = [];
  let trechos = [];
  const fecharTexto = () => { if (trechos.length) partes.push({ trechos }); trechos = []; };
  for (const r of corpo.matchAll(/<w:r\b[^>]*>([\s\S]*?)<\/w:r>/g)) {
    const rpr = /<w:rPr>([\s\S]*?)<\/w:rPr>/.exec(r[1])?.[1] ?? '';
    const marca = { n: ligado(rpr, 'b'), i: ligado(rpr, 'i'), s: /<w:u\b/.test(rpr) && ligado(rpr, 'u') };
    for (const t of r[1].replace(/<w:rPr>[\s\S]*?<\/w:rPr>/, '').matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:t\s*\/>|<w:(tab|cr)\s*\/>|<w:br\b([^>]*)\/>|<w:drawing>([\s\S]*?)<\/w:drawing>/g)) {
      if (t[1] !== undefined) trechos.push({ x: desescapar(t[1]), ...marca });
      else if (t[2]) trechos.push({ x: t[2] === 'tab' ? ' ' : '\n', ...marca });
      else if (t[3] !== undefined) {
        if (/w:type="page"/.test(t[3])) { fecharTexto(); partes.push({ quebra: true }); } else trechos.push({ x: '\n', ...marca });
      } else if (t[4]) {
        const rid = /r:embed="([^"]+)"/.exec(t[4])?.[1];
        const cx = Number(/<wp:extent\b[^>]*cx="(\d+)"/.exec(t[4])?.[1]);
        if (rid) { fecharTexto(); partes.push({ imagem: { rid, cx } }); }
      }
    }
  }
  fecharTexto();
  return { info, partes };
}

// junta trechos vizinhos com a mesma marcação e tira as marcas falsas
function juntar(trechos) {
  const out = [];
  for (const t of trechos) {
    const x = { x: t.x };
    if (t.n) x.n = true; if (t.i) x.i = true; if (t.s) x.s = true;
    const u = out.at(-1);
    if (u && !!u.n === !!x.n && !!u.i === !!x.i && !!u.s === !!x.s) u.x += x.x; else out.push(x);
  }
  return out.filter((t) => t.x.length);
}
const textoDe = (c) => c.map((t) => t.x).join('');

// título "à moda antiga" (sem estilo): DOS FATOS, DO DIREITO, DOS PEDIDOS, PRELIMINARMENTE... em maiúsculas
const TITULO_SEM_ESTILO = /^(?:(?:[IVXL]+|\d+(?:\.\d+)*)\s*[-–—.)]\s*)?(?:D[OA]S?\s+\S|PRELIMINAR|S[IÍ]NTESE|M[EÉ]RITO|PEDIDOS?\b|CONCLUS|REQUERIMENTOS?\b|FUNDAMENTOS?\b|TUTELA|PROVAS?\b|VALOR DA CAUSA|GRATUIDADE)/;
const NUMERACAO_MANUAL = /^\s*(?:[IVXL]+|\d+(?:\.\d+)*)\s*[-–—.)]\s+/;
function pareceTitulo(c) {
  const t = textoDe(c).trim();
  if (t.length < 4 || t.length > 70 || /JUIZ|EXCELENT|EGR[EÉ]GIO/.test(t)) return false;
  const letras = t.replace(/[^\p{L}]/gu, '');
  return letras.length >= 4 && letras === letras.toUpperCase() && TITULO_SEM_ESTILO.test(t);
}

// ---------- marcadores de modelo → campos ----------
const MARCADOR = /\[([^\]\n]{2,60})\]|«([^»\n]{2,60})»|<<([^>\n]{2,60})>>/g;
const semAcento = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const CONHECIDOS = [
  [/(nome|qualifica).*(cliente|autor|requerente|reclamante|exequente|contratante|outorgante)|^(cliente|autor|requerente)$/, (s) => (/qualifica/.test(s) ? 'cliente.qualificacao' : 'cliente.nome')],
  [/^(cpf|cnpj|cpf\/cnpj|documento)( do cliente| do autor)?$/, () => 'cliente.documento'],
  [/endere/, () => 'cliente.endereco'],
  [/(n(u|ú)mero|n[ºo°]\.?)\s*(do\s*)?processo|^processo$|^cnj$/, () => 'processo.numero'],
  [/vara|ju[ií]zo/, () => 'processo.vara'],
  [/comarca/, () => 'processo.comarca'],
  [/r[eé]u|requerid|reclamad|executad|parte contr/, () => 'parte_contraria'],
  [/valor da causa/, () => 'valor_causa'],
  [/^cidade/, () => 'escritorio.cidade'],
  [/^data( por extenso)?$|^data atual$/, () => 'data_extenso'],
  [/^oab/, () => 'advogado.oab'],
  [/advogad/, () => 'advogado.nome'],
  [/escrit[oó]rio/, () => 'escritorio.nome'],
];
function campoDoMarcador(rotulo) {
  const s = semAcento(rotulo).replace(/\s+/g, ' ').trim();
  for (const [re, f] of CONHECIDOS) if (re.test(s)) return f(s);
  // campo do Rito só tem letras e "_" (sem acento e sem número)
  const slug = s.replace(/\d+/g, ' ').replace(/[^a-z]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40).replace(/_+$/, '');
  return slug.length >= 2 ? slug : null;
}
function converterMarcadores(blocos, trocas) {
  const trocar = (c) => c.map((t) => ({ ...t, x: t.x.replace(MARCADOR, (todo, a, b, d) => {
    const rot = a ?? b ?? d;
    // colchete também é usado no texto jurídico ([...], [sic], [grifo nosso], [Redação dada pela Lei...]): só vira campo
    // o que parece marcador de modelo (em maiúsculas ou com palavra típica); «...» e <<...>> sempre são marcadores
    if (a !== undefined) {
      if (/^\s*(?:\.{3}|…)\s*$/.test(rot) || /^(?:sic|grif|destaq|omissis|negrit|it[aá]lic|g\.\s*n|n\.\s*g|reda[cç][aã]o|vide|inclu[ií]d|revogad|vetad|nota)/i.test(rot.trim())) return todo;
      const letras = rot.replace(/[^\p{L}]/gu, '');
      const maiusculo = letras.length >= 2 && letras === letras.toUpperCase();
      if (!maiusculo && !CONHECIDOS.some(([re]) => re.test(semAcento(rot).trim()))) return todo;
    }
    const campo = campoDoMarcador(rot);
    if (!campo) return todo;
    trocas.set(todo, `{{${campo}}}`);
    return `{{${campo}}}`;
  }) }));
  return blocos.map((b) => (b.c ? { ...b, c: trocar(b.c) } : b.itens ? { ...b, itens: b.itens.map(trocar) } : b));
}

// ---------- .docx ----------
export function docxParaDoc(buf) {
  if (buf.length < 4 || buf.readUInt32LE(0) !== 0x04034b50) falha(400, 'O arquivo não é um .docx (Word 2007 ou mais novo). Arquivo .doc antigo: abra no Word e salve como .docx.');
  const z = lerZipSeguro(buf, { quer: (n) => /^word\/(document\.xml|styles\.xml|numbering\.xml|_rels\/document\.xml\.rels|media\/[^/]+)$/.test(n) });
  if (!z['word/document.xml']) falha(400, 'O .docx não tem o corpo do documento (word/document.xml).');
  const xml = z['word/document.xml'].toString('utf8');
  const estilos = lerEstilos(z['word/styles.xml']?.toString('utf8'));
  const numeracao = lerNumeracao(z['word/numbering.xml']?.toString('utf8'));
  const rels = lerRels(z['word/_rels/document.xml.rels']?.toString('utf8'));
  const temEstiloDeTitulo = Object.values(estilos).some((e) => e.nivel);
  const avisos = new Set();
  const corpo = /<w:body>([\s\S]*)<\/w:body>/.exec(xml)?.[1] ?? '';
  if (/<w:tbl>/.test(corpo)) avisos.add('O modelo tinha tabela: o texto das células entrou como parágrafos.');
  if (/<w:(?:txbxContent|pict)\b/.test(corpo)) avisos.add('Caixas de texto e desenhos antigos do Word não são importados.');

  const blocos = [];
  let lista = null; // { ordenada, numId, itens }
  const fecharLista = () => { if (lista) blocos.push({ t: 'lista', ordenada: lista.ordenada, itens: lista.itens }); lista = null; };
  // os parágrafos na ordem do documento (os de tabela entram como parágrafos comuns)
  for (const pm of corpo.replace(/<w:sectPr\b[\s\S]*?<\/w:sectPr>/g, '').matchAll(/<w:p\b[^>]*\/>|<w:p\b[^>]*>([\s\S]*?)<\/w:p>/g)) {
    if (pm[1] === undefined) { fecharLista(); blocos.push({ t: 'p', c: [] }); continue; }
    const { info, partes } = lerParagrafo(pm[1]);
    const est = estilos[info.estilo] || {};
    if (info.quebraAntes) { fecharLista(); blocos.push({ t: 'quebra' }); }
    for (const parte of partes.length ? partes : [{ trechos: [] }]) {
      if (parte.quebra) { fecharLista(); blocos.push({ t: 'quebra' }); continue; }
      if (parte.imagem) {
        fecharLista();
        const alvo = rels[parte.imagem.rid];
        const dados = alvo ? z[`word/${alvo.replace(/^\.?\//, '').replace(/^word\//, '')}`] : null;
        const med = dados ? medidasImagem(dados) : null;
        if (!dados || !med) { avisos.add('Imagens em formato que o Rito não guarda (só PNG e JPEG) ficaram de fora.'); continue; }
        if (dados.length > LIMITE_IMAGEM) { avisos.add('Uma imagem com mais de 1,5 MB ficou de fora: reduza e insira pelo editor.'); continue; }
        const largura = Math.max(10, Math.min(100, Math.round(((parte.imagem.cx || EMU_TEXTO * 0.6) / EMU_TEXTO) * 100)));
        const img = { t: 'imagem', src: `data:image/${med.tipo};base64,${dados.toString('base64')}`, largura };
        if (info.jc === 'esquerda' || info.jc === 'direita') img.alinhar = info.jc;
        blocos.push(img);
        continue;
      }
      let c = juntar(parte.trechos);
      const nivelEstilo = est.nivel || (info.lvl !== undefined && Number(info.lvl) <= 2 ? Number(info.lvl) + 1 : null);
      if (info.numId && info.numId !== '0' && !nivelEstilo) {
        const ordenada = numeracao[info.numId] ?? true;
        if (!lista || lista.ordenada !== ordenada) { fecharLista(); lista = { ordenada, itens: [] }; }
        lista.itens.push(c);
        continue;
      }
      // estilo de lista sem numeração do Word: o marcador vem digitado ("a) ", "• ", "1. ")
      const marcador = est.lista && !nivelEstilo && c[0] ? /^\s*(?:([a-z]\)|\d+[.)])|([•\-–*]))\s+/.exec(c[0].x) : null;
      if (marcador) {
        const ordenada = !!marcador[1];
        c[0] = { ...c[0], x: c[0].x.slice(marcador[0].length) };
        if (!lista || lista.ordenada !== ordenada) { fecharLista(); lista = { ordenada, itens: [] }; }
        lista.itens.push(c.filter((t) => t.x.length));
        continue;
      }
      fecharLista();
      if (nivelEstilo || (!temEstiloDeTitulo && pareceTitulo(c))) {
        // o Rito numera os títulos sozinho (I, II... ou 1, 1.1): tira a numeração digitada à mão
        if (c[0] && NUMERACAO_MANUAL.test(c[0].x)) { c[0] = { ...c[0], x: c[0].x.replace(NUMERACAO_MANUAL, '') }; avisos.add('A numeração digitada nos títulos foi tirada: o Rito numera os títulos sozinho (Formato).'); }
        c = c.map(({ n, ...t }) => t).filter((t) => t.x.trim() || t.x === '\n'); // título já é negrito
        blocos.push({ t: 'titulo', nivel: Math.min(3, nivelEstilo || 1), c });
      } else if (est.citacao) blocos.push({ t: 'citacao', c });
      else {
        const b = { t: 'p', c };
        if (info.jc && info.jc !== 'justificado') b.alinhar = info.jc;
        blocos.push(b);
      }
    }
  }
  fecharLista();
  return { blocos, avisos: [...avisos] };
}

// ---------- .txt e .md ----------
function inline(texto, md) {
  if (!md) return [{ x: texto }];
  const out = [];
  const re = /\*\*([^*]+)\*\*|__([^_]+)__|\*([^*\n]+)\*|_([^_\n]+)_/g;
  let i = 0;
  for (const m of texto.matchAll(re)) {
    if (m.index > i) out.push({ x: texto.slice(i, m.index) });
    if (m[1] ?? m[2]) out.push({ x: m[1] ?? m[2], n: true }); else out.push({ x: m[3] ?? m[4], i: true });
    i = m.index + m[0].length;
  }
  if (i < texto.length) out.push({ x: texto.slice(i) });
  return out;
}
export function textoParaDoc(texto, { md = false } = {}) {
  const blocos = [];
  let lista = null;
  const fechar = () => { if (lista) blocos.push({ t: 'lista', ordenada: lista.ordenada, itens: lista.itens }); lista = null; };
  const paragrafos = texto.replace(/\r\n?/g, '\n').replace(/^﻿/, '').split(/\n\s*\n/);
  for (const bruto of paragrafos) {
    const linhas = bruto.split('\n');
    for (const l of md ? linhas : [linhas.join('\n')]) {
      const s = l.trimEnd();
      if (!s.trim()) continue;
      let m;
      if (md && (m = /^(#{1,3})\s+(.+)/.exec(s))) { fechar(); blocos.push({ t: 'titulo', nivel: m[1].length, c: inline(m[2].replace(NUMERACAO_MANUAL, ''), md) }); }
      else if (md && /^>\s?/.test(s)) { fechar(); blocos.push({ t: 'citacao', c: inline(s.replace(/^>\s?/, ''), md) }); }
      else if (md && (m = /^\s*(?:([-*+])|(\d+[.)]|[a-z][.)]))\s+(.+)/.exec(s))) {
        const ordenada = !m[1];
        if (!lista || lista.ordenada !== ordenada) { fechar(); lista = { ordenada, itens: [] }; }
        lista.itens.push(inline(m[3], md));
      } else if (md && /^(-{3,}|\*{3,}|\\newpage)$/.test(s.trim())) { fechar(); blocos.push({ t: 'quebra' }); }
      else if (!md && pareceTitulo([{ x: s }])) { fechar(); blocos.push({ t: 'titulo', nivel: 1, c: [{ x: s.replace(NUMERACAO_MANUAL, '') }] }); }
      else { fechar(); blocos.push({ t: 'p', c: inline(s, md) }); }
    }
  }
  fechar();
  return { blocos, avisos: [] };
}

/**
 * Arquivo → documento do editor. tipo pelo nome e pelos bytes (não pelo que o navegador disse).
 * Devolve { conteudo, campos, trocas: [[de, para]], avisos, resumo }.
 */
export function importarArquivo(buf, nomeArquivo, { converter = true } = {}) {
  if (!buf.length) falha(400, 'O arquivo está vazio.');
  if (buf.length > LIMITE_ARQUIVO) falha(413, 'Arquivo grande demais (máximo 5 MB).');
  const ext = (/\.([a-z0-9]+)$/i.exec(String(nomeArquivo || ''))?.[1] || '').toLowerCase();
  let r;
  if (ext === 'docx' || (buf.readUInt32LE(0) === 0x04034b50 && !['txt', 'md'].includes(ext))) r = docxParaDoc(buf);
  else if (ext === 'doc' || buf.readUInt32LE(0) === 0xe011cfd0) falha(400, 'Arquivo .doc antigo: abra no Word e salve como .docx.');
  else if (['txt', 'md', 'markdown', ''].includes(ext)) {
    const texto = buf.toString('utf8');
    if (texto.includes('�') || /[\u0000-\u0008\u000e-\u001f]/.test(texto)) falha(400, 'O arquivo de texto precisa estar em UTF-8.');
    r = textoParaDoc(texto, { md: ext !== 'txt' && ext !== '' ? true : /^#{1,3}\s/m.test(texto) });
  } else falha(400, 'Use um arquivo .docx, .txt ou .md.');
  // sem parágrafos vazios em sequência (o Word usa muito para "dar espaço")
  let blocos = r.blocos.filter((b, i, l) => !(b.t === 'p' && !b.c.length && (i === 0 || (l[i - 1].t === 'p' && !l[i - 1].c.length))));
  while (blocos.length && blocos.at(-1).t === 'p' && !blocos.at(-1).c.length) blocos.pop();
  const trocas = new Map();
  if (converter) blocos = converterMarcadores(blocos, trocas);
  if (!blocos.some((b) => (b.c && textoDe(b.c).trim()) || b.itens?.length || b.t === 'imagem')) falha(400, 'Não achei texto no arquivo.');
  const conteudo = validarDoc({ blocos });
  const campos = new Set();
  const ver = (c) => c.forEach((t) => { for (const m of t.x.matchAll(/\{\{\s*([a-z_]+(?:\.[a-z_]+)?)\s*\}\}/g)) campos.add(m[1]); });
  for (const b of conteudo.blocos) { if (b.c) ver(b.c); if (b.itens) b.itens.forEach(ver); }
  const conta = (t) => conteudo.blocos.filter((b) => b.t === t).length;
  return {
    conteudo,
    campos: [...campos],
    trocas: [...trocas],
    avisos: r.avisos,
    resumo: { paragrafos: conta('p'), titulos: conta('titulo'), citacoes: conta('citacao'), listas: conta('lista'), imagens: conta('imagem'), quebras: conta('quebra') },
  };
}

// Documento de uma peça: formato, validação, campos ({{cliente.nome}}...), formatação ABNT e geração do .docx.
//
// Formato (JSON, nada de HTML vindo do navegador):
//   { versao: 1, blocos: [bloco...] }
//   bloco:  { t: 'p', c: [trecho...], alinhar?: 'esquerda'|'centro'|'direita'|'justificado', semRecuo?: true }
//           { t: 'titulo', nivel: 1|2|3, c: [trecho...] }
//           { t: 'citacao', c: [trecho...] }            citação longa (NBR 10520): recuo de 4 cm, fonte menor
//           { t: 'lista', ordenada: bool, itens: [[trecho...], ...] }
//           { t: 'quebra' }                             quebra de página
//   trecho: { x: 'texto', n?: true (negrito), i?: true (itálico), s?: true (sublinhado) }
//
// O .docx é montado aqui mesmo (é um ZIP com XML), sem biblioteca: estilos com a formatação do escritório, número da
// página no canto superior direito, cabeçalho/rodapé do timbrado.
import zlib from 'node:zlib';
import { falha } from './http.js';

// ---------- formatação (ABNT NBR 14724, 10520, 6024 + prática forense) ----------
export const FONTES = ['Times New Roman', 'Arial'];
export const CONFIG_PADRAO = {
  fonte: 'Times New Roman',
  tamanho: 12,                                   // pt
  entrelinha: 1.5,
  recuo_cm: 1.25,                                // primeira linha do parágrafo
  margens: { sup: 3, esq: 3, inf: 2, dir: 2 },   // cm
  citacao: { recuo_cm: 4, tamanho: 10 },         // citação com mais de 3 linhas
  numerar_paginas: true,                         // canto superior direito
  numeracao_titulos: 'romanos',                  // romanos (I, II / 1, 2) · arabicos (1, 1.1, 1.1.1) · nenhuma
  cabecalho: '',                                 // timbrado (texto)
  rodape: '',
  cidade: '',                                    // para "Cidade, 6 de dezembro de 2026."
};

const num = (v, min, max, campo) => {
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) falha(400, `${campo} precisa estar entre ${min} e ${max}.`);
  return Math.round(n * 100) / 100;
};
export function mesclarConfig(salva = {}) {
  return { ...CONFIG_PADRAO, ...salva, margens: { ...CONFIG_PADRAO.margens, ...(salva.margens || {}) }, citacao: { ...CONFIG_PADRAO.citacao, ...(salva.citacao || {}) } };
}
export function validarConfig(corpo, atual) {
  const c = mesclarConfig(atual);
  if (corpo.fonte !== undefined) { if (!FONTES.includes(corpo.fonte)) falha(400, `fonte: use ${FONTES.join(' ou ')}.`); c.fonte = corpo.fonte; }
  if (corpo.tamanho !== undefined) c.tamanho = num(corpo.tamanho, 10, 14, 'tamanho');
  if (corpo.entrelinha !== undefined) c.entrelinha = num(corpo.entrelinha, 1, 2, 'entrelinha');
  if (corpo.recuo_cm !== undefined) c.recuo_cm = num(corpo.recuo_cm, 0, 3, 'recuo_cm');
  for (const k of ['sup', 'esq', 'inf', 'dir']) if (corpo.margens?.[k] !== undefined) c.margens[k] = num(corpo.margens[k], 1, 5, `margens.${k}`);
  if (corpo.citacao?.recuo_cm !== undefined) c.citacao.recuo_cm = num(corpo.citacao.recuo_cm, 1, 6, 'citacao.recuo_cm');
  if (corpo.citacao?.tamanho !== undefined) c.citacao.tamanho = num(corpo.citacao.tamanho, 8, 12, 'citacao.tamanho');
  if (corpo.numerar_paginas !== undefined) c.numerar_paginas = corpo.numerar_paginas === true;
  if (corpo.numeracao_titulos !== undefined) {
    if (!['romanos', 'arabicos', 'nenhuma'].includes(corpo.numeracao_titulos)) falha(400, 'numeracao_titulos: romanos, arabicos ou nenhuma.');
    c.numeracao_titulos = corpo.numeracao_titulos;
  }
  for (const k of ['cabecalho', 'rodape', 'cidade']) {
    if (corpo[k] === undefined) continue;
    // caractere de controle (ex.: \u000b colado do Word) deixaria o XML do .docx inválido: some, como em validarTrechos
    const v = String(corpo[k] ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
    if (v.length > (k === 'cidade' ? 80 : 300)) falha(400, `${k} muito longo.`);
    c[k] = v;
  }
  return c;
}

// ---------- validação do documento ----------
const LIMITE_BLOCOS = 4000;
const LIMITE_TEXTO = 400000; // caracteres no documento inteiro
const ALINHAR = ['esquerda', 'centro', 'direita', 'justificado'];

// ---------- imagens (PNG/JPEG dentro do documento, como data URL) ----------
export const LIMITE_IMAGEM = 1.5 * 1024 * 1024; // bytes de cada imagem
export const LIMITE_IMAGENS = 5 * 1024 * 1024; // bytes de todas as imagens da peça
const DATA_URL = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/;

// largura e altura em pixels lidas do próprio arquivo (o tipo vem dos bytes, não do que o navegador disse)
export function medidasImagem(buf) {
  if (buf.length > 24 && buf.readUInt32BE(0) === 0x89504e47 && buf.readUInt32BE(4) === 0x0d0a1a0a && buf.toString('latin1', 12, 16) === 'IHDR') {
    return { tipo: 'png', w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
  }
  if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) { i++; continue; }
      const marca = buf[i + 1];
      if (marca === 0xd8 || marca === 0x01 || (marca >= 0xd0 && marca <= 0xd7)) { i += 2; continue; }
      const tam = buf.readUInt16BE(i + 2);
      // SOF0..SOF15 (menos DHT, JPG e DAC) trazem altura e largura
      if (marca >= 0xc0 && marca <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marca)) return { tipo: 'jpeg', w: buf.readUInt16BE(i + 7), h: buf.readUInt16BE(i + 5) };
      i += 2 + tam;
    }
  }
  return null;
}

function validarImagem(b, onde, totalImg) {
  const m = typeof b.src === 'string' ? DATA_URL.exec(b.src) : null;
  if (!m) falha(400, `${onde}: a imagem precisa ser PNG ou JPEG.`);
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > LIMITE_IMAGEM) falha(413, `${onde}: imagem grande demais (máximo 1,5 MB).`);
  const med = medidasImagem(buf);
  if (!med || med.tipo !== m[1] || !med.w || !med.h || med.w > 10000 || med.h > 10000) falha(400, `${onde}: o arquivo não é uma imagem PNG ou JPEG válida.`);
  totalImg.n += buf.length;
  const largura = Math.round(Number(b.largura ?? 60));
  if (!(largura >= 10 && largura <= 100)) falha(400, `${onde}: largura da imagem entre 10% e 100%.`);
  const out = { t: 'imagem', src: b.src, largura };
  if (b.alinhar !== undefined && b.alinhar !== 'centro') { if (!['esquerda', 'direita'].includes(b.alinhar)) falha(400, `${onde}: alinhamento da imagem inválido.`); out.alinhar = b.alinhar; }
  if (typeof b.legenda === 'string' && b.legenda.trim()) out.legenda = b.legenda.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 300);
  return out;
}

const CHAVE_CAMPO = /^[a-z_]{1,40}(?:\.[a-z_]{1,40})?$/;
function validarTrechos(c, onde, total) {
  if (!Array.isArray(c)) falha(400, `${onde}: "c" precisa ser uma lista de trechos.`);
  return c.map((t) => {
    if (!t || typeof t !== 'object' || typeof t.x !== 'string') falha(400, `${onde}: trecho inválido.`);
    total.n += t.x.length;
    const out = { x: t.x.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '') };
    for (const k of ['n', 'i', 's']) if (t[k] === true) out[k] = true;
    // f: o trecho é o valor de um campo já preenchido (o editor deixa trocar de novo); o .docx ignora
    if (typeof t.f === 'string' && CHAVE_CAMPO.test(t.f)) out.f = t.f;
    return out;
  }).filter((t) => t.x.length);
}

export function validarDoc(doc) {
  if (!doc || typeof doc !== 'object' || !Array.isArray(doc.blocos)) falha(400, 'Conteúdo inválido: esperado { blocos: [...] }.');
  if (doc.blocos.length > LIMITE_BLOCOS) falha(400, 'Documento grande demais.');
  const total = { n: 0 };
  const totalImg = { n: 0 };
  const blocos = doc.blocos.map((b, i) => {
    const onde = `bloco ${i + 1}`;
    switch (b?.t) {
      case 'p': {
        const out = { t: 'p', c: validarTrechos(b.c, onde, total) };
        if (b.alinhar !== undefined && b.alinhar !== 'justificado') { if (!ALINHAR.includes(b.alinhar)) falha(400, `${onde}: alinhamento inválido.`); out.alinhar = b.alinhar; }
        if (b.semRecuo === true) out.semRecuo = true;
        return out;
      }
      case 'titulo': {
        const nivel = Number(b.nivel || 1);
        if (![1, 2, 3].includes(nivel)) falha(400, `${onde}: nível do título é 1, 2 ou 3.`);
        return { t: 'titulo', nivel, c: validarTrechos(b.c, onde, total) };
      }
      case 'citacao': return { t: 'citacao', c: validarTrechos(b.c, onde, total) };
      case 'lista': {
        if (!Array.isArray(b.itens) || b.itens.length > 500) falha(400, `${onde}: itens da lista inválidos.`);
        return { t: 'lista', ordenada: b.ordenada === true, itens: b.itens.map((it) => validarTrechos(it, onde, total)) };
      }
      case 'quebra': return { t: 'quebra' };
      case 'imagem': return validarImagem(b, onde, totalImg);
      default: return falha(400, `${onde}: tipo desconhecido (${String(b?.t).slice(0, 20)}).`);
    }
  });
  if (total.n > LIMITE_TEXTO) falha(400, 'Documento grande demais (texto).');
  if (totalImg.n > LIMITE_IMAGENS) falha(413, 'Imagens demais nesta peça (máximo 5 MB somando todas).');
  return { versao: 1, blocos };
}

// ---------- campos {{...}} ----------
const CAMPO = /\{\{\s*([a-z_]+(?:\.[a-z_]+)?)\s*\}\}/g;
export function camposPendentes(doc) {
  const achados = new Set();
  const ver = (c) => c.forEach((t) => { for (const m of t.x.matchAll(CAMPO)) achados.add(m[1]); });
  for (const b of doc.blocos) { if (b.c) ver(b.c); if (b.itens) b.itens.forEach(ver); }
  return [...achados];
}
// troca os campos que têm valor; os outros continuam {{assim}} (o editor destaca para o advogado preencher). O valor
// entra como trecho próprio marcado com o campo (f), para o advogado poder trocar depois.
export function preencherCampos(doc, valores) {
  const troca = (c) => c.flatMap((t) => {
    if (t.f) return [t];
    const out = [];
    let resto = 0;
    for (const m of t.x.matchAll(CAMPO)) {
      const v = valores[m[1]];
      if (!v) continue;
      if (m.index > resto) out.push({ ...t, x: t.x.slice(resto, m.index) });
      out.push({ ...t, x: String(v), f: m[1] });
      resto = m.index + m[0].length;
    }
    if (resto === 0) return [t];
    if (resto < t.x.length) out.push({ ...t, x: t.x.slice(resto) });
    return out;
  });
  return { ...doc, blocos: doc.blocos.map((b) => (b.c ? { ...b, c: troca(b.c) } : b.itens ? { ...b, itens: b.itens.map(troca) } : b)) };
}

const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
export function dataExtenso(d = new Date(), fuso = process.env.APP_TIMEZONE || 'America/Sao_Paulo') {
  const [a, m, dia] = d.toLocaleDateString('en-CA', { timeZone: fuso }).split('-').map(Number);
  return `${dia === 1 ? '1º' : dia} de ${MESES[m - 1]} de ${a}`;
}
export const formatarDocumento = (d) => {
  // CNPJ alfanumérico (IN RFB 2.229/2024): letras ficam; antes saíam e a peça levava o CNPJ cru, sem máscara
  const s = String(d || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
  if (s.length === 11) return `${s.slice(0, 3)}.${s.slice(3, 6)}.${s.slice(6, 9)}-${s.slice(9)}`;
  if (s.length === 14) return `${s.slice(0, 2)}.${s.slice(2, 5)}.${s.slice(5, 8)}/${s.slice(8, 12)}-${s.slice(12)}`;
  return d || '';
};

// ---------- numeração dos títulos (a tela usa a mesma regra) ----------
const ROMANOS = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
export const romano = (n) => ROMANOS.reduce((s, [v, r]) => { while (n >= v) { s += r; n -= v; } return s; }, '');
export function numerarTitulos(blocos, modo) {
  const cont = [0, 0, 0];
  return blocos.map((b) => {
    if (b.t !== 'titulo' || modo === 'nenhuma') return null;
    const i = b.nivel - 1;
    cont[i]++; for (let j = i + 1; j < 3; j++) cont[j] = 0;
    if (modo === 'romanos') return i === 0 ? `${romano(cont[0])} – ` : i === 1 ? `${cont[1]}. ` : `${cont[1]}.${cont[2]}. `;
    return `${cont.slice(0, i + 1).join('.')}${i === 0 ? '.' : ''} `;
  });
}

// ---------- .docx ----------
// sem caractere de controle (não existe em XML 1.0): vale também para configuração gravada antes da limpeza na entrada
const esc = (s) => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const twip = (cm) => Math.round(cm * 566.929);
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"';

function runs(c, extra = '') {
  return c.map((t) => {
    const rpr = `${t.n ? '<w:b/>' : ''}${t.i ? '<w:i/>' : ''}${t.s ? '<w:u w:val="single"/>' : ''}${extra}`;
    const partes = t.x.split('\n');
    return partes.map((parte, k) => `<w:r>${rpr ? `<w:rPr>${rpr}</w:rPr>` : ''}${k ? '<w:br/>' : ''}<w:t xml:space="preserve">${esc(parte)}</w:t></w:r>`).join('');
  }).join('');
}
const JC = { esquerda: 'left', centro: 'center', direita: 'right', justificado: 'both' };

const EMU_CM = 360000;
function imagemXml(b, img, cfg) {
  const larguraTexto = 21 - cfg.margens.esq - cfg.margens.dir; // cm
  const cx = Math.round(larguraTexto * (b.largura / 100) * EMU_CM);
  const cy = Math.round(cx * (img.h / img.w));
  const desenho = `<w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${img.n}" name="Imagem ${img.n}"${b.legenda ? ` descr="${esc(b.legenda)}"` : ''}/>`
    + '<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">'
    + `<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${img.n}" name="imagem${img.n}.${img.ext}"/><pic:cNvPicPr/></pic:nvPicPr>`
    + `<pic:blipFill><a:blip r:embed="${img.rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>`
    + `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing>`;
  const jc = JC[b.alinhar || 'centro'];
  let xml = `<w:p><w:pPr><w:spacing w:before="120" w:after="${b.legenda ? 40 : 120}"/><w:jc w:val="${jc}"/></w:pPr><w:r>${desenho}</w:r></w:p>`;
  if (b.legenda) xml += `<w:p><w:pPr><w:spacing w:after="160"/><w:jc w:val="${jc}"/></w:pPr>${runs([{ x: b.legenda }], '<w:sz w:val="20"/>')}</w:p>`;
  return xml;
}

// imagens do documento → arquivos de word/media (cada uma com sua relação rIdImgN)
function imagensDoDoc(doc) {
  const lista = [];
  doc.blocos.forEach((b, idx) => {
    if (b.t !== 'imagem') return;
    const m = DATA_URL.exec(b.src);
    if (!m) return;
    const buf = Buffer.from(m[2], 'base64');
    const med = medidasImagem(buf);
    if (!med) return;
    const n = lista.length + 1;
    lista.push({ idx, n, rid: `rIdImg${n}`, ext: med.tipo === 'png' ? 'png' : 'jpeg', buf, w: med.w, h: med.h });
  });
  return lista;
}

function corpoXml(doc, cfg, imagens = []) {
  const numeros = numerarTitulos(doc.blocos, cfg.numeracao_titulos);
  const porBloco = new Map(imagens.map((i) => [i.idx, i]));
  const out = [];
  doc.blocos.forEach((b, idx) => {
    if (b.t === 'p') {
      const ppr = `<w:pPr><w:pStyle w:val="Corpo"/>${b.alinhar ? `<w:jc w:val="${JC[b.alinhar]}"/>` : ''}${b.semRecuo || (b.alinhar && b.alinhar !== 'justificado') ? '<w:ind w:firstLine="0"/>' : ''}</w:pPr>`;
      out.push(`<w:p>${ppr}${runs(b.c)}</w:p>`);
    } else if (b.t === 'titulo') {
      const pre = numeros[idx] ? [{ x: numeros[idx] }] : [];
      out.push(`<w:p><w:pPr><w:pStyle w:val="Titulo${b.nivel}"/></w:pPr>${runs([...pre, ...b.c])}</w:p>`);
    } else if (b.t === 'citacao') {
      out.push(`<w:p><w:pPr><w:pStyle w:val="Citacao"/></w:pPr>${runs(b.c)}</w:p>`);
    } else if (b.t === 'lista') {
      b.itens.forEach((it, k) => out.push(`<w:p><w:pPr><w:pStyle w:val="Lista"/></w:pPr>${runs([{ x: b.ordenada ? `${String.fromCharCode(97 + (k % 26))}) ` : '• ' }, ...it])}</w:p>`));
    } else if (b.t === 'quebra') {
      out.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
    } else if (b.t === 'imagem' && porBloco.has(idx)) {
      out.push(imagemXml(b, porBloco.get(idx), cfg));
    }
  });
  const m = cfg.margens;
  out.push(`<w:sectPr><w:headerReference w:type="default" r:id="rId2"/><w:footerReference w:type="default" r:id="rId3"/>`
    + `<w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="${twip(m.sup)}" w:right="${twip(m.dir)}" w:bottom="${twip(m.inf)}" w:left="${twip(m.esq)}" w:header="709" w:footer="567" w:gutter="0"/></w:sectPr>`);
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document ${W}><w:body>${out.join('')}</w:body></w:document>`;
}

function estilosXml(cfg) {
  const sz = Math.round(cfg.tamanho * 2);
  const linha = Math.round(240 * cfg.entrelinha);
  const fonte = `<w:rFonts w:ascii="${esc(cfg.fonte)}" w:hAnsi="${esc(cfg.fonte)}" w:cs="${esc(cfg.fonte)}" w:eastAsia="${esc(cfg.fonte)}"/>`;
  const titulo = (n, tam) => `<w:style w:type="paragraph" w:styleId="Titulo${n}"><w:name w:val="Título ${n} (Rito)"/><w:basedOn w:val="Normal"/><w:next w:val="Corpo"/><w:qFormat/>`
    + `<w:pPr><w:keepNext/><w:spacing w:before="360" w:after="120" w:line="${linha}" w:lineRule="auto"/><w:jc w:val="left"/><w:outlineLvl w:val="${n - 1}"/></w:pPr><w:rPr><w:b/>${n === 1 ? '<w:caps/>' : ''}<w:sz w:val="${tam}"/></w:rPr></w:style>`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:styles ${W}>`
    + `<w:docDefaults><w:rPrDefault><w:rPr>${fonte}<w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/><w:lang w:val="pt-BR"/></w:rPr></w:rPrDefault>`
    + `<w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="${linha}" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>`
    + '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>'
    + `<w:style w:type="paragraph" w:styleId="Corpo"><w:name w:val="Corpo do texto (Rito)"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="120" w:line="${linha}" w:lineRule="auto"/><w:ind w:firstLine="${twip(cfg.recuo_cm)}"/><w:jc w:val="both"/></w:pPr></w:style>`
    + titulo(1, sz) + titulo(2, sz) + titulo(3, sz)
    + `<w:style w:type="paragraph" w:styleId="Citacao"><w:name w:val="Citação longa (Rito)"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:before="120" w:after="240" w:line="240" w:lineRule="auto"/><w:ind w:left="${twip(cfg.citacao.recuo_cm)}"/><w:jc w:val="both"/></w:pPr><w:rPr><w:sz w:val="${Math.round(cfg.citacao.tamanho * 2)}"/><w:szCs w:val="${Math.round(cfg.citacao.tamanho * 2)}"/></w:rPr></w:style>`
    + `<w:style w:type="paragraph" w:styleId="Lista"><w:name w:val="Lista (Rito)"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="80" w:line="${linha}" w:lineRule="auto"/><w:ind w:left="${twip(cfg.recuo_cm)}"/><w:jc w:val="both"/></w:pPr></w:style>`
    + '<w:style w:type="paragraph" w:styleId="Cabecalho"><w:name w:val="Cabeçalho (Rito)"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:line="240" w:lineRule="auto"/></w:pPr><w:rPr><w:sz w:val="20"/></w:rPr></w:style>'
    + '</w:styles>';
}

const cabecalhoXml = (cfg) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:hdr ${W}>`
  + (cfg.numerar_paginas ? '<w:p><w:pPr><w:pStyle w:val="Cabecalho"/><w:jc w:val="right"/></w:pPr><w:fldSimple w:instr=" PAGE "><w:r><w:t>1</w:t></w:r></w:fldSimple></w:p>' : '')
  + (cfg.cabecalho ? `<w:p><w:pPr><w:pStyle w:val="Cabecalho"/><w:jc w:val="center"/></w:pPr>${runs([{ x: cfg.cabecalho }])}</w:p>` : '')
  + (!cfg.numerar_paginas && !cfg.cabecalho ? '<w:p/>' : '') + '</w:hdr>';
const rodapeXml = (cfg) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:ftr ${W}>`
  + (cfg.rodape ? `<w:p><w:pPr><w:pStyle w:val="Cabecalho"/><w:jc w:val="center"/></w:pPr>${runs([{ x: cfg.rodape }], '<w:sz w:val="18"/>')}</w:p>` : '<w:p/>') + '</w:ftr>';

export function gerarDocx(doc, cfgSalva, { titulo = 'Peça', autor = 'Rito' } = {}) {
  const cfg = mesclarConfig(cfgSalva);
  const agora = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  const imagens = imagensDoDoc(doc);
  const tipos = [...new Set(imagens.map((i) => i.ext))].map((e) => `<Default Extension="${e}" ContentType="image/${e}"/>`).join('');
  const arquivos = [
    ['[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
      + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' + tipos
      + '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
      + '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>'
      + '<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>'
      + '<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>'
      + '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>'],
    ['_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
      + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>'
      + '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>'],
    ['docProps/core.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">'
      + `<dc:title>${esc(titulo)}</dc:title><dc:creator>${esc(autor)}</dc:creator><dc:language>pt-BR</dc:language>`
      + `<dcterms:created xsi:type="dcterms:W3CDTF">${agora}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${agora}</dcterms:modified></cp:coreProperties>`],
    ['word/_rels/document.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
      + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
      + '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/>'
      + '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>'
      + imagens.map((i) => `<Relationship Id="${i.rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/imagem${i.n}.${i.ext}"/>`).join('')
      + '</Relationships>'],
    ['word/document.xml', corpoXml(doc, cfg, imagens)],
    ['word/styles.xml', estilosXml(cfg)],
    ['word/header1.xml', cabecalhoXml(cfg)],
    ['word/footer1.xml', rodapeXml(cfg)],
  ];
  return zip([...arquivos.map(([nome, texto]) => [nome, Buffer.from(texto, 'utf8')]), ...imagens.map((i) => [`word/media/imagem${i.n}.${i.ext}`, i.buf])]);
}

// ---------- ZIP mínimo (deflate, sem biblioteca) ----------
export function zip(arquivos) {
  const locais = [], centrais = [];
  let pos = 0;
  for (const [nome, dados] of arquivos) {
    const n = Buffer.from(nome, 'utf8');
    const comp = zlib.deflateRawSync(dados);
    const crc = zlib.crc32(dados);
    const cab = Buffer.alloc(30);
    cab.writeUInt32LE(0x04034b50, 0); cab.writeUInt16LE(20, 4); cab.writeUInt16LE(0x0800, 6); cab.writeUInt16LE(8, 8);
    cab.writeUInt16LE(0, 10); cab.writeUInt16LE(0x21, 12); // 01/01/1980
    cab.writeUInt32LE(crc, 14); cab.writeUInt32LE(comp.length, 18); cab.writeUInt32LE(dados.length, 22);
    cab.writeUInt16LE(n.length, 26); cab.writeUInt16LE(0, 28);
    locais.push(cab, n, comp);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6); cen.writeUInt16LE(0x0800, 8); cen.writeUInt16LE(8, 10);
    cen.writeUInt16LE(0, 12); cen.writeUInt16LE(0x21, 14);
    cen.writeUInt32LE(crc, 16); cen.writeUInt32LE(comp.length, 20); cen.writeUInt32LE(dados.length, 24);
    cen.writeUInt16LE(n.length, 28); cen.writeUInt16LE(0, 30); cen.writeUInt16LE(0, 32); cen.writeUInt16LE(0, 34); cen.writeUInt16LE(0, 36);
    cen.writeUInt32LE(0, 38); cen.writeUInt32LE(pos, 42);
    centrais.push(cen, n);
    pos += 30 + n.length + comp.length;
  }
  const central = Buffer.concat(centrais);
  const fim = Buffer.alloc(22);
  fim.writeUInt32LE(0x06054b50, 0); fim.writeUInt16LE(0, 4); fim.writeUInt16LE(0, 6);
  fim.writeUInt16LE(arquivos.length, 8); fim.writeUInt16LE(arquivos.length, 10);
  fim.writeUInt32LE(central.length, 12); fim.writeUInt32LE(pos, 16); fim.writeUInt16LE(0, 20);
  return Buffer.concat([...locais, central, fim]);
}

// lê um ZIP gerado acima (para os testes conferirem o conteúdo)
export function lerZip(buf) {
  const fim = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const total = buf.readUInt16LE(fim + 10);
  let p = buf.readUInt32LE(fim + 16);
  const out = {};
  for (let i = 0; i < total; i++) {
    const tam = buf.readUInt32LE(p + 20), nLen = buf.readUInt16LE(p + 28), extra = buf.readUInt16LE(p + 30), coment = buf.readUInt16LE(p + 32), local = buf.readUInt32LE(p + 42);
    const nome = buf.subarray(p + 46, p + 46 + nLen).toString('utf8');
    const ini = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    out[nome] = zlib.inflateRawSync(buf.subarray(ini, ini + tam)).toString('utf8');
    p += 46 + nLen + extra + coment;
  }
  return out;
}

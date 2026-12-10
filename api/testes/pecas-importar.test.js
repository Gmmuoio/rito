// Subir modelo de peça: .docx do Word (com estilos, numeração, tabela, imagem, quebra), .txt e .md viram o documento
// do editor; marcadores de modelo viram campos; arquivo estranho, grande ou "zip bomb" é recusado.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { importarArquivo, lerZipSeguro, textoParaDoc } from '../src/pecas-importar.js';
import { gerarDocx, validarDoc, zip } from '../src/pecas-doc.js';

const PNG_1x1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"';
const run = (t, rpr = '') => `<w:r>${rpr ? `<w:rPr>${rpr}</w:rPr>` : ''}<w:t xml:space="preserve">${t}</w:t></w:r>`;
const par = (conteudo, ppr = '') => `<w:p>${ppr ? `<w:pPr>${ppr}</w:pPr>` : ''}${conteudo}</w:p>`;

// .docx como o Word faria: estilos com nome em português, lista numerada, tabela, imagem, quebra de página
function docxDoWord() {
  const corpo = [
    par(run('EXCELENTÍSSIMO SENHOR DOUTOR JUIZ DE DIREITO DA «VARA»', '<w:b/>'), '<w:jc w:val="left"/>'),
    par(run('[NOME DO CLIENTE], inscrito no CPF sob nº [CPF], residente em [ENDEREÇO], vem propor ação contra [RÉU].')),
    par(run('I – DOS FATOS', '<w:b/>')),
    par(run('O autor contratou o serviço ') + run('em 2024', '<w:i/>') + run(' e foi cobrado indevidamente [sic].')),
    par(run('Texto citado da lei.'), '<w:pStyle w:val="Citao"/>'),
    par(run('a condenação ao pagamento;'), '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>'),
    par(run('a inversão do ônus da prova &amp; custas.'), '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>'),
    `<w:tbl><w:tr><w:tc>${par(run('Célula A'))}</w:tc><w:tc>${par(run('Célula B'))}</w:tc></w:tr></w:tbl>`,
    par(`<w:r><w:br w:type="page"/></w:r>`),
    par(`<w:r><w:drawing><wp:inline><wp:extent cx="2880000" cy="2880000"/><a:graphic><a:graphicData><pic:pic xmlns:pic="x"><pic:blipFill><a:blip r:embed="rId9"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`, '<w:jc w:val="center"/>'),
    par(run('<<CIDADE>>, [DATA].'), '<w:jc w:val="right"/>'),
    par(run('Texto apagado', '') .replace('<w:r>', '<w:del w:id="1"><w:r>').replace('</w:r>', '</w:r></w:del>') + run('Texto que fica')),
  ].join('');
  return zip([
    ['[Content_Types].xml', Buffer.from('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>')],
    ['word/document.xml', Buffer.from(`<?xml version="1.0"?><w:document ${W}><w:body>${corpo}<w:sectPr/></w:body></w:document>`)],
    ['word/styles.xml', Buffer.from(`<w:styles ${W}><w:style w:type="paragraph" w:styleId="Citao"><w:name w:val="Quote"/></w:style></w:styles>`)],
    ['word/numbering.xml', Buffer.from(`<w:numbering ${W}><w:abstractNum w:abstractNumId="7"><w:lvl w:ilvl="0"><w:numFmt w:val="lowerLetter"/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="7"/></w:num></w:numbering>`)],
    ['word/_rels/document.xml.rels', Buffer.from('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId9" Type="image" Target="media/image1.png"/></Relationships>')],
    ['word/media/image1.png', PNG_1x1],
  ]);
}

test('importar .docx do Word: títulos, citação, lista numerada, tabela, quebra, imagem e marcadores viram campos', () => {
  const r = importarArquivo(docxDoWord(), 'Inicial consumidor.docx');
  const b = r.conteudo.blocos;
  const tipos = b.map((x) => x.t);
  assert.deepEqual(tipos, ['p', 'p', 'titulo', 'p', 'citacao', 'lista', 'p', 'p', 'quebra', 'imagem', 'p', 'p']);
  assert.equal(b[0].c[0].x, 'EXCELENTÍSSIMO SENHOR DOUTOR JUIZ DE DIREITO DA {{processo.vara}}');
  assert.equal(b[0].c[0].n, true);
  assert.equal(b[0].alinhar, 'esquerda');
  assert.equal(b[1].c[0].x, '{{cliente.nome}}, inscrito no CPF sob nº {{cliente.documento}}, residente em {{cliente.endereco}}, vem propor ação contra {{parte_contraria}}.');
  assert.deepEqual(b[2], { t: 'titulo', nivel: 1, c: [{ x: 'DOS FATOS' }] }, 'título sem estilo reconhecido, sem a numeração digitada e sem o negrito');
  assert.deepEqual(b[3].c, [{ x: 'O autor contratou o serviço ' }, { x: 'em 2024', i: true }, { x: ' e foi cobrado indevidamente [sic].' }], '[sic] não vira campo');
  assert.deepEqual(b[5], { t: 'lista', ordenada: true, itens: [[{ x: 'a condenação ao pagamento;' }], [{ x: 'a inversão do ônus da prova & custas.' }]] });
  assert.deepEqual([b[6].c[0].x, b[7].c[0].x], ['Célula A', 'Célula B']);
  assert.equal(b[9].largura, 50, '8 cm de 16 cm úteis');
  assert.match(b[9].src, /^data:image\/png;base64,/);
  assert.equal(b[10].c[0].x, '{{escritorio.cidade}}, {{data_extenso}}.');
  assert.equal(b[10].alinhar, 'direita');
  assert.equal(b[11].c[0].x, 'Texto que fica', 'texto apagado no controle de alterações sai');
  assert.deepEqual(r.campos.sort(), ['cliente.documento', 'cliente.endereco', 'cliente.nome', 'data_extenso', 'escritorio.cidade', 'parte_contraria', 'processo.vara'].sort());
  assert.ok(r.avisos.some((a) => /tabela/.test(a)) && r.avisos.some((a) => /numeração digitada/.test(a)));
  assert.deepEqual(r.resumo, { paragrafos: 7, titulos: 1, citacoes: 1, listas: 1, imagens: 1, quebras: 1 });
  assert.equal(importarArquivo(docxDoWord(), 'x.docx', { converter: false }).conteudo.blocos[1].c[0].x.startsWith('[NOME DO CLIENTE]'), true, 'sem converter, o marcador fica');
});

test('importar .docx gerado pelo próprio Rito volta ao mesmo documento', () => {
  const doc = validarDoc({ blocos: [
    { t: 'titulo', nivel: 1, c: [{ x: 'Dos fatos' }] },
    { t: 'p', c: [{ x: 'Texto com ' }, { x: 'negrito', n: true }, { x: ' e {{cliente.nome}}.' }] },
    { t: 'citacao', c: [{ x: 'Citação longa.' }] },
    { t: 'lista', ordenada: true, itens: [[{ x: 'um' }], [{ x: 'dois' }]] },
    { t: 'p', c: [{ x: 'Centro' }], alinhar: 'centro' },
  ] });
  const r = importarArquivo(gerarDocx(doc, {}), 'rito.docx');
  assert.deepEqual(r.conteudo.blocos, doc.blocos);
});

test('importar .md e .txt', () => {
  const md = importarArquivo(Buffer.from('# I – Dos pedidos\n\nRequer **a procedência** e *custas*.\n\n> Citação.\n\n- um\n- dois\n\n1. primeiro\n2. segundo\n\n---\n\n[NOME DO CLIENTE]'), 'modelo.md');
  assert.deepEqual(md.conteudo.blocos.map((b) => b.t), ['titulo', 'p', 'citacao', 'lista', 'lista', 'quebra', 'p']);
  assert.deepEqual(md.conteudo.blocos[0].c, [{ x: 'Dos pedidos' }]);
  assert.deepEqual(md.conteudo.blocos[1].c, [{ x: 'Requer ' }, { x: 'a procedência', n: true }, { x: ' e ' }, { x: 'custas', i: true }, { x: '.' }]);
  assert.equal(md.conteudo.blocos[3].ordenada, false);
  assert.equal(md.conteudo.blocos[4].ordenada, true);
  assert.equal(md.conteudo.blocos[6].c[0].x, '{{cliente.nome}}');
  const txt = textoParaDoc('DOS FATOS\n\nPrimeiro parágrafo\ncontinua aqui.\n\n\nSegundo.');
  assert.deepEqual(txt.blocos.map((b) => b.t), ['titulo', 'p', 'p']);
  assert.equal(txt.blocos[1].c[0].x, 'Primeiro parágrafo\ncontinua aqui.');
  assert.equal(importarArquivo(Buffer.from('[TESTEMUNHA 1] e [Testemunha nº 2 da parte]'), 'a.txt').conteudo.blocos[0].c[0].x, '{{testemunha}} e [Testemunha nº 2 da parte]', 'número sai do nome do campo; colchete em minúsculas fica');
});

test('importar: recusa o que não é modelo, grande demais ou zip bomb', () => {
  assert.throws(() => importarArquivo(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 1, 2, 3, 4]), 'antigo.doc'), /\.doc antigo/);
  assert.throws(() => importarArquivo(Buffer.from('%PDF-1.4'), 'a.pdf'), /\.docx, \.txt ou \.md/);
  assert.throws(() => importarArquivo(Buffer.alloc(5 * 1024 * 1024 + 1, 65), 'a.txt'), (e) => e.status === 413);
  assert.throws(() => importarArquivo(Buffer.from([0xff, 0xfe, 0x00, 0x41]), 'a.txt'), /UTF-8/);
  assert.throws(() => importarArquivo(zip([['word/outra.xml', Buffer.from('x')]]), 'a.docx'), /word\/document\.xml/);
  assert.throws(() => importarArquivo(Buffer.from('PK\x03\x04 lixo'), 'a.docx'), /ZIP corrompido|não é um \.docx/);
  assert.throws(() => importarArquivo(Buffer.from('   \n\n  '), 'vazio.txt'), /Não achei texto/);
  // 60 MB de zeros comprimidos em poucos KB: barrado antes de descompactar tudo
  const bomba = zip([['word/document.xml', Buffer.alloc(60 * 1024 * 1024)]]);
  assert.ok(bomba.length < 200 * 1024);
  assert.throws(() => lerZipSeguro(bomba), (e) => e.status === 413);
  assert.ok(zlib);
});

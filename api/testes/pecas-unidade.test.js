// Editor de peças: documento, campos, numeração, formatação ABNT no .docx (sem banco).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validarDoc, preencherCampos, camposPendentes, numerarTitulos, dataExtenso, formatarDocumento, gerarDocx, lerZip, validarConfig, mesclarConfig, romano } from '../src/pecas-doc.js';
import { MODELOS_PADRAO } from '../src/pecas-modelos.js';

test('peça: o documento só aceita os blocos e marcas conhecidos (nada de HTML)', () => {
  assert.throws(() => validarDoc({ blocos: [{ t: 'script', c: [] }] }), /tipo desconhecido/);
  assert.throws(() => validarDoc({ html: '<p>x</p>' }), /Conteúdo inválido/);
  assert.throws(() => validarDoc({ blocos: [{ t: 'p', c: [{ x: 1 }] }] }), /trecho inválido/);
  assert.throws(() => validarDoc({ blocos: [{ t: 'titulo', nivel: 7, c: [] }] }), /nível/);
  const d = validarDoc({ blocos: [{ t: 'p', c: [{ x: 'a\u0000b\r\nc', n: true, onclick: 'x', i: 'sim' }], alinhar: 'justificado', estilo: 'x' }] });
  assert.deepEqual(d.blocos[0], { t: 'p', c: [{ x: 'ab\nc', n: true }] }, 'só o que é conhecido passa; justificado é o padrão');
});

test('peça: campos {{...}} preenchem com os dados e o que falta fica destacado', () => {
  const doc = validarDoc({ blocos: [{ t: 'p', c: [{ x: '{{cliente.nome}}, já qualificado(a), em face de {{parte_contraria}}. {{ cliente.nome }}' }] }] });
  assert.deepEqual(camposPendentes(doc), ['cliente.nome', 'parte_contraria']);
  const cheio = preencherCampos(doc, { 'cliente.nome': 'MARIA EXEMPLO' });
  assert.equal(cheio.blocos[0].c.map((t) => t.x).join(''), 'MARIA EXEMPLO, já qualificado(a), em face de {{parte_contraria}}. MARIA EXEMPLO');
  assert.deepEqual(camposPendentes(cheio), ['parte_contraria']);
  assert.equal(dataExtenso(new Date('2026-12-06T15:00:00Z')), '6 de dezembro de 2026');
  assert.equal(dataExtenso(new Date('2027-03-01T15:00:00Z')), '1º de março de 2027');
  assert.equal(formatarDocumento('52998224725'), '529.982.247-25');
  assert.equal(formatarDocumento('11222333000181'), '11.222.333/0001-81');
});

test('peça: numeração dos títulos (romanos e NBR 6024)', () => {
  const b = [{ t: 'titulo', nivel: 1 }, { t: 'p' }, { t: 'titulo', nivel: 2 }, { t: 'titulo', nivel: 2 }, { t: 'titulo', nivel: 1 }, { t: 'titulo', nivel: 2 }, { t: 'titulo', nivel: 3 }];
  assert.deepEqual(numerarTitulos(b, 'romanos'), ['I – ', null, '1. ', '2. ', 'II – ', '1. ', '1.1. ']);
  assert.deepEqual(numerarTitulos(b, 'arabicos'), ['1. ', null, '1.1 ', '1.2 ', '2. ', '2.1 ', '2.1.1 ']);
  assert.deepEqual(numerarTitulos(b, 'nenhuma'), b.map(() => null));
  assert.equal(romano(14), 'XIV');
});

test('peça: .docx com a formatação ABNT (A4, margens 3/2 cm, fonte 12, entrelinha 1,5, citação com recuo de 4 cm)', () => {
  const doc = validarDoc({ blocos: [
    { t: 'titulo', nivel: 1, c: [{ x: 'Dos fatos' }] },
    { t: 'p', c: [{ x: 'Texto com <tag> & "aspas"', n: true }, { x: ' e quebra\nde linha' }] },
    { t: 'citacao', c: [{ x: 'Citação longa.' }] },
    { t: 'lista', ordenada: true, itens: [[{ x: 'primeiro' }], [{ x: 'segundo' }]] },
    { t: 'quebra' },
    { t: 'p', c: [{ x: 'Assinatura' }], alinhar: 'centro' },
  ] });
  const buf = gerarDocx(doc, { cabecalho: 'Escritório Exemplo · OAB/SP', rodape: 'Rua Exemplo, 100' }, { titulo: 'Contestação' });
  assert.equal(buf.subarray(0, 2).toString(), 'PK');
  const z = lerZip(buf);
  assert.deepEqual(Object.keys(z).sort(), ['[Content_Types].xml', '_rels/.rels', 'docProps/core.xml', 'word/_rels/document.xml.rels', 'word/document.xml', 'word/footer1.xml', 'word/header1.xml', 'word/styles.xml']);
  const d = z['word/document.xml'], s = z['word/styles.xml'];
  assert.match(d, /<w:pgSz w:w="11906" w:h="16838"\/>/, 'A4');
  assert.match(d, /<w:pgMar w:top="1701" w:right="1134" w:bottom="1134" w:left="1701"/, 'margens 3 / 2 / 2 / 3 cm');
  assert.match(d, /I – <\/w:t>.*Dos fatos/, 'título numerado');
  assert.match(d, /Texto com &lt;tag&gt; &amp; &quot;aspas&quot;/, 'texto escapado');
  assert.doesNotMatch(d, /<tag>/);
  assert.match(d, /<w:b\/>/);
  assert.match(d, /<w:br\/><w:t xml:space="preserve">de linha/);
  assert.match(d, /<w:br w:type="page"\/>/);
  assert.match(d, /a\) <\/w:t>.*b\) <\/w:t>/, 'pedidos em a), b)');
  assert.match(d, /<w:jc w:val="center"\/><w:ind w:firstLine="0"\/>/, 'centralizado sem recuo');
  assert.match(s, /w:ascii="Times New Roman"/);
  assert.match(s, /<w:sz w:val="24"\/>/, 'fonte 12');
  assert.match(s, /w:line="360"/, 'entrelinha 1,5');
  assert.match(s, /<w:ind w:firstLine="709"\/><w:jc w:val="both"\/>/, 'recuo 1,25 cm, justificado');
  assert.match(s, /styleId="Citacao".*<w:ind w:left="2268"\/>.*<w:sz w:val="20"\/>/, 'citação: recuo 4 cm, fonte 10, entrelinha simples');
  assert.match(z['word/header1.xml'], /<w:jc w:val="right"\/><\/w:pPr><w:fldSimple w:instr=" PAGE ">/, 'número da página no canto superior direito');
  assert.match(z['word/header1.xml'], /Escritório Exemplo · OAB\/SP/);
  assert.match(z['word/footer1.xml'], /Rua Exemplo, 100/);
  assert.match(z['docProps/core.xml'], /<dc:title>Contestação<\/dc:title>/);
  // preferências do escritório
  const arial = lerZip(gerarDocx(doc, { fonte: 'Arial', tamanho: 11, margens: { sup: 2.5 }, numerar_paginas: false }))['word/styles.xml'];
  assert.match(arial, /w:ascii="Arial"/);
  assert.match(arial, /<w:sz w:val="22"\/>/);
});

test('peça: preferências de formatação validadas', () => {
  assert.throws(() => validarConfig({ fonte: 'Comic Sans' }, {}), /fonte/);
  assert.throws(() => validarConfig({ margens: { sup: 9 } }, {}), /margens.sup/);
  assert.throws(() => validarConfig({ numeracao_titulos: 'x' }, {}), /numeracao_titulos/);
  const c = validarConfig({ cidade: 'São Paulo', entrelinha: 1.5, margens: { esq: 2.5 } }, {});
  assert.equal(c.cidade, 'São Paulo');
  assert.equal(c.margens.esq, 2.5);
  assert.equal(c.margens.sup, 3, 'o resto fica no padrão');
  assert.equal(mesclarConfig({}).fonte, 'Times New Roman');
});

test('peça: os modelos padrão são documentos válidos', () => {
  for (const m of MODELOS_PADRAO) {
    const d = validarDoc(m.conteudo);
    assert.ok(d.blocos.length > 5, m.id);
    assert.ok(camposPendentes(d).length > 0, `${m.id} usa campos`);
  }
});

// ---------- imagens ----------
const PNG_1x1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
// cabeçalho JPEG mínimo: SOI, APP0 e SOF0 com 2 de altura e 3 de largura
const JPEG_3x2 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
  0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x02, 0x00, 0x03, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01, 0xff, 0xd9]).toString('base64');

test('peças: imagem PNG/JPEG validada pelos bytes, com largura, alinhamento e legenda', async () => {
  const { medidasImagem } = await import('../src/pecas-doc.js');
  assert.deepEqual(medidasImagem(Buffer.from(PNG_1x1, 'base64')), { tipo: 'png', w: 1, h: 1 });
  assert.deepEqual(medidasImagem(Buffer.from(JPEG_3x2, 'base64')), { tipo: 'jpeg', w: 3, h: 2 });
  const ok = validarDoc({ blocos: [{ t: 'imagem', src: `data:image/png;base64,${PNG_1x1}`, largura: 50, alinhar: 'esquerda', legenda: ' Foto 1\n do imóvel ' }] });
  assert.deepEqual(ok.blocos[0], { t: 'imagem', src: `data:image/png;base64,${PNG_1x1}`, largura: 50, alinhar: 'esquerda', legenda: 'Foto 1  do imóvel' });
  assert.equal(validarDoc({ blocos: [{ t: 'imagem', src: `data:image/jpeg;base64,${JPEG_3x2}` }] }).blocos[0].largura, 60, 'largura padrão');
  const ruim = (b, re) => assert.throws(() => validarDoc({ blocos: [{ t: 'imagem', ...b }] }), re);
  ruim({ src: 'https://exemplo.test/x.png' }, /PNG ou JPEG/);
  ruim({ src: `data:image/svg+xml;base64,${Buffer.from('<svg onload=alert(1)>').toString('base64')}` }, /PNG ou JPEG/);
  ruim({ src: `data:image/png;base64,${Buffer.from('não é png de verdade').toString('base64')}` }, /não é uma imagem/);
  ruim({ src: `data:image/jpeg;base64,${PNG_1x1}` }, /não é uma imagem/, 'tipo declarado diferente do conteúdo');
  ruim({ src: `data:image/png;base64,${PNG_1x1}`, largura: 5 }, /entre 10% e 100%/);
  ruim({ src: `data:image/png;base64,${PNG_1x1}`, alinhar: 'meio' }, /alinhamento/);
  const grande = Buffer.concat([Buffer.from(PNG_1x1, 'base64'), Buffer.alloc(1.6 * 1024 * 1024)]).toString('base64');
  ruim({ src: `data:image/png;base64,${grande}` }, (e) => e.status === 413);
  const meia = Buffer.concat([Buffer.from(PNG_1x1, 'base64'), Buffer.alloc(1.2 * 1024 * 1024)]).toString('base64');
  assert.throws(() => validarDoc({ blocos: Array.from({ length: 5 }, () => ({ t: 'imagem', src: `data:image/png;base64,${meia}` })) }), /5 MB/);
});

test('peças: .docx leva as imagens em word/media, com relação e tamanho proporcional', () => {
  const doc = validarDoc({ blocos: [
    { t: 'p', c: [{ x: 'Segue a foto:' }] },
    { t: 'imagem', src: `data:image/jpeg;base64,${JPEG_3x2}`, largura: 50, legenda: 'Foto do imóvel' },
    { t: 'imagem', src: `data:image/png;base64,${PNG_1x1}`, largura: 100, alinhar: 'direita' },
  ] });
  const z = lerZip(gerarDocx(doc, {}));
  assert.ok(z['word/media/imagem1.jpeg'] && z['word/media/imagem2.png']);
  const tipos = z['[Content_Types].xml'].toString();
  assert.match(tipos, /Extension="jpeg" ContentType="image\/jpeg"/);
  assert.match(tipos, /Extension="png" ContentType="image\/png"/);
  const rels = z['word/_rels/document.xml.rels'].toString();
  assert.match(rels, /Id="rIdImg1"[^>]*Target="media\/imagem1\.jpeg"/);
  const corpo = z['word/document.xml'].toString();
  // texto útil com margens ABNT: 21 − 3 − 2 = 16 cm; 50% = 8 cm = 2.880.000 EMU; 3×2 px → altura 2/3
  assert.match(corpo, /<wp:extent cx="2880000" cy="1920000"\/>/);
  assert.match(corpo, /descr="Foto do imóvel"/);
  assert.match(corpo, /Foto do imóvel<\/w:t>/, 'legenda vira parágrafo');
  assert.match(corpo, /<w:jc w:val="right"\/><\/w:pPr><w:r><w:drawing>/);
  assert.match(corpo, /xmlns:wp=/);
});

test('peça: campo preenchido vira trecho marcado (f), que continua trocável e não vai para o .docx', async () => {
  const doc = validarDoc({ versao: 1, blocos: [{ t: 'p', c: [{ x: 'Autor: {{cliente.nome}}, de {{escritorio.cidade}}; réu {{parte_contraria}}.', n: true }] }] });
  const feito = preencherCampos(doc, { 'cliente.nome': 'MARIA DA SILVA', 'escritorio.cidade': 'São Paulo' });
  assert.deepEqual(feito.blocos[0].c, [
    { x: 'Autor: ', n: true }, { x: 'MARIA DA SILVA', n: true, f: 'cliente.nome' }, { x: ', de ', n: true },
    { x: 'São Paulo', n: true, f: 'escritorio.cidade' }, { x: '; réu {{parte_contraria}}.', n: true }]);
  assert.deepEqual(camposPendentes(feito), ['parte_contraria']);
  // preencher de novo não mexe no que já foi preenchido
  assert.deepEqual(preencherCampos(feito, { 'cliente.nome': 'OUTRO' }).blocos[0].c[1].x, 'MARIA DA SILVA');
  // a marca passa pela validação (e chave inválida cai)
  const ida = validarDoc({ versao: 1, blocos: [{ t: 'p', c: [{ x: 'A', f: 'cliente.nome' }, { x: 'B', f: '<script>' }] }] });
  assert.deepEqual(ida.blocos[0].c, [{ x: 'A', f: 'cliente.nome' }, { x: 'B' }]);
  const docx = lerZip(gerarDocx(validarDoc(feito)))['word/document.xml'].toString();
  assert.match(docx, /MARIA DA SILVA/);
  assert.doesNotMatch(docx, /cliente\.nome/);
});

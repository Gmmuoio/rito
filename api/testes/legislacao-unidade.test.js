// Legislação (Jurídico Open): busca, atalhos dos códigos, artigo e proveniência, sobre um índice fictício.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { criarIndiceFicticio } from './amostras/legislacao/criar-indice.js';

process.env.LEGISLACAO_INDICE = criarIndiceFicticio();
const L = await import('../src/legislacao-consultas.js');
after(() => L.fecharIndice());

test('legislação: a busca do usuário vira expressão FTS segura (operadores não passam)', () => {
  assert.equal(L.consultaFts('dano moral'), '"dano" AND "moral"');
  assert.equal(L.consultaFts('dano moral', 'qualquer'), '"dano" OR "moral"');
  assert.equal(L.consultaFts('dano moral', 'frase'), '"dano moral"');
  // aspas, NEAR, parênteses e * somem: só palavras entre aspas
  assert.equal(L.consultaFts('dano" OR NEAR(x* y) -moral'), '"dano" AND "OR" AND "NEAR" AND "x" AND "y" AND "moral"');
  assert.match(L.consultaFts('Lei 10.406'), /"10406" OR .*"10 406"/, 'milhar com ponto equivale ao número junto');
  assert.equal(L.consultaFts('!!! ...'), null);
  assert.doesNotThrow(() => L.buscar({ q: 'dano" OR NEAR(' }));
});

test('legislação: atalhos dos códigos (nome ou sigla), o mais longo primeiro', () => {
  assert.equal(L.acharAtalho('art. 186 CC').atalho.sigla, 'CC');
  assert.equal(L.acharAtalho('art. 186 do Código Civil').atalho.sigla, 'CC');
  assert.equal(L.acharAtalho('código de processo civil tutela').atalho.sigla, 'CPC', 'não confunde com Código Civil');
  assert.equal(L.acharAtalho('Art. 5º da Constituição Federal').resto, 'Art. 5º da');
  assert.equal(L.acharAtalho('cpf do titular'), null, 'sigla só como palavra inteira');
  assert.equal(L.acharAtalho('dano moral'), null);
});

test('legislação: "art. 186 CC" traz o próprio artigo primeiro, limpo e com a referência', () => {
  const { resultados, atalho } = L.buscar({ q: 'art. 186 CC' });
  assert.equal(atalho, 'CC');
  assert.equal(resultados[0].artigo, '186');
  assert.equal(resultados[0].referencia, '(CC, art. 186)');
  assert.equal(resultados[0].compilada, true);
  assert.equal(resultados[0].fonte, 'https://www.planalto.gov.br/ccivil_03/leis/2002/l10406compilada.htm');
  assert.equal(resultados[0].acervo.commit, 'f'.repeat(40));
  assert.doesNotMatch(resultados[0].trecho, /\*\*/, 'sem a marcação Markdown');
  assert.equal(L.semMarkdown('# Título\n**Art. 1º** texto *(Vide ADI 1)* fim'), 'Título\nArt. 1º texto (Vide ADI 1) fim');
  // "da" não restringe nada; as duas ocorrências do art. 5º (corpo e ADCT) aparecem, sem escolher por heurística
  const cf = L.buscar({ q: 'Art. 5º da Constituição' }).resultados;
  assert.equal(cf.length, 2);
  assert.ok(cf.every((r) => r.referencia === '(CF, art. 5)' && r.compilada));
  // número de artigo + palavras: o artigo com o número vem antes
  assert.equal(L.buscar({ q: 'art. 927 dano' }).resultados[0].artigo, '927');
});

test('legislação: trecho marca o termo com caracteres de controle (colchetes do texto não viram destaque)', () => {
  const r = L.buscar({ q: 'vícios qualidade' }).resultados[0];
  assert.equal(r.referencia, '(CDC, art. 18)', 'código conhecido sai pela sigla, mesmo sem a sigla na busca');
  assert.equal(L.buscar({ q: 'cumuláveis' }).resultados[0].referencia, '(Súmula nº 37 do STJ)', 'o resto usa o título');
  assert.match(r.trecho, /\u0002vícios\u0003/);
  assert.match(r.trecho, /\[Redação dada pela lei X\]/);
});

test('legislação: filtros (normas revogadas, tipo) e fonte só http(s)', () => {
  const todas = L.buscar({ q: 'dano moral' }).resultados;
  const rev = todas.find((r) => r.revogada === true);
  assert.ok(rev, 'a norma revogada aparece sem o filtro');
  assert.equal(rev.fonte, null, 'link que não é http(s) não sai na resposta');
  assert.ok(!L.buscar({ q: 'dano moral', vigentes: true }).resultados.some((r) => r.revogada === true));
  assert.ok(L.buscar({ q: 'dano', tipo: 'súmula' }).resultados.every((r) => r.tipo === 'Súmula'));
  assert.equal(L.buscar({ q: 'dano', limite: 1, pagina: 2 }).resultados.length, 1, 'paginação');
});

test('legislação: artigo com todas as ocorrências; número validado', () => {
  const a = L.artigo('constituicao.md', 'Art. 5º');
  assert.equal(a.ocorrencias.length, 2);
  assert.match(a.ocorrencias[0].texto, /^Art\. 5º Todos são iguais/);
  assert.match(a.ocorrencias[0].texto, /\n\nLXXVIII/, 'as quebras de linha ficam');
  assert.equal(a.ocorrencias[1].secao, 'ADCT');
  assert.equal(L.artigo('federal/leis-ordinarias/2002/lei-10406-2002-01-10.md', '9999'), null);
  assert.equal(L.normalizarNumero('1.228'), '1228');
  assert.equal(L.normalizarNumero('art. 1º-a'), '1-A');
  assert.throws(() => L.normalizarNumero("5' OR 1=1"), /número de artigo/);
});

test('legislação: índice ausente ou de outro schema fica indisponível, sem derrubar nada', () => {
  const certo = process.env.LEGISLACAO_INDICE;
  try {
    process.env.LEGISLACAO_INDICE = certo + '.nao-existe';
    assert.deepEqual(L.status().disponivel, false);
    assert.throws(() => L.buscar({ q: 'dano' }), (e) => e.status === 503);
    process.env.LEGISLACAO_INDICE = criarIndiceFicticio({ schema: 3 });
    assert.match(L.status().motivo, /schema 3/);
    assert.throws(() => L.conferirIndice(process.env.LEGISLACAO_INDICE), /schema 3/);
  } finally {
    process.env.LEGISLACAO_INDICE = certo;
  }
  assert.equal(L.status().disponivel, true);
  assert.equal(L.status().documentos, 6);
});

test('jurisprudência: escopo separa leis de precedentes; "súmula 37 do STJ" vem direto, com o enunciado limpo', () => {
  const direta = L.buscar({ q: 'súmula 37 do STJ', escopo: 'jurisprudencia' }).resultados;
  assert.equal(direta.length, 1);
  assert.equal(direta[0].tribunal, 'STJ');
  assert.equal(direta[0].referencia, '(Súmula nº 37 do STJ)');
  assert.equal(direta[0].enunciado, 'São cumuláveis as indenizações por dano material e dano moral oriundos do mesmo fato.');
  assert.equal(direta[0].artigo, null);
  const juris = L.buscar({ q: 'dano moral', escopo: 'jurisprudencia' }).resultados;
  assert.ok(juris.length && juris.every((r) => r.caminho.startsWith('jurisprudencia/') && r.enunciado));
  const leis = L.buscar({ q: 'dano moral', escopo: 'leis' }).resultados;
  assert.ok(leis.length && leis.every((r) => !r.caminho.startsWith('jurisprudencia/') && r.enunciado === undefined));
  assert.equal(L.buscar({ q: 'dano', escopo: 'jurisprudencia', caminho: L.PASTAS_TRIBUNAIS.stf }).resultados.length, 0, 'filtro do tribunal');
});

test('jurisprudência: enunciado limpo em cada formato do acervo (rótulo, JSON do CNJ, caderno em PDF do STF e do TST)', () => {
  const e = (t) => L.enunciadoJuris(t).texto;
  assert.equal(e('# Tema repetitivo nº 1 do STJ\n\n### situacao\n\nJulgado\n\n### teseFirmada\n\nA tese firmada.\n\n### outro\n\nx'), 'A tese firmada.');
  assert.equal(e('# Tema nº 2 do STF\n\n## Questão\n\nA questão.\n\n## Tese\n\nnão informado\n'), 'A questão.');
  assert.equal(e('# Súmula nº 385 do STJ\n\nSúmula 385\n\nDIREITO DO CONSUMIDOR\n\nEnunciado\nDa anotação irregular\nem cadastro.\n\nÓrgão Julgador\nSEGUNDA SEÇÃO'), 'Da anotação irregular em cadastro.');
  assert.equal(e('# ADI nº 1 do STF\n\n## Registro original do CNJ\n\n```json\n{"orgao": "STF", "textoEmenta": "Ementa da ação."}\n```'), 'Ementa da ação.');
  assert.equal(e('# Súmula nº 473 do STF\n\nSÚMULA 473\nA administração pode anular seus\npróprios atos.\n\nData de Aprovação\nSessão Plenária'), 'A administração pode anular seus próprios atos.');
  assert.equal(e('# Súmula nº 331 do TST\n\nSUM-331 CONTRATO DE PRESTAÇÃO DE SERVIÇOS. LEGALI-\nDADE (nova redação) - Res. 174/2011, DEJT divulgado em 27.05.2011\nI - A contratação é ilegal, salvo no caso de trabalho tempo-\nrário.\n\nA-98\nSúmulas\n\nII - A contratação irregular não gera vínculo.'),
    'I - A contratação é ilegal, salvo no caso de trabalho temporário.\nII - A contratação irregular não gera vínculo.');
});

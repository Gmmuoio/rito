// Conferência de citações: o que a peça cita (artigo, lei, súmula, tema, ADI, julgado) e o que o acervo diz sobre isso.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { criarIndiceFicticio } from './amostras/legislacao/criar-indice.js';
import { extrairCitacoes, trechoConfere, corpoDaCitacao, dobrar } from '../src/legislacao-citacoes.js';

process.env.LEGISLACAO_INDICE = criarIndiceFicticio();
const L = await import('../src/legislacao-consultas.js');
after(() => L.fecharIndice());

const um = (texto, citacao = false) => extrairCitacoes([{ texto, citacao }]);
const CC = 'federal/leis-ordinarias/2002/lei-10406-2002-01-10.md';

test('citações: artigos em lista, com inciso/parágrafo, na ordem inversa e "do mesmo código"', () => {
  const [a, b, c] = um('Nos termos dos arts. 186 e 927 do Código Civil, do art. 14 da Lei nº 8.078/90 e do art. 5º, incisos V e X, da CF/88.');
  assert.deepEqual(a.artigos.map((x) => x.numero), ['186', '927']);
  assert.equal(a.lei.caminho, CC);
  assert.deepEqual(b.lei, { especie: 'lei', esfera: 'federal', numero: '8078', ano: '1990' }, 'ano de 2 dígitos vira 4');
  assert.deepEqual(c.artigos[0].incisos, ['V', 'X']);
  const [d, e, f] = um('Ônus do autor (CPC, art. 373, I). E o art. 300, § 2º, do mesmo código; art. 1.228 do CC.');
  assert.equal(d.lei.caminho, 'federal/leis-ordinarias/2015/lei-13105-2015-03-16.md');
  assert.equal(e.artigos[0].paragrafo, '2');
  assert.equal(e.lei.herdada, true);
  assert.equal(f.artigos[0].numero, '1228');
  assert.equal(um('art. 186 CC')[0].artigos[0].incisos.length, 0, '"CC" não vira inciso');
  assert.equal(um('O art. 10 é claro.')[0].lei, null);
});

test('citações: súmulas, temas, controle concentrado, julgados e leis soltas', () => {
  const s = um('Súmula 7/STJ, Súmulas nºs 37 e 387 do STJ, Súmula Vinculante 13, Tema 1078 do STJ, ADI 6.792 e ADPFs 1 e 2.');
  assert.deepEqual(s.map((c) => `${c.tipo}:${c.numero}:${c.tribunal ?? c.classe}`),
    ['sumula:7:STJ', 'sumula:37:STJ', 'sumula:387:STJ', 'sumula:13:STF', 'tema:1078:STJ', 'controle:6792:ADI', 'controle:1:ADPF', 'controle:2:ADPF']);
  const j = um('REsp 1.234.567/SP, AgInt no AREsp 2.000.111/RJ e Apelação Cível nº 1001234-56.2023.8.26.0100. Ai de mim, re 123, ms 456.');
  assert.deepEqual(j.map((c) => c.classe), ['REsp', 'AgInt no AREsp', 'Apelação Cível'], 'siglas curtas só em maiúsculas');
  const l = um('A Lei 13.105, de 16 de março de 2015, a LC 123/2006 e a Lei estadual 1.234/2010.');
  assert.deepEqual(l.map((c) => `${c.lei.especie}:${c.lei.numero}:${c.lei.ano}:${c.lei.esfera}`), ['lei:13105:2015:federal', 'lcp:123:2006:federal', 'lei:1234:2010:estadual']);
});

test('citações: dentro da citação longa só vale a referência do fim', () => {
  const c = um('Art. 927. Aquele que, por ato ilícito (arts. 186 e 187), causar dano (Vide ADI 1). (CC, art. 927)', true);
  assert.equal(c.length, 1);
  assert.equal(c[0].trecho, 'art. 927');
  assert.equal(um('Texto da fonte sem referência, art. 5º da CF.', true).length, 0);
  assert.equal(corpoDaCitacao('“Art. 1º Texto.” (CC, art. 1)'), 'Art. 1º Texto.');
  assert.equal(dobrar('Ação').length, 4);
});

test('citações: o trecho citado confere com a fonte (pedaços com [...] valem)', () => {
  const fonte = '**Art. 186.** Aquele que, por ação ou omissão voluntária, negligência ou imprudência, violar direito e causar dano a outrem, ainda que exclusivamente moral, comete ato ilícito.';
  assert.equal(trechoConfere('Aquele que, por ação ou omissão voluntária [...] violar direito e causar dano a outrem', fonte), true);
  assert.equal(trechoConfere('Aquele que, por ação dolosa, violar direito e causar prejuízo', fonte), false);
  assert.equal(trechoConfere('Art. 186.', fonte), null, 'curto demais para dizer');
});

test('conferência: existe, revogado, vetado, inciso, súmula cancelada, inventada, lei ambígua e fora do acervo', () => {
  const { citacoes, resumo } = L.conferirCitacoes({ blocos: [
    { texto: 'Arts. 186 e 194 do CC, art. 9.999 do CC, art. 15 do CDC, art. 5º, X e LXXX, da CF e art. 10.' },
    { texto: 'Súmula 37 do STJ, Súmula 142 do STJ, Súmula 9999 do STJ, Súmula 1, REsp 1.234.567/SP e Lei estadual 1/2000.' },
    { texto: 'De novo o art. 186 do Código Civil.' },
  ] });
  const cod = (t) => citacoes.filter((c) => c.trecho.startsWith(t) && !/\d/.test(c.trecho[t.length] ?? '')).map((c) => c.codigo);
  assert.deepEqual(cod('Arts. 186 e 194'), ['ok', 'artigo_revogado']);
  assert.deepEqual(cod('art. 9.999'), ['artigo_nao_encontrado']);
  assert.deepEqual(cod('art. 15 do CDC'), ['artigo_vetado']);
  assert.deepEqual(cod('art. 5º'), ['inciso_nao_encontrado']);
  assert.deepEqual(cod('art. 10'), ['sem_norma']);
  assert.deepEqual(cod('Súmula 37'), ['ok']);
  assert.deepEqual(cod('Súmula 142'), ['precedente_cancelado']);
  assert.deepEqual(cod('Súmula 9999'), ['precedente_nao_encontrado']);
  assert.deepEqual(cod('Súmula 1'), ['sem_tribunal']);
  assert.deepEqual(cod('REsp'), ['conferir_na_fonte']);
  assert.deepEqual(cod('Lei estadual'), ['fora_do_acervo']);
  const cc186 = citacoes.find((c) => c.artigo === '186');
  assert.equal(cc186.vezes, 2, 'a mesma citação em dois lugares vira uma linha');
  assert.deepEqual(cc186.blocos, [0, 2]);
  assert.match(cc186.texto, /^Art\. 186\. Aquele que/);
  assert.equal(cc186.norma.fonte, 'https://www.planalto.gov.br/ccivil_03/leis/2002/l10406compilada.htm');
  assert.match(citacoes.find((c) => c.codigo === 'precedente_cancelado').texto, /^PRESCREVE EM VINTE ANOS/);
  assert.equal(resumo.erro, 5);
});

test('conferência: na citação longa o texto é comparado com o artigo', () => {
  const certo = 'Art. 186. Aquele que, por ação ou omissão voluntária, negligência ou imprudência, violar direito e causar dano a outrem, ainda que exclusivamente moral, comete ato ilícito. (CC, art. 186)';
  const errado = 'Art. 186. Aquele que, por ação dolosa, violar direito de outrem e causar prejuízo comete ato ilícito grave. (CC, art. 186)';
  const { citacoes } = L.conferirCitacoes({ blocos: [{ texto: certo, citacao: true }, { texto: errado, citacao: true }] });
  assert.deepEqual(citacoes.map((c) => [c.bloco, c.codigo, c.trecho_confere]), [[0, 'ok', true], [1, 'trecho_difere', false]]);
});

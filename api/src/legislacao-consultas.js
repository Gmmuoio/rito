// Consultas ao índice de legislação do Jurídico Open (github.com/criptogus/juridico-open, MIT;
// acervo github.com/ctresb/leis, MIT; ver CREDITOS.md). Roda dentro da thread de legislacao-trabalhador.js:
// o SQLite é síncrono e uma busca por termo comum leva centenas de ms, que não podem travar a API.
//
// O índice (schema 4) é baixado por `npm run legislacao` e aberto SÓ PARA LEITURA, à parte do Postgres:
//   docs(path, commit, sha256, source_url, tipo, uf, ano, versao, revogada, metadata JSON, ...)
//   articles(doc_id, article_number, article_text, line_start, line_end, section) + articles_fts (FTS5)
// Cada resultado aponta o arquivo, as linhas, a revisão do acervo e o link oficial: é uma PISTA para conferir,
// não certifica vigência nem interpretação. A maior parte do acervo é o texto ORIGINAL publicado (sem as
// alterações posteriores); só os códigos e leis mais usados vêm compilados. Por isso cada resultado diz a versão.
import { DatabaseSync } from 'node:sqlite';
import { existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { falha } from './http.js';
import { extrairCitacoes, trechoConfere, corpoDaCitacao } from './legislacao-citacoes.js';

export const SCHEMA = 4;
const RAIZ_API = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const caminhoDoIndice = () => resolve(RAIZ_API, process.env.LEGISLACAO_INDICE || 'dados/legislacao/indice.sqlite');
const MAX_TEXTO = 20000; // um artigo enorme (ex.: anexo) não vira resposta de vários MB

const abrirArquivo = (arquivo) => new DatabaseSync(arquivo, { readOnly: true });

function lerMeta(db) {
  const versao = db.prepare('PRAGMA user_version').get().user_version;
  if (versao !== SCHEMA) throw new Error(`Índice de legislação no schema ${versao}; o Rito lê o ${SCHEMA}. Rode npm run legislacao.`);
  const meta = Object.fromEntries(db.prepare('SELECT key, value FROM meta').all().map((r) => [r.key, r.value]));
  return { commit: meta.commit || null, documentos: Number(meta.documents || 0), artigos: Number(meta.articles || 0), gerado_em: meta.built_at || null };
}

// usado pelo script de download antes de trocar o arquivo
export function conferirIndice(arquivo) {
  const db = abrirArquivo(arquivo);
  try { return lerMeta(db); } finally { db.close(); }
}

let aberto = null; // { arquivo, db, meta, consultas }
function indice() {
  const arquivo = caminhoDoIndice();
  if (aberto?.arquivo === arquivo) return aberto;
  fecharIndice();
  if (!existsSync(arquivo)) falha(503, 'A base de legislação não está instalada neste servidor (npm run legislacao).');
  const db = abrirArquivo(arquivo);
  try { aberto = { arquivo, db, meta: lerMeta(db), consultas: new Map() }; } catch (e) { db.close(); falha(503, e.message); }
  return aberto;
}
export function fecharIndice() { aberto?.db.close(); aberto = null; }
const preparar = (sql) => {
  const ix = indice();
  if (!ix.consultas.has(sql)) ix.consultas.set(sql, ix.db.prepare(sql));
  return ix.consultas.get(sql);
};

// ---------- atalhos dos códigos e leis mais citados ----------
// "art. 186 CC" ou "código civil dano" vão direto à norma compilada (o texto do artigo não contém o nome do código).
const sem = (t) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
export const ATALHOS = [
  { nomes: ['constituicao federal', 'constituicao', 'cf/88', 'cf88', 'crfb', 'cf'], caminho: 'constituicao.md', sigla: 'CF' },
  { nomes: ['codigo de processo civil', 'cpc'], caminho: 'federal/leis-ordinarias/2015/lei-13105-2015-03-16.md', sigla: 'CPC' },
  { nomes: ['codigo de processo penal', 'cpp'], caminho: 'federal/decretos-lei/1941/del-3689-1941-10-03.md', sigla: 'CPP' },
  { nomes: ['codigo de defesa do consumidor', 'cdc'], caminho: 'federal/leis-ordinarias/1990/lei-8078-1990-09-11.md', sigla: 'CDC' },
  { nomes: ['codigo tributario nacional', 'ctn'], caminho: 'federal/leis-ordinarias/1966/lei-5172-1966-10-25.md', sigla: 'CTN' },
  { nomes: ['codigo civil', 'cc'], caminho: 'federal/leis-ordinarias/2002/lei-10406-2002-01-10.md', sigla: 'CC' },
  { nomes: ['codigo penal', 'cp'], caminho: 'federal/decretos-lei/1940/del-2848-1940-12-07.md', sigla: 'CP' },
  { nomes: ['consolidacao das leis do trabalho', 'clt'], caminho: 'federal/decretos-lei/1943/del-5452-1943-05-01.md', sigla: 'CLT' },
  { nomes: ['estatuto da crianca e do adolescente', 'eca'], caminho: 'federal/leis-ordinarias/1990/lei-8069-1990-07-13.md', sigla: 'ECA' },
  { nomes: ['lei geral de protecao de dados', 'lgpd'], caminho: 'federal/leis-ordinarias/2018/lei-13709-2018-08-14.md', sigla: 'LGPD' },
  { nomes: ['estatuto da advocacia', 'eaoab'], caminho: 'federal/leis-ordinarias/1994/lei-8906-1994-07-04.md', sigla: 'EAOAB' },
  { nomes: ['lei do inquilinato'], caminho: 'federal/leis-ordinarias/1991/lei-8245-1991-10-18.md', sigla: 'Lei do Inquilinato' },
  { nomes: ['lei de falencias', 'lei de recuperacao judicial'], caminho: 'federal/leis-ordinarias/2005/lei-11101-2005-02-09.md', sigla: 'Lei 11.101/2005' },
  { nomes: ['lei dos juizados especiais', 'lei dos juizados'], caminho: 'federal/leis-ordinarias/1995/lei-9099-1995-09-26.md', sigla: 'Lei 9.099/1995' },
  { nomes: ['lei de beneficios', 'lei de beneficios da previdencia'], caminho: 'federal/leis-ordinarias/1991/lei-8213-1991-07-24.md', sigla: 'Lei 8.213/1991' },
  { nomes: ['estatuto dos servidores', 'regime juridico unico'], caminho: 'federal/leis-ordinarias/1990/lei-8112-1990-12-11.md', sigla: 'Lei 8.112/1990' },
];
const ATALHO_RE = ATALHOS.flatMap((a) => a.nomes.map((n) => ({ a, re: new RegExp(`(^|[^\\p{L}\\p{N}])${n.replace(/[/.]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'u'), n })))
  .sort((x, y) => y.n.length - x.n.length); // o nome mais longo primeiro ("codigo de processo civil" antes de "cc")

// devolve { atalho, resto } se a busca cita um código pelo nome/sigla (o nome sai da busca de palavras)
export function acharAtalho(q) {
  const s = sem(q);
  for (const { a, re } of ATALHO_RE) {
    const m = re.exec(s);
    if (m) {
      const ini = m.index + m[1].length, fim = m.index + m[0].length;
      return { atalho: a, resto: (q.slice(0, ini) + ' ' + q.slice(fim)).replace(/\s+/g, ' ').trim() };
    }
  }
  return null;
}

// ---------- números de artigo ----------
const ARTIGO_NA_BUSCA = /\bart(?:igo)?\.?\s*(\d{1,3}(?:\.\d{3})+|\d+)(?:[º°oª])?(?:[-–]([A-Za-z]{1,3}))?(?![\p{L}\p{N}])/iu;
export function normalizarNumero(n) {
  const limpo = String(n ?? '').trim().replace(/^art(?:igo)?\.?\s*/i, '').replace(/[º°ª]/g, '').replace(/\.$/, '').replace('–', '-');
  if (!/^(?:\d{1,3}(?:\.\d{3})+|\d+)(?:-[A-Za-z]{1,3})?$/.test(limpo)) falha(400, 'Use um número de artigo como 5, 1-A ou 1.024.');
  return limpo.replace(/\./g, '').toUpperCase();
}
const semMilhar = (q) => q.replace(/\b\d{1,3}(?:\.\d{3})+\b/g, (m) => m.replace(/\./g, ''));
function numeroNaBusca(q) {
  const m = ARTIGO_NA_BUSCA.exec(semMilhar(q));
  return m ? (m[1] + (m[2] ? `-${m[2]}` : '')).toUpperCase() : null;
}

// consulta do usuário → expressão FTS5 segura (cada palavra entre aspas; operadores do usuário não passam)
export function consultaFts(q, modo = 'todas') {
  const palavras = semMilhar(q).match(/[\p{L}\p{N}_]+/gu) || [];
  if (!palavras.length) return null;
  if (modo === 'frase') return `"${palavras.join(' ')}"`;
  const termos = palavras.map((p) => {
    const num = /^(\d+)[º°ª]?$/.exec(p);
    if (!num) return `"${p}"`;
    const d = num[1];
    const agrupado = d.length > 3 ? Number(d).toLocaleString('en-US').replace(/,/g, ' ') : d;
    return `("${d}" OR "${d}º" OR "${d}°" OR "${d}ª" OR "${agrupado}")`;
  });
  return termos.join(modo === 'qualquer' ? ' OR ' : ' AND ');
}

// ---------- formato de saída ----------
const textoOuNulo = (v) => (v === undefined || v === null || v === '' ? null : String(v));
function norma(r) {
  let md = {};
  try { md = JSON.parse(r.metadata || '{}'); } catch { /* metadado ilegível: fica só o que há nas colunas */ }
  const rev = r.revogada ?? md.revogada;
  return {
    caminho: r.path,
    titulo: textoOuNulo(md.titulo),
    tipo: textoOuNulo(md.tipo),
    numero: textoOuNulo(md.numero),
    data: textoOuNulo(md.data),
    uf: textoOuNulo(md.uf),
    ementa: textoOuNulo(md.ementa),
    versao: textoOuNulo(r.versao ?? md.versao),
    // texto com as alterações posteriores (a Constituição não traz "versao", mas a fonte é a página compilada do Planalto)
    compilada: /compilad/i.test(`${r.versao ?? md.versao ?? ''} ${r.source_url ?? ''}`),
    situacao: textoOuNulo(r.situacao),
    revogada: rev === true || rev === 1 || rev === 'true' ? true : (rev === false || rev === 0 || rev === 'false' ? false : null),
    fonte: /^https?:\/\//.test(String(r.source_url || '')) ? r.source_url : null,
    acervo: { commit: r.commit, sha256: r.sha256, origem: r.source_origin || null },
  };
}

// referência curta para pôr depois da citação: "(CC, art. 186)" ou "(Lei nº 13.709 de 14/08/2018, art. 11)"
export function referencia(n, artigo) {
  const nome = ATALHOS.find((a) => a.caminho === n.caminho)?.sigla || n.titulo || [n.tipo, n.numero && `nº ${n.numero}`].filter(Boolean).join(' ') || n.caminho;
  return `(${nome}${artigo ? `, art. ${artigo}` : ''})`;
}

const limitar = (bruto) => {
  const t = semMarkdown(bruto).trim();
  return t.length > MAX_TEXTO ? { texto: t.slice(0, MAX_TEXTO), truncado: true } : { texto: t, truncado: false };
};
const COLS_DOC = 'd.path, d."commit", d.sha256, d.source_url, d.source_origin, d.metadata, d.versao, d.revogada, d.situacao';
// o acervo é Markdown: tira negrito, itálico (*...*) e cabeçalhos para o texto ir limpo para a peça (as quebras de linha ficam)
export const semMarkdown = (t) => String(t ?? '').replace(/\*\*/g, '').replace(/\*([^*\n]+)\*/g, '$1').replace(/^#{1,6}[ \t]*/gm, '');
// palavras que não restringem nada quando a busca já pede o artigo de um código ("art. 5º DA Constituição")
const VAZIAS = new Set(['a', 'o', 'as', 'os', 'da', 'de', 'do', 'das', 'dos', 'e', 'em', 'na', 'no', 'nas', 'nos', 'lei', 'artigo', 'art']);

// ---------- consultas ----------
// no trecho, o termo achado vem entre os caracteres de controle 0x02 e 0x03 (não aparecem em texto de lei, ao contrário de colchetes)
const TRIBUNAL_DO_CAMINHO = (c) => (/^jurisprudencia\/outros-tribunais\/([a-z0-9]+)\//.exec(c)?.[1] || /^jurisprudencia\/([a-z0-9]+)\//.exec(c)?.[1] || '').toUpperCase() || null;
export const PASTAS_TRIBUNAIS = { stf: 'jurisprudencia/stf/', stj: 'jurisprudencia/stj/', tst: 'jurisprudencia/tst/', tnu: 'jurisprudencia/tnu/', trf4: 'jurisprudencia/trf4/', stm: 'jurisprudencia/outros-tribunais/stm/' };
const ehJuris = (caminho) => caminho.startsWith('jurisprudencia/');

// resultado de jurisprudência: o enunciado/tese já limpo para inserir na peça, e o tribunal
function comEnunciado(r) {
  if (!ehJuris(r.caminho)) return r;
  const e = enunciado(textoDoDoc(r.caminho));
  return { ...r, artigo: null, tribunal: TRIBUNAL_DO_CAMINHO(r.caminho), enunciado: e.texto, enunciado_truncado: e.truncado, sem_tese: /afetad|pendente|sobrestad/i.test(r.situacao || ''), referencia: `(${r.titulo || r.caminho})` };
}

// "súmula 37 do stj", "tema 1078", "ADI 4277" digitados na busca: o próprio precedente vem primeiro
function precedentesDiretos(q) {
  const achados = [];
  for (const c of extrairCitacoes([{ texto: q }])) {
    let caminhos = [];
    if (c.tipo === 'sumula') {
      caminhos = c.vinculante ? [`jurisprudencia/stf/sumulas-vinculantes/sumula-vinculante-${c.numero}.md`]
        : (c.tribunal ? [SUMULAS_DIR[c.tribunal]] : ['stj/sumulas/sumula', 'stf/sumulas/sumula', 'tst/sumulas/sumula']).filter(Boolean).map((d) => `jurisprudencia/${d}-${c.numero}.md`);
    } else if (c.tipo === 'tema') {
      caminhos = (c.tribunal === 'STJ' ? ['stj/repetitivos/tema'] : c.tribunal === 'STF' ? ['stf/repercussao-geral/tema'] : ['stj/repetitivos/tema', 'stf/repercussao-geral/tema']).map((d) => `jurisprudencia/${d}-${c.numero}.md`);
    } else if (c.tipo === 'controle') caminhos = [`jurisprudencia/stf/controle-concentrado/${c.classe.toLowerCase()}-${c.numero}.md`];
    for (const caminho of caminhos) {
      const r = docPorCaminho(caminho);
      if (r) achados.push({ doc: r, trecho: c.trecho });
    }
  }
  return achados;
}

export function buscar({ q, tipo, uf, ano, vigentes, modo = 'todas', caminho, escopo, limite = 10, pagina = 1 }) {
  let resto = q;
  let atalho = null;
  const resultadosDiretos = [];
  if (escopo === 'jurisprudencia') {
    caminho ||= 'jurisprudencia/';
    if (pagina === 1) {
      for (const { doc, trecho } of precedentesDiretos(q)) {
        if (!doc.path.startsWith(caminho)) continue;
        const n = norma(doc);
        resultadosDiretos.push(comEnunciado({ ...n, linhas: null, secao: null, trecho: '' }));
        resto = resto.replace(new RegExp(trecho.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'), ' ');
      }
      const sobra = (resto.match(/[\p{L}\p{N}]+/gu) || []).filter((p) => !VAZIAS.has(sem(p)) && !['sumula', 'sumulas', 'tema', 'stj', 'stf', 'tst', 'do', 'vinculante'].includes(sem(p)));
      if (resultadosDiretos.length && !sobra.length) {
        for (const r of resultadosDiretos) r.trecho = r.enunciado.slice(0, 400) + (r.enunciado.length > 400 ? ' … ' : '');
        return { resultados: resultadosDiretos, atalho: null };
      }
    }
  }
  if (!caminho) {
    const a = acharAtalho(q);
    if (a) { atalho = a.atalho; caminho = a.atalho.caminho; resto = a.resto; }
  }
  const num = escopo === 'jurisprudencia' ? null : numeroNaBusca(resto);
  const resultados = [...resultadosDiretos];
  for (const r of resultados) r.trecho = r.enunciado.slice(0, 400) + (r.enunciado.length > 400 ? ' … ' : '');
  // "art. 186 CC": o próprio artigo vem primeiro, mesmo que o texto dele não tenha outras palavras da busca
  if (atalho && num && pagina === 1) {
    const direto = artigo(atalho.caminho, num);
    if (direto) {
      const { ocorrencias, ...n } = direto;
      for (const o of ocorrencias) resultados.push({ ...n, linhas: o.linhas, secao: o.secao, trecho: o.texto.slice(0, 400) + (o.texto.length > 400 ? ' … ' : '') });
    }
    // sobrou só "art. N"? não há o que buscar por palavras
    const sobra = (resto.replace(ARTIGO_NA_BUSCA, ' ').match(/[\p{L}\p{N}]+/gu) || []).filter((p) => !VAZIAS.has(sem(p)));
    if (!sobra.length) return { resultados, atalho: atalho.sigla };
  }
  const expr = consultaFts(resto, modo);
  if (!expr) return { resultados, atalho: atalho?.sigla || null };
  const filtros = [];
  const p = [expr];
  if (tipo) { filtros.push('d.tipo = ? COLLATE NOCASE'); p.push(tipo); }
  if (uf) { filtros.push('d.uf = ?'); p.push(uf.toUpperCase()); }
  if (ano) { filtros.push('d.ano = ?'); p.push(String(ano)); }
  if (vigentes) filtros.push('(d.revogada IS NULL OR d.revogada = 0)');
  if (caminho) { filtros.push('substr(d.path, 1, length(?)) = ?'); p.push(caminho, caminho); }
  if (escopo === 'leis') filtros.push("substr(d.path, 1, 15) <> 'jurisprudencia/'");
  const ordem = num ? 'CASE WHEN a.article_number = ? THEN 0 ELSE 1 END, bm25(articles_fts, 1.0, 4.0), a.id' : 'bm25(articles_fts, 1.0, 4.0), a.id';
  if (num) p.push(num);
  p.push(limite, (pagina - 1) * limite);
  const sql = `SELECT ${COLS_DOC}, a.article_number, a.line_start, a.line_end, a.section,
      snippet(articles_fts, 0, char(2), char(3), ' … ', 40) AS trecho
    FROM articles_fts JOIN articles a ON a.id = articles_fts.rowid JOIN docs d ON d.id = a.doc_id
    WHERE articles_fts MATCH ?${filtros.map((f) => ` AND ${f}`).join('')}
    ORDER BY ${ordem} LIMIT ? OFFSET ?`;
  let linhas;
  try { linhas = preparar(sql).all(...p); } catch (e) {
    if (/fts5|syntax/i.test(e.message)) falha(400, 'Não entendi a busca. Use palavras simples, ex.: "dano moral" ou "art. 186 CC".');
    throw e;
  }
  const ja = new Set(resultados.map((r) => (ehJuris(r.caminho) ? r.caminho : `${r.caminho}#${r.linhas?.[0]}`)));
  for (const r of linhas) {
    // jurisprudência: um resultado por precedente (o registro pode estar em vários pedaços)
    const chave = ehJuris(r.path) ? r.path : `${r.path}#${r.line_start}`;
    if (ja.has(chave)) continue;
    ja.add(chave);
    const n = norma(r);
    resultados.push(comEnunciado({ ...n, artigo: r.article_number, linhas: [r.line_start, r.line_end], secao: r.section, trecho: semMarkdown(r.trecho), referencia: referencia(n, r.article_number) }));
  }
  return { resultados, atalho: atalho?.sigla || null };
}

// todas as ocorrências do artigo na norma (a numeração recomeça em anexos e no ADCT: não escolhemos por heurística)
export function artigo(caminho, numero) {
  const n = normalizarNumero(numero);
  const linhas = preparar(`SELECT ${COLS_DOC}, a.article_number, a.article_text, a.line_start, a.line_end, a.section
    FROM articles a JOIN docs d ON d.id = a.doc_id WHERE d.path = ? AND a.article_number = ? ORDER BY a.id`).all(caminho, n);
  if (!linhas.length) return null;
  const doc = norma(linhas[0]);
  return {
    ...doc,
    artigo: n,
    referencia: referencia(doc, n),
    ocorrencias: linhas.map((r) => ({ linhas: [r.line_start, r.line_end], secao: r.section, ...limitar(r.article_text) })),
  };
}

export function status() {
  try {
    return { disponivel: true, ...indice().meta };
  } catch (e) {
    return { disponivel: false, motivo: e.message };
  }
}
export const acervo = () => indice().meta.commit;

// ---------- conferência das citações de uma peça ----------
// Para cada citação achada (legislacao-citacoes.js): a norma existe no acervo? o artigo existe nela? foi revogado ou
// vetado? o inciso/parágrafo citado está lá? a súmula existe e não foi cancelada? E, na citação longa, o trecho bate
// com o texto do artigo? Não interpreta nada: aponta o que conferir. Acórdão não está no acervo: "conferir na fonte".
const ESPECIES_DIR = {
  lei: ['leis-ordinarias', 'lei'], lcp: ['leis-complementares', 'lcp'], del: ['decretos-lei', 'del'],
  dec: ['decretos', 'dec'], mpv: ['medidas-provisorias', 'mpv'], emc: ['emendas-constitucionais', 'emc'],
};
const ESPECIE_NOME = { lei: 'Lei', lcp: 'Lei Complementar', del: 'Decreto-Lei', dec: 'Decreto', mpv: 'Medida Provisória', emc: 'Emenda Constitucional' };
const SUMULAS_DIR = { STJ: 'stj/sumulas/sumula', STF: 'stf/sumulas/sumula', TST: 'tst/sumulas/sumula', TNU: 'tnu/sumulas/sumula', TRF4: 'trf4/sumulas/sumula', STM: 'outros-tribunais/stm/sumula' };
const MAX_TEXTO_CONFERENCIA = 1500;
const ALERTA_SITUACAO = /cancelad|revogad|sem efic|superad/i;

const docPorCaminho = (caminho) => preparar(`SELECT ${COLS_DOC} FROM docs d WHERE d.path = ?`).get(caminho);
const docsPorPadrao = (glob) => preparar(`SELECT ${COLS_DOC} FROM docs d WHERE d.path GLOB ? ORDER BY d.path LIMIT 6`).all(glob);
const textoDoDoc = (caminho) => preparar(`SELECT group_concat(article_text, char(10)) AS t FROM (SELECT a.article_text FROM articles a JOIN docs d ON d.id = a.doc_id
  WHERE d.path = ? ORDER BY a.id LIMIT 6)`).get(caminho)?.t ?? '';
const nomeDaNorma = (n) => ATALHOS.find((a) => a.caminho === n.caminho)?.sigla || n.titulo || n.caminho;
const romano = (r) => r.replace(/[^IVXLC]/g, '');
const curto = (t) => (t.length > MAX_TEXTO_CONFERENCIA ? { texto: t.slice(0, MAX_TEXTO_CONFERENCIA), truncado: true } : { texto: t, truncado: false });
const resumoNorma = (n) => n && { caminho: n.caminho, titulo: n.titulo, fonte: n.fonte, compilada: n.compilada, revogada: n.revogada, versao: n.versao, situacao: n.situacao };

// lei citada → { norma } | { opcoes } | { codigo, mensagem }
function resolverLei(lei) {
  if (!lei) return { codigo: 'sem_norma', mensagem: 'Artigo sem a norma: diga de qual lei é (ex.: “art. 10 do CPC”).' };
  if (lei.caminho) { const r = docPorCaminho(lei.caminho); return r ? { norma: norma(r) } : { codigo: 'norma_nao_encontrada', mensagem: 'Norma não encontrada no acervo instalado.' }; }
  const nome = `${ESPECIE_NOME[lei.especie] || 'Lei'} ${Number(lei.numero).toLocaleString('pt-BR')}${lei.ano ? `/${lei.ano}` : ''}`;
  if (lei.esfera !== 'federal') return { codigo: 'fora_do_acervo', mensagem: `${nome} (${lei.esfera}): o acervo tem só normas federais. Confira na fonte.` };
  const [dir, pref] = ESPECIES_DIR[lei.especie] || ESPECIES_DIR.lei;
  const rs = docsPorPadrao(lei.ano ? `federal/${dir}/${lei.ano}/${pref}-${lei.numero}-${lei.ano}-*` : `federal/${dir}/*/${pref}-${lei.numero}-*`);
  if (!rs.length) return { codigo: 'norma_nao_encontrada', mensagem: `${nome} não existe no acervo federal. Confira o número e o ano.` };
  if (rs.length > 1) return { codigo: 'norma_ambigua', mensagem: `Há mais de uma ${nome}: ponha o ano (ex.: ${nome}/${rs[0].path.split('/')[2]}).`, opcoes: rs.map((r) => norma(r).titulo || r.path) };
  return { norma: norma(rs[0]) };
}

// o texto do artigo começa com "(Revogado ...)" ou "(VETADO)"?
const corpoDoArtigo = (t) => t.replace(/^\s*Art\.?\s*[\d.]+\s*[º°ª]?(?:\s*-\s*[A-Z]{1,2})?\s*\.?\s*/i, '');
const situacaoDoTexto = (t) => (/^\(?\s*revogad/i.test(t) ? 'revogado' : /^\(?\s*vetad/i.test(t) ? 'vetado' : null);

function conferirArtigo(n, a, citado) {
  const nome = nomeDaNorma(n);
  const rotulo = `art. ${a.numero}${a.paragrafo ? `, § ${a.paragrafo}` : ''}${a.unico ? ', parágrafo único' : ''}${a.incisos.length ? `, ${a.incisos.join(', ')}` : ''}`;
  const base = { norma: resumoNorma(n), artigo: a.numero, referencia: referencia(n, a.numero) };
  let achado;
  try { achado = artigo(n.caminho, a.numero); } catch { return { ...base, nivel: 'erro', codigo: 'numero_invalido', mensagem: `Número de artigo inválido (${a.numero}).` }; }
  if (!achado) {
    return n.compilada
      ? { ...base, nivel: 'erro', codigo: 'artigo_nao_encontrado', mensagem: `O ${rotulo} (${nome}) não existe no texto compilado.` }
      : { ...base, nivel: 'atencao', codigo: 'artigo_nao_encontrado', mensagem: `O ${rotulo} (${nome}) não está no texto original. Pode ter sido incluído por lei posterior: confira na fonte.` };
  }
  const textos = achado.ocorrencias.map((o) => o.texto);
  const primeiro = curto(textos[0]);
  const r = { ...base, ...primeiro, ocorrencias: textos.length };
  const sit = situacaoDoTexto(corpoDoArtigo(textos[0]));
  if (sit) return { ...r, nivel: 'erro', codigo: `artigo_${sit}`, mensagem: `O ${rotulo} (${nome}) está ${sit} no texto do acervo.` };
  if (n.revogada === true) return { ...r, nivel: 'erro', codigo: 'norma_revogada', mensagem: `${nome} está marcada como revogada no acervo.` };
  const todos = textos.join('\n');
  for (const i of a.incisos) {
    const m = new RegExp(`(?:^|\\n)\\s*${romano(i)}\\s*[-–—]\\s*(.{0,40})`).exec(todos);
    if (!m) return { ...r, nivel: 'atencao', codigo: 'inciso_nao_encontrado', mensagem: `O inciso ${i} não aparece no art. ${a.numero} (${nome})${n.compilada ? '' : ' (texto original)'}.` };
    if (/^\(?\s*revogad/i.test(m[1])) return { ...r, nivel: 'erro', codigo: 'inciso_revogado', mensagem: `O inciso ${i} do art. ${a.numero} (${nome}) está revogado no texto do acervo.` };
  }
  if (a.paragrafo && !new RegExp(`§\\s*${a.paragrafo}\\s*[º°o]?(?!\\d)`).test(todos)) return { ...r, nivel: 'atencao', codigo: 'paragrafo_nao_encontrado', mensagem: `O § ${a.paragrafo} não aparece no art. ${a.numero} (${nome}).` };
  if (a.unico && !/par[aá]grafo\s+[uú]nico/i.test(todos)) return { ...r, nivel: 'atencao', codigo: 'paragrafo_nao_encontrado', mensagem: `O art. ${a.numero} (${nome}) não tem parágrafo único.` };
  const versao = n.compilada ? 'texto compilado' : 'texto original publicado (alterações posteriores não aparecem aqui)';
  const repete = textos.length > 1 ? ` A numeração aparece ${textos.length} vezes nesta norma (ex.: ADCT ou anexo): confira qual é.` : '';
  if (citado !== undefined) {
    const confere = trechoConfere(citado, todos);
    if (confere === false) return { ...r, trecho_confere: false, nivel: 'atencao', codigo: 'trecho_difere', mensagem: `O texto citado não bate com o ${rotulo} (${nome}) no acervo (${versao}). Pode ser outra redação: confira na fonte.` };
    if (confere === true) return { ...r, trecho_confere: true, nivel: 'ok', codigo: 'ok', mensagem: `Artigo existe e o texto citado confere com o ${versao}.${repete}` };
  }
  return { ...r, nivel: 'ok', codigo: 'ok', mensagem: `O ${rotulo} (${nome}) existe no ${versao}.${repete}` };
}

// enunciado/tese de súmula, tema, OJ, PUIL e ação de controle. O acervo traz o registro de cada tribunal num formato:
// seções com rótulo (STJ: "Enunciado", "teseFirmada"; STF/TNU: "Tese", "Questão"), o JSON do CNJ (ADI/ADPF: textoEmenta)
// ou o texto do caderno em PDF (STF e TST: linhas quebradas no meio, hifenização e cabeçalho de página no meio do texto).
const ROTULOS_ENUNCIADO = ['teseFirmada', 'Tese', 'Enunciado', 'Questão', 'tese', 'questaoSubmetidaAJulgamento'];
const RODAPE_PDF = /^(?:A-\d+|Súmulas|Orientações Jurisprudenciais.*|SÚMULAS.*|Página \d+.*)$/;
const FIM_ENUNCIADO = /\n\s*(?:Data de Aprovação|Fonte de Publicação|Referência Legislativa|Precedentes|Órgão Julgador|Observaç(?:ão|ões)|Histórico)\b/;

// junta as linhas quebradas do PDF ("LEGALI-\nDADE" → "LEGALIDADE"); itens I -, II -, a) começam linha nova
export function juntarLinhasPdf(t) {
  const linhas = t.split('\n').map((l) => l.trim()).filter((l) => l && !RODAPE_PDF.test(l));
  let out = '';
  for (const l of linhas) {
    if (!out) { out = l; continue; }
    if (/^(?:[IVXL]+\s*[-–—]|[a-z]\)\s)/.test(l)) out += '\n' + l;
    else if (/\p{L}-$/u.test(out) && /^\p{L}/u.test(l)) out = out.slice(0, -1) + l;
    else out += ' ' + l;
  }
  return out.replace(/[ \t]+/g, ' ').trim();
}

export function enunciadoJuris(bruto) {
  const t = semMarkdown(String(bruto ?? '')).replace(/\r\n?/g, '\n');
  for (const rotulo of ROTULOS_ENUNCIADO) {
    const m = new RegExp('(?:^|\\n)\\s*' + rotulo + '\\s*\\n+([^\\n][\\s\\S]*?)(?:\\n\\s*\\n|$)').exec(t);
    if (m && !/^n[aã]o informad/i.test(m[1].trim())) return curto(juntarLinhasPdf(m[1]));
  }
  const json = t.indexOf('{');
  if (json >= 0 && /\x60\x60\x60json|"orgao"\s*:/.test(t)) {
    try {
      const o = JSON.parse(t.slice(json, t.lastIndexOf('}') + 1));
      const v = o.textoEmenta || o.tese || o.textoDecisao;
      if (typeof v === 'string' && v.trim()) return curto(juntarLinhasPdf(v));
    } catch { /* registro sem JSON válido: segue para o texto */ }
  }
  // texto de caderno: tira o título (# ...), o cabeçalho em maiúsculas ("SÚMULA 473", "SUM-331 CONTRATO ...") e o que vem depois do enunciado
  let corpo = t.replace(/^[^\n]*\n+/, '');
  const fimEnunc = FIM_ENUNCIADO.exec(corpo);
  if (fimEnunc) corpo = corpo.slice(0, fimEnunc.index);
  let linhas = corpo.split('\n');
  // caderno do TST: "SUM-331 TÍTULO ... (nova redação) - Res. 174/2011, DEJT divulgado em ..." ocupa várias linhas
  const primeira = linhas.findIndex((l) => l.trim());
  if (primeira >= 0 && /^(?:SUM|OJ)-/.test(linhas[primeira].trim())) {
    const fimCab = linhas.findIndex((l, k) => k >= primeira && k < primeira + 10 && /\b(?:DJ|DEJT)\b/.test(l));
    if (fimCab >= 0) {
      let k = fimCab + 1;
      while (k < linhas.length && (/^\s*[a-zç]/.test(linhas[k]) || /\b(?:DJ|DEJT)\b/.test(linhas[k]))) k++; // "icada no DEJT ..." ainda é cabeçalho
      linhas = linhas.slice(k);
    }
  }
  const maiuscula = (l) => { const letras = l.replace(/[^\p{L}]/gu, ''); return letras.length >= 3 && letras === letras.toUpperCase(); };
  let i = 0;
  while (i < linhas.length && (!linhas[i].trim() || maiuscula(linhas[i]) || /^(?:SÚMULA|SUM|OJ)[\s-]*[\w-]*\s*\d*$/i.test(linhas[i].trim()) || /^(?:Súmula|Tema|PUIL)\s+\d+\s*$/i.test(linhas[i].trim()))) {
    i++;
    if (/\(cancelad|\bDJ\b|DEJT|Res\.\s*\d/i.test(linhas[i - 1]) && i < linhas.length && !maiuscula(linhas[i])) break; // fim do cabeçalho do TST
  }
  return curto(juntarLinhasPdf(linhas.slice(i).join('\n')));
}
const enunciado = enunciadoJuris;

function conferirPrecedente(c) {
  if (c.tipo === 'sumula' || c.tipo === 'tema') {
    const rotulo = c.tipo === 'sumula' ? `Súmula${c.vinculante ? ' Vinculante' : ''} ${c.numero}` : `Tema ${c.numero}`;
    const dirs = c.tipo === 'sumula'
      ? (c.vinculante ? ['stf/sumulas-vinculantes/sumula-vinculante'] : (c.tribunal ? [SUMULAS_DIR[c.tribunal]].filter(Boolean) : []))
      : (c.tribunal === 'STJ' ? ['stj/repetitivos/tema'] : c.tribunal === 'STF' ? ['stf/repercussao-geral/tema'] : ['stj/repetitivos/tema', 'stf/repercussao-geral/tema']);
    if (!dirs.length) return { nivel: 'conferir', codigo: 'sem_tribunal', mensagem: `${rotulo}: diga o tribunal (ex.: “${rotulo} do STJ”).` };
    const achados = dirs.map((d) => docPorCaminho(`jurisprudencia/${d}-${c.numero}.md`)).filter(Boolean);
    if (!achados.length) return { nivel: 'erro', codigo: 'precedente_nao_encontrado', mensagem: `${rotulo}${c.tribunal ? ` do ${c.tribunal}` : ''} não existe no acervo. Confira o número e o tribunal.` };
    if (achados.length > 1) return { nivel: 'conferir', codigo: 'tribunal_ambiguo', mensagem: `Há ${rotulo} no STJ e no STF: diga qual.`, opcoes: achados.map((r) => norma(r).titulo) };
    const n = norma(achados[0]);
    const r = { norma: resumoNorma(n), referencia: `(${n.titulo || rotulo})`, ...enunciado(textoDoDoc(n.caminho)) };
    if (n.revogada === true || ALERTA_SITUACAO.test(n.situacao || '')) return { ...r, nivel: 'erro', codigo: 'precedente_cancelado', mensagem: `${n.titulo || rotulo}: ${n.situacao || 'cancelada/revogada'} no acervo.` };
    return { ...r, nivel: 'ok', codigo: 'ok', mensagem: `${n.titulo || rotulo} existe${n.situacao ? ` (${n.situacao})` : ''}. Confira se o enunciado sustenta o que a peça afirma.` };
  }
  if (c.tipo === 'controle') {
    const r = docPorCaminho(`jurisprudencia/stf/controle-concentrado/${c.classe.toLowerCase()}-${c.numero}.md`);
    if (!r) return { nivel: 'conferir', codigo: 'conferir_na_fonte', mensagem: `${c.classe} ${c.numero} não está no acervo: confira no site do STF.` };
    const n = norma(r);
    return { norma: resumoNorma(n), referencia: `(${n.titulo || `${c.classe} ${c.numero}`})`, nivel: 'ok', codigo: 'ok', mensagem: `${n.titulo || `${c.classe} ${c.numero}`} existe no acervo do STF. Confira o que foi decidido na fonte.` };
  }
  return { nivel: 'conferir', codigo: 'conferir_na_fonte', mensagem: 'Acórdãos não estão no acervo: confira o número, a data e o trecho no site do tribunal.' };
}

/**
 * blocos: [{ texto, citacao }] (citacao = citação longa). Devolve { citacoes, resumo }.
 * Cada citação: { bloco, blocos, vezes, trecho, tipo, nivel: ok|atencao|erro|conferir, codigo, mensagem,
 *   norma?, artigo?, referencia?, texto?, truncado?, trecho_confere?, opcoes? }
 */
export function conferirCitacoes({ blocos }) {
  indice(); // sem índice: 503 antes de qualquer coisa
  const saida = new Map();
  const leis = new Map(); // a mesma lei citada várias vezes é resolvida uma vez
  const resolver = (lei) => {
    const k = JSON.stringify(lei);
    if (!leis.has(k)) leis.set(k, resolverLei(lei));
    return leis.get(k);
  };
  const juntar = (chave, c, r) => {
    const ja = saida.get(chave);
    if (ja) { ja.vezes++; if (!ja.blocos.includes(c.bloco)) ja.blocos.push(c.bloco); return; }
    saida.set(chave, { bloco: c.bloco, blocos: [c.bloco], vezes: 1, trecho: c.trecho, tipo: c.tipo, ...r });
  };
  for (const c of extrairCitacoes(blocos)) {
    // na citação longa com um artigo só, confere também o texto citado
    const citado = c.citacao && c.tipo === 'artigo' && c.artigos.length === 1 ? corpoDaCitacao(blocos[c.bloco].texto) : undefined;
    const so = c.citacao ? `#${c.bloco}` : '';
    if (c.tipo === 'artigo' || c.tipo === 'norma') {
      const l = resolver(c.lei);
      if (!l.norma) { juntar(`${c.tipo}|${c.trecho}${so}`, c, { nivel: l.codigo === 'norma_nao_encontrada' ? 'erro' : 'conferir', codigo: l.codigo, mensagem: l.mensagem, opcoes: l.opcoes }); continue; }
      if (c.tipo === 'norma') {
        const n = l.norma;
        const r = { norma: resumoNorma(n), referencia: `(${nomeDaNorma(n)})` };
        juntar(`norma|${n.caminho}`, c, n.revogada === true
          ? { ...r, nivel: 'erro', codigo: 'norma_revogada', mensagem: `${nomeDaNorma(n)} está marcada como revogada no acervo.` }
          : { ...r, nivel: 'ok', codigo: 'ok', mensagem: `${nomeDaNorma(n)} existe no acervo${n.situacao ? ` (${n.situacao})` : ''}.` });
        continue;
      }
      for (const a of c.artigos) {
        juntar(`artigo|${l.norma.caminho}|${a.numero}|${a.incisos}|${a.paragrafo}|${a.unico}${so}`, c, conferirArtigo(l.norma, a, citado));
      }
      continue;
    }
    juntar(`${c.tipo}|${c.tribunal || c.classe || ''}|${c.numero || c.trecho}`, c, conferirPrecedente(c));
  }
  const citacoes = [...saida.values()];
  const resumo = { ok: 0, atencao: 0, erro: 0, conferir: 0 };
  for (const c of citacoes) resumo[c.nivel]++;
  return { citacoes, resumo };
}

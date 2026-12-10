// Índice de legislação FICTÍCIO e pequeno, no mesmo schema (4) do Jurídico Open, para os testes não dependerem
// do arquivo real (1,5 GB). Os textos imitam o formato do acervo (Markdown), não são cópia fiel das normas.
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const DOCS = [
  {
    path: 'constituicao.md', source_url: 'https://www.planalto.gov.br/ccivil_03/constituicao/constituicaocompilado.htm', versao: null, revogada: null,
    md: { titulo: 'Constituição da República Federativa do Brasil de 1988', tipo: 'Constituição' },
    arts: [
      ['5', '**Art. 5º** Todos são iguais perante a lei, sem distinção de qualquer natureza.\n\nX - são invioláveis a intimidade, a vida privada, a honra e a imagem das pessoas;\n\nLXXVIII - a todos é assegurada a razoável duração do processo.', 'Título II'],
      ['5', '**Art. 5º.** Não se aplicam às eleições previstas para 15 de novembro de 1988 o disposto no art. 16.', 'ADCT'],
    ],
  },
  {
    path: 'federal/leis-ordinarias/2002/lei-10406-2002-01-10.md', source_url: 'https://www.planalto.gov.br/ccivil_03/leis/2002/l10406compilada.htm', versao: 'compilada (texto vigente)', revogada: 0,
    md: { titulo: 'Lei nº 10.406 de 10/01/2002', tipo: 'Lei Ordinária', numero: '10.406', ementa: 'Institui o Código Civil.' },
    arts: [
      ['186', '**Art. 186.** Aquele que, por ação ou omissão voluntária, negligência ou imprudência, violar direito e causar dano a outrem, ainda que exclusivamente moral, comete ato ilícito.', null],
      ['927', '**Art. 927.** Aquele que, por ato ilícito (arts. 186 e 187), causar dano a outrem, fica obrigado a repará-lo.', null],
      ['194', '**Art. 194.** *(Revogado pela Lei nº 11.280, de 16/2/2006)*', null],
    ],
  },
  {
    path: 'federal/leis-ordinarias/1990/lei-8078-1990-09-11.md', source_url: 'https://www.planalto.gov.br/ccivil_03/leis/l8078compilado.htm', versao: 'compilada (texto vigente)', revogada: 0,
    md: { titulo: 'Lei nº 8.078 de 11/09/1990', tipo: 'Lei Ordinária', numero: '8.078' },
    arts: [['18', '**Art. 18.** Os fornecedores respondem solidariamente pelos vícios de qualidade do produto. [Redação dada pela lei X]', null], ['15', '**Art. 15.** (VETADO).', null]],
  },
  {
    path: 'federal/leis-ordinarias/1950/lei-1-1950-01-01.md', source_url: 'javascript:alert(1)', versao: 'original', revogada: 1,
    md: { titulo: 'Lei nº 1 de 01/01/1950', tipo: 'Lei Ordinária', numero: '1', revogada: true },
    arts: [['1', '**Art. 1º** Fica instituída a indenização por dano moral fictício.', null]],
  },
  {
    path: 'jurisprudencia/stj/sumulas/sumula-37.md', source_url: 'https://scon.stj.jus.br/', versao: 'caderno consolidado do tribunal', revogada: null,
    md: { titulo: 'Súmula nº 37 do STJ', tipo: 'Súmula' },
    arts: [[null, '# Súmula nº 37 do STJ\n\nSão cumuláveis as indenizações por dano material e dano moral oriundos do mesmo fato.', null]],
  },
  {
    path: 'jurisprudencia/stj/sumulas/sumula-142.md', source_url: 'https://scon.stj.jus.br/', versao: 'caderno consolidado do tribunal', revogada: 1,
    md: { titulo: 'Súmula nº 142 do STJ', tipo: 'Súmula' },
    arts: [[null, '# Súmula nº 142 do STJ\n\nEnunciado\nPRESCREVE EM VINTE ANOS A AÇÃO PARA EXIGIR A ABSTENÇÃO DO USO DE MARCA COMERCIAL.\n\nÓrgão Julgador\nSEGUNDA SEÇÃO', null]],
  },
];

export function criarIndiceFicticio({ schema = 4 } = {}) {
  const arquivo = join(mkdtempSync(join(tmpdir(), 'rito-leis-')), 'indice.sqlite');
  const db = new DatabaseSync(arquivo);
  db.exec(`PRAGMA user_version = ${schema};
    CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE docs (id INTEGER PRIMARY KEY, path TEXT NOT NULL UNIQUE, "commit" TEXT NOT NULL, sha256 TEXT NOT NULL, source_url TEXT, source_origin TEXT,
      tipo TEXT, uf TEXT, ano TEXT, data TEXT, urn TEXT, versao TEXT, revogada INTEGER, situacao TEXT, ementa TEXT, metadata TEXT NOT NULL, n_articles INTEGER NOT NULL);
    CREATE TABLE articles (id INTEGER PRIMARY KEY, doc_id INTEGER NOT NULL, article_number TEXT, article_text TEXT NOT NULL, line_start INTEGER NOT NULL, line_end INTEGER NOT NULL, section TEXT);
    CREATE VIRTUAL TABLE articles_fts USING fts5(article_text, article_number, content='articles', content_rowid='id', tokenize='unicode61 remove_diacritics 2');`);
  const meta = db.prepare('INSERT INTO meta VALUES (?, ?)');
  for (const [k, v] of [['schema_version', String(schema)], ['commit', 'f'.repeat(40)], ['documents', String(DOCS.length)], ['articles', '7'], ['built_at', '2026-12-01T00:00:00+00:00']]) meta.run(k, v);
  const doc = db.prepare(`INSERT INTO docs (path, "commit", sha256, source_url, source_origin, tipo, versao, revogada, ementa, metadata, n_articles) VALUES (?, ?, ?, ?, 'frontmatter', ?, ?, ?, ?, ?, ?)`);
  const art = db.prepare('INSERT INTO articles (doc_id, article_number, article_text, line_start, line_end, section) VALUES (?, ?, ?, ?, ?, ?)');
  for (const d of DOCS) {
    const { lastInsertRowid: id } = doc.run(d.path, 'f'.repeat(40), 'a'.repeat(64), d.source_url, d.md.tipo, d.versao, d.revogada, d.md.ementa ?? null, JSON.stringify({ ...d.md, versao: d.versao }), d.arts.length);
    let linha = 10;
    for (const [n, t, s] of d.arts) { art.run(id, n, t, linha, linha + 2, s); linha += 5; }
  }
  db.exec("INSERT INTO articles_fts (articles_fts) VALUES ('rebuild')");
  db.close();
  return arquivo;
}

// Acha as citações de uma peça (artigos de lei, leis, súmulas, temas, ações de controle e julgados) para a
// conferência com o acervo do Jurídico Open (legislacao-consultas.js → conferirCitacoes). Só lê o texto: não consulta
// nada, não usa IA e não "corrige" nada. O que não dá para identificar com segurança fica de fora ou volta como
// "conferir na fonte"; a conferência aponta, quem decide é o advogado.
//
// Entrada: blocos da peça [{ texto, citacao }] (citacao = citação longa/recuada). Dentro de uma citação longa o texto é
// da fonte (o artigo citado pode mencionar outros artigos e ADIs): ali só vale a referência entre parênteses no fim,
// "(CC, art. 186)", que é o que diz de onde o trecho saiu.

// mesma posição no texto original e no "dobrado" (minúsculas, sem acento): o índice de um vale para o outro
export function dobrar(t) {
  let out = '';
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    const b = c.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    out += b.length === 1 ? b : (c.toLowerCase().length === 1 ? c.toLowerCase() : c);
  }
  return out;
}

const NUM = String.raw`\d{1,3}(?:\.\d{3})+|\d+`;
const ORD = String.raw`\s*(?:[º°ª]|o(?![a-z0-9]))?`;
const ARTNUM = String.raw`(${NUM})${ORD}(?:\s*[-–]\s*([a-z]{1,2})(?![a-z0-9]))?`;
const NO = String.raw`(?:n[º°o]?s?\.?\s*|numero\s+)?`;

// códigos e leis citados pelo nome/sigla → caminho no acervo (os mesmos dos atalhos da busca, mais variações de escrita)
export const SIGLAS = [
  { nomes: ['constituicao federal de 1988', 'constituicao da republica federativa do brasil', 'constituicao da republica', 'constituicao federal', 'carta magna', 'crfb/88', 'crfb/1988', 'crfb', 'cf/88', 'cf/1988', 'cf'], caminho: 'constituicao.md' },
  { nomes: ['codigo de processo civil de 2015', 'codigo de processo civil', 'novo codigo de processo civil', 'cpc/2015', 'cpc/15', 'ncpc', 'cpc'], caminho: 'federal/leis-ordinarias/2015/lei-13105-2015-03-16.md' },
  { nomes: ['codigo de processo penal', 'cpp'], caminho: 'federal/decretos-lei/1941/del-3689-1941-10-03.md' },
  { nomes: ['codigo de defesa do consumidor', 'codigo de protecao e defesa do consumidor', 'cdc'], caminho: 'federal/leis-ordinarias/1990/lei-8078-1990-09-11.md' },
  { nomes: ['codigo tributario nacional', 'ctn'], caminho: 'federal/leis-ordinarias/1966/lei-5172-1966-10-25.md' },
  { nomes: ['codigo civil de 2002', 'codigo civil', 'cc/2002', 'cc/02', 'cc'], caminho: 'federal/leis-ordinarias/2002/lei-10406-2002-01-10.md' },
  { nomes: ['codigo penal', 'cp'], caminho: 'federal/decretos-lei/1940/del-2848-1940-12-07.md' },
  { nomes: ['consolidacao das leis do trabalho', 'clt'], caminho: 'federal/decretos-lei/1943/del-5452-1943-05-01.md' },
  { nomes: ['estatuto da crianca e do adolescente', 'eca'], caminho: 'federal/leis-ordinarias/1990/lei-8069-1990-07-13.md' },
  { nomes: ['lei geral de protecao de dados pessoais', 'lei geral de protecao de dados', 'lgpd'], caminho: 'federal/leis-ordinarias/2018/lei-13709-2018-08-14.md' },
  { nomes: ['estatuto da advocacia e da oab', 'estatuto da advocacia', 'eaoab'], caminho: 'federal/leis-ordinarias/1994/lei-8906-1994-07-04.md' },
  { nomes: ['lei do inquilinato'], caminho: 'federal/leis-ordinarias/1991/lei-8245-1991-10-18.md' },
  { nomes: ['lei de falencias', 'lei de recuperacao judicial e falencias', 'lei de recuperacao judicial'], caminho: 'federal/leis-ordinarias/2005/lei-11101-2005-02-09.md' },
  { nomes: ['lei dos juizados especiais', 'lei dos juizados'], caminho: 'federal/leis-ordinarias/1995/lei-9099-1995-09-26.md' },
  { nomes: ['lei de beneficios da previdencia social', 'lei de beneficios'], caminho: 'federal/leis-ordinarias/1991/lei-8213-1991-07-24.md' },
  { nomes: ['estatuto dos servidores publicos federais', 'regime juridico unico'], caminho: 'federal/leis-ordinarias/1990/lei-8112-1990-12-11.md' },
];
const escapar = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
const NOMES = SIGLAS.flatMap((s) => s.nomes.map((n) => ({ n, caminho: s.caminho }))).sort((a, b) => b.n.length - a.n.length);
const SIGLA_RE = `(${NOMES.map((x) => escapar(x.n)).join('|')})(?![a-z0-9])`;
const caminhoDaSigla = (n) => NOMES.find((x) => x.n === n.replace(/\s+/g, ' '))?.caminho;

// lei, lei complementar, decreto-lei, decreto, medida provisória e emenda constitucional pelo número (e ano, se houver)
const ESPECIES = [
  [/^(lei\s+complementar|lcp?)$/, 'lcp'], [/^(decreto[-\s]lei|dl)$/, 'del'], [/^decreto$/, 'dec'],
  [/^(medida\s+provisoria|mpv?)$/, 'mpv'], [/^(emenda\s+constitucional|ec)$/, 'emc'], [/^lei$/, 'lei'],
];
const LEI_RE = String.raw`(lei\s+complementar|lcp?|decreto[-\s]lei|dl|decreto|medida\s+provisoria|mpv?|emenda\s+constitucional|ec|lei)(?:\s+(federal|estadual|municipal|distrital))?\s*${NO}(${NUM})(?:\s*/\s*(\d{4}|\d{2})(?!\d)|,?\s+de\s+\d{1,2}(?:º|°|o)?\s+de\s+[a-z]+\s+de\s+(\d{4}))?(?![\d/])`;
const MESMA_RE = String.raw`(?:mesmo\s+(?:codigo|diploma|estatuto)|mesma\s+lei|referid[oa]\s+(?:codigo|diploma|lei|estatuto)|deste\s+(?:codigo|diploma|estatuto)|desta\s+lei|citad[oa]\s+(?:codigo|diploma|lei))`;
const LEI_OU_SIGLA = `(?:${LEI_RE}|${SIGLA_RE}|(${MESMA_RE}))`;

function ano4(a) {
  if (!a) return null;
  if (a.length === 4) return a;
  const yy = Number(a); const agora = new Date().getFullYear() % 100;
  return String(yy > agora ? 1900 + yy : 2000 + yy);
}

// m: resultado de uma regex que tem LEI_OU_SIGLA a partir do grupo g
function leiDoMatch(m, g) {
  if (m[g]) {
    const especie = ESPECIES.find(([re]) => re.test(m[g].replace(/\s+/g, ' ')))?.[1] ?? 'lei';
    return { especie, esfera: m[g + 1] || 'federal', numero: m[g + 2].replace(/\./g, ''), ano: ano4(m[g + 3] || m[g + 4]) };
  }
  if (m[g + 5]) return { caminho: caminhoDaSigla(m[g + 5]) };
  if (m[g + 6]) return { mesma: true };
  return null;
}

// ---------- artigos ----------
const RE_ART = new RegExp(String.raw`(?<![a-z0-9])(?:arts?\.?|artigos?)\s*(?=\d)`, 'g');
const RE_NUM = new RegExp(String.raw`\s*${ARTNUM}`, 'y');
// qualificadores depois do número: ", I", ", incisos I e II", "§ 2º", "parágrafo único", "alínea b", "caput"
// (o romano sem "inciso" só depois de vírgula: "art. 186 CC" não vira inciso "CC")
const RE_QUAL = new RegExp(String.raw`(?:\s*,?\s*inc(?:iso)?s?\.?\s*([ivxlc]+)(?![a-z0-9])|\s*,\s*([ivxlc]+)(?=\s*(?:[,;.)]|e\s|$|d[oa]s?\s))|\s*,?\s*(§{1,2})\s*(\d+)${ORD}|\s*,?\s*par(?:agrafo|\.)?\s*unico|\s*,?\s*al(?:inea|\.)?\s*["“']?([a-z])["”']?(?![a-z0-9])|\s*,?\s*caput)`, 'y');
const RE_E_ROMANO = /\s*(?:,|e)\s*([ivxlc]+)(?![a-z0-9])/y;
// próximo artigo da lista: "186 e 927", "186, 187 e 927", "5º a 7º", "c/c o art. 927"
const RE_SEP = new RegExp(String.raw`\s*(?:,|e|a|ate|c/c|combinado\s+com)\s*(?:(?:o|os|com\s+o)\s+)?(?:(?:arts?\.?|artigos?)\s*)?(?=\d)(?!${NUM}\s*/)`, 'y');
const RE_DESIGNA = new RegExp(String.raw`\s*,?\s*(?:(?:todos|ambos)\s+)?(?:(?:d[oa]s?|n[oa]s?|pel[oa]s?)\s+)?\(?\s*${LEI_OU_SIGLA}`, 'y');
const RE_ANTES = new RegExp(String.raw`(?:^|[^a-z0-9])${LEI_OU_SIGLA}\s*,\s*$`);

function lerArtigos(f, ini) {
  const artigos = [];
  let pos = ini;
  for (;;) {
    RE_NUM.lastIndex = pos;
    const n = RE_NUM.exec(f);
    if (!n) break;
    // "Lei 8.078/90": não é artigo
    if (/^\s*\/\s*\d/.test(f.slice(RE_NUM.lastIndex, RE_NUM.lastIndex + 4))) break;
    pos = RE_NUM.lastIndex;
    const a = { numero: n[1].replace(/\./g, '') + (n[2] ? `-${n[2].toUpperCase()}` : ''), incisos: [], paragrafo: null, unico: false };
    for (;;) {
      RE_QUAL.lastIndex = pos;
      const q = RE_QUAL.exec(f);
      if (!q) break;
      pos = RE_QUAL.lastIndex;
      const rom = q[1] || q[2];
      if (rom) {
        a.incisos.push(rom.toUpperCase());
        for (;;) { RE_E_ROMANO.lastIndex = pos; const r = RE_E_ROMANO.exec(f); if (!r) break; a.incisos.push(r[1].toUpperCase()); pos = RE_E_ROMANO.lastIndex; }
      } else if (q[4]) a.paragrafo = q[4];
      else if (/unico/.test(q[0])) a.unico = true;
    }
    artigos.push(a);
    RE_SEP.lastIndex = pos;
    const s = RE_SEP.exec(f);
    if (!s) break;
    pos = RE_SEP.lastIndex;
  }
  return { artigos, fim: pos };
}

// ---------- súmulas, temas, controle concentrado e julgados ----------
const TRIB = String.raw`(stf|stj|tst|tnu|trf\s*-?\s*4|stm)`;
const RE_SUMULA = new RegExp(String.raw`(?<![a-z0-9])sumulas?\s+(vinculantes?\s+)?${NO}(\d+(?:\s*(?:,|e)\s*\d+)*)(?:\s*(?:,\s*)?(?:d[oa]\s+(?:colend[oa]\s+|egregi[oa]\s+)?|/|-)?\s*${TRIB}(?![a-z]))?(\s+vinculante)?`, 'g');
const RE_TEMA = new RegExp(String.raw`(?<![a-z0-9])temas?\s+(?:(repetitivos?|de\s+repercussao\s+geral|rg)\s+)?${NO}(\d+)(?:\s*(?:,\s*)?(?:d[oa]\s+|/|-)?\s*(stf|stj)(?![a-z]))?`, 'g');
const RE_CONTROLE = new RegExp(String.raw`(?<![a-z0-9])(adi|adc|ado|adpf)s?\s*${NO}(${NUM}(?:\s*(?:,|e)\s*(?:${NUM}))*)(?![\d])`, 'g');
// recursos e ações dos tribunais pelo número: o acervo não tem acórdãos, então vão como "conferir na fonte"
const RE_JULGADO = /(?<![a-z0-9])((?:agint|agrg|edcl|emb\.?\s*decl\.?)(?:\s+n[oa]s?)?\s+(?:no\s+|na\s+)?(?:resp|aresp|re|are|ai|hc|rhc|ms|rms|rcl)|eresp|aresp|resp|rhc|rms|rcl|hc|ms|are|re|ai|apelacao(?:\s+civel|\s+criminal)?|ap\.?\s*civ(?:el)?\.?|agravo\s+de\s+instrumento|recurso\s+especial|recurso\s+extraordinario|mandado\s+de\s+seguranca|habeas\s+corpus)\s*(?:n[º°o]?\.?\s*)?(\d{7}-\d{2}\.\d{4}\.\d\.\d{2}\.\d{4}|\d{1,3}(?:\.\d{3})+|\d{3,})(?:\s*\/\s*[a-z]{2}(?![a-z]))?/g;
const SIGLA_CURTA = /^(re|are|ai|hc|ms|rcl|rhc|rms)$/;

function tribunal(t) { return t ? t.replace(/[\s-]/g, '').toUpperCase() : null; }

// trecho final "( ... )" de uma citação longa: a referência que diz de onde o trecho saiu
const RE_REF_FINAL = /\(([^()]*(?:\([^()]*\)[^()]*)*)\)\s*\.?\s*$/;

/**
 * Acha as citações. Devolve [{ tipo, bloco, inicio, fim, trecho, ... }] (inicio/fim no texto do bloco).
 * tipo: artigo { artigos, lei } | norma { lei } | sumula { numero, tribunal, vinculante } | tema { numero, tribunal }
 *       | controle { classe, numero } | julgado { classe }.  lei: { caminho } | { especie, numero, ano, esfera } | { mesma } | null
 */
export function extrairCitacoes(blocos, { max = 400 } = {}) {
  const achadas = [];
  for (let b = 0; b < blocos.length && achadas.length < max; b++) {
    const original = String(blocos[b]?.texto ?? '');
    if (!original.trim()) continue;
    let base = 0;
    let texto = original;
    if (blocos[b].citacao) {
      const ref = RE_REF_FINAL.exec(original);
      if (!ref) continue; // citação longa sem referência no fim: o trecho é da fonte, não há o que achar
      base = ref.index + 1;
      texto = ref[1];
    }
    const f = dobrar(texto);
    const tomados = []; // trechos já usados (um artigo da lei X não vira também "lei X" solta)
    const livre = (i, j) => !tomados.some(([a, z]) => i < z && j > a);
    const add = (c) => { tomados.push([c.inicio - base, c.fim - base]); achadas.push({ bloco: b, citacao: !!blocos[b].citacao, ...c, trecho: original.slice(c.inicio, c.fim).replace(/\s+/g, ' ').trim() }); };

    for (const m of f.matchAll(RE_ART)) {
      const ini = m.index;
      if (!livre(ini, ini + 1)) continue;
      const { artigos, fim } = lerArtigos(f, m.index + m[0].length);
      if (!artigos.length) continue;
      RE_DESIGNA.lastIndex = fim;
      const d = RE_DESIGNA.exec(f);
      let lei = null;
      let fimTotal = fim;
      if (d) { lei = leiDoMatch(d, 1); fimTotal = RE_DESIGNA.lastIndex; } else {
        const antes = RE_ANTES.exec(f.slice(Math.max(0, ini - 70), ini));
        if (antes) lei = leiDoMatch(antes, 1);
      }
      add({ tipo: 'artigo', artigos, lei, inicio: base + ini, fim: base + fimTotal });
    }
    for (const m of f.matchAll(new RegExp(LEI_RE, 'g'))) {
      if (!livre(m.index, m.index + m[0].length) || /^(ec|mp|dl|lc)$/.test(m[1]) && !m[4] && !m[5]) continue; // "EC 45" sem ano é ambíguo demais
      add({ tipo: 'norma', lei: leiDoMatch(m, 1), inicio: base + m.index, fim: base + m.index + m[0].length });
    }
    for (const m of f.matchAll(RE_SUMULA)) {
      if (!livre(m.index, m.index + m[0].length)) continue;
      const vinculante = !!(m[1] || m[4]);
      for (const n of m[2].split(/\s*(?:,|e)\s*/)) add({ tipo: 'sumula', numero: n, tribunal: vinculante ? 'STF' : tribunal(m[3]), vinculante, inicio: base + m.index, fim: base + m.index + m[0].length });
    }
    for (const m of f.matchAll(RE_TEMA)) {
      if (!livre(m.index, m.index + m[0].length)) continue;
      const trib = tribunal(m[3]) || (m[1] ? (/repetitiv/.test(m[1]) ? 'STJ' : 'STF') : null);
      add({ tipo: 'tema', numero: m[2], tribunal: trib, inicio: base + m.index, fim: base + m.index + m[0].length });
    }
    for (const m of f.matchAll(RE_CONTROLE)) {
      if (!livre(m.index, m.index + m[0].length)) continue;
      for (const n of m[2].split(/\s*(?:,|e)\s*/)) add({ tipo: 'controle', classe: m[1].toUpperCase(), numero: n.replace(/\./g, ''), inicio: base + m.index, fim: base + m.index + m[0].length });
    }
    for (const m of f.matchAll(RE_JULGADO)) {
      if (!livre(m.index, m.index + m[0].length)) continue;
      const classe = m[1].replace(/\s+/g, ' ');
      // siglas curtas que também são palavras ("re", "ai", "ms"): só em maiúsculas no original
      if (SIGLA_CURTA.test(classe) && texto.slice(m.index, m.index + classe.length) !== classe.toUpperCase()) continue;
      add({ tipo: 'julgado', classe: texto.slice(m.index, m.index + m[1].length), inicio: base + m.index, fim: base + m.index + m[0].length });
    }
  }
  achadas.sort((x, y) => x.bloco - y.bloco || x.inicio - y.inicio);
  // "do mesmo código": a última norma citada antes
  let ultima = null;
  for (const c of achadas) {
    if (c.lei?.mesma) c.lei = ultima ? { ...ultima, herdada: true } : null;
    else if (c.lei) ultima = c.lei;
  }
  return achadas.slice(0, max);
}

// ---------- o trecho citado bate com a fonte? ----------
const paraComparar = (t) => dobrar(String(t ?? '').replace(/\*\*/g, '').replace(/\*([^*\n]+)\*/g, '$1')).replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * true: cada pedaço do trecho (separado por "[...]" ou "(...)") está no texto da fonte; false: algum pedaço não está;
 * null: trecho curto demais para dizer.
 */
export function trechoConfere(citado, fonte) {
  const alvo = ` ${paraComparar(fonte)} `;
  const pedacos = String(citado ?? '').split(/\[\s*(?:\.\.\.|…)\s*\]|\(\s*(?:\.\.\.|…)\s*\)|…|\.\.\./).map(paraComparar).filter((p) => p.length >= 20);
  if (!pedacos.length) return null;
  return pedacos.every((p) => alvo.includes(` ${p} `));
}

// texto de um bloco de citação longa sem a referência final e sem as aspas
export function corpoDaCitacao(texto) {
  const t = String(texto ?? '');
  const ref = RE_REF_FINAL.exec(t);
  return (ref ? t.slice(0, ref.index) : t).trim().replace(/^["“'”]+|["”'“]+$/g, '').trim();
}

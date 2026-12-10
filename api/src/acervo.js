// Acervo de jurisprudência do escritório: as sentenças, acórdãos e decisões dos processos do escritório (e as que o
// advogado enviar de outra fonte) ficam guardadas com o texto limpo, para buscar e perguntar a qualquer momento.
//
// Entra no acervo:
//   • pelo MNI: um documento de decisão de um processo do escritório (botão "Guardar no acervo" na leitura dos autos)
//     ou em lote ("Importar dos meus processos": decisões ainda não guardadas dos processos que já têm a lista de
//     documentos, nos tribunais em que o advogado tem credencial);
//   • por arquivo (PDF/HTML/texto) ou texto colado, com os dados da decisão.
// Regras: só atos do juízo (sentença, acórdão, decisão, despacho; nada de petição), nunca de processo ou documento em
// sigilo, CPF/CNPJ mascarados no texto antes de gravar. A decisão ligada a processo só aparece para quem vê o processo
// (RLS, migração 040).
//
// Na gravação, sem IA: tipo do ato, resultado lido do dispositivo ("julgo procedente", "nego provimento"...) e ementa
// (a do próprio acórdão, quando há; senão, o dispositivo). A ementa por IA é pedida à parte, decisão por decisão.
// Na pergunta: busca no texto (Postgres, por prefixo, sem acento) + reordenação dos trechos + IA citando [n] com a
// decisão, o processo e a página; resposta sem citação ou com número fora dos trechos é descartada.
import crypto from 'node:crypto';
import { linha, linhas, query, transacao } from './db.js';
import { falha, texto as validarTexto, inteiro } from './http.js';
import { exigirJuridico, exigirAdvogado } from './auth.js';
import { consultarProcessoMni, ErroMni } from './mni.js';
import { fusoDoTribunal, comVagaMni, comPrazo } from './mni-gravar.js';
import { iaConfiavel } from './analise.js';
import {
  converterDocumento, partirEmTrechos, escolherTrechos, responderComIa, credencialPje, ErroLeitura, semAcento, termos, mascararDocumentos,
} from './autos.js';

export { mascararDocumentos };

const LIMITE_ARQUIVO = 6 * 1024 * 1024;
const MAX_TEXTO = 3_000_000;
// importação em lote roda dentro do comConta da requisição (conexão do banco presa enquanto baixa do PJe): poucos
// documentos por volta e prazo por volta; o painel chama de novo até restantes = 0
const MAX_IMPORTAR = 5;
const PRAZO_IMPORTAR_MS = Number(process.env.ACERVO_PRAZO_MS) || 60000;
const MAX_IGNORAR = 2000;   // chaves "processo:documento" que o painel devolve a cada volta (cabe no limite de 256 KB do corpo)
const SEPARADOR = '\f';     // páginas no texto guardado

// ---------- classificação ----------
// "acordao" e não "acord": "Termo de acordo"/"Petição de acordo" (das partes) não é acórdão
export function tipoDoAto(...nomes) {
  const s = semAcento(nomes.filter(Boolean).join(' '));
  if (/acordao|ementa|\bvoto\b/.test(s)) return 'acordao';
  if (/senten/.test(s)) return 'sentenca';
  if (/decis|tutela|liminar/.test(s)) return 'decisao';
  if (/despacho/.test(s)) return 'despacho';
  return 'outro';
}
export const ehDecisao = (t) => t === 'sentenca' || t === 'acordao' || t === 'decisao';

// O mesmo critério de ehDecisao(tipoDoAto(descricao, tipo)) em SQL, para a importação em lote: se o SQL pegar um
// documento que tipoDoAto recusa, ele vira erro (422) em toda volta. Sem acento nas maiúsculas também (lower() de
// banco em locale C não baixa "Ó"); \y é a borda de palavra do Postgres (\b do JS).
const SEM_ACENTO_SQL = (col) => `lower(translate(${col}, 'ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇáàâãäéèêëíìîïóòôõöúùûüç', 'AAAAAEEEEIIIIOOOOOUUUUCaaaaaeeeeiiiiooooouuuuc'))`;
export const FILTRO_DECISAO_SQL = (descricao, tipo) =>
  `${SEM_ACENTO_SQL(`coalesce(${descricao}, '') || ' ' || coalesce(${tipo}, '')`)} ~ '(acordao|ementa|\\yvoto\\y|senten|decis|tutela|liminar)'`;

/** resultado lido no fim do texto (dispositivo); o mais específico primeiro */
export function resultadoDoDispositivo(texto) {
  const s = semAcento(texto);
  const fim = s.slice(Math.floor(s.length * 0.45));
  const regras = [
    ['parcialmente_procedente', /julg\w*\s+(parcialmente\s+procedente|procedente[s]?\s+em\s+parte)|parcial\s+procedencia/],
    ['improcedente', /julg\w*\s+(totalmente\s+)?improcedente/],
    ['procedente', /julg\w*\s+(totalmente\s+)?procedente/],
    ['parcialmente_provido', /(dou|dar|deu|dao|dar-lhe)\s+parcial\s+provimento|parcialmente\s+provid/],
    ['nao_provido', /(nego|negar|negou|negam|negaram)\s+(lhe\s+)?provimento|desprovid|nao\s+provid|improvid/],
    ['provido', /(dou|dar|deu|dao|dar-lhe)\s+provimento|recurso\s+provido|\bprovid[oa]s?\b/],
    ['homologado', /homologo|homologad/],
    ['extinto', /extingo\s+o\s+(processo|feito)|julgo\s+extint|extinto\s+o\s+(processo|feito)/],
  ];
  for (const [r, re] of regras) if (re.test(fim)) return r;
  return null;
}

/** ementa do próprio documento (acórdão) ou, sem ela, o dispositivo; null se não achar nenhum */
export function ementaDoTexto(texto) {
  const t = String(texto).replace(/\f/g, '\n');
  const e = t.match(/\bE\s?M\s?E\s?N\s?T\s?A\b\s*[:.\-–]?\s*([\s\S]{40,2500}?)(?=\n\s*(A\s?C\s?[OÓ]\s?R\s?D\s?[AÃ]\s?O|R\s?E\s?L\s?A\s?T\s?[OÓ]\s?R\s?I\s?O|V\s?O\s?T\s?O|Vistos)\b|$)/);
  if (e) return { ementa: e[1].replace(/\s+/g, ' ').trim().slice(0, 1500), fonte: 'documento' };
  const marcas = [...t.matchAll(/(ante o exposto|diante do exposto|pelo exposto|isso posto|posto isso|em face do exposto|\bdispositivo\b)/gi)];
  if (marcas.length) {
    const ini = marcas.at(-1).index;
    return { ementa: t.slice(ini, ini + 900).replace(/\s+/g, ' ').trim(), fonte: 'dispositivo' };
  }
  return null;
}

// CPF e CNPJ não ficam no acervo (o resto do texto é o da decisão): mascararDocumentos, em src/autos.js (a leitura
// dos autos usa a mesma nos trechos que vão para a IA)

// ---------- busca ----------
/** consulta do Postgres por prefixo, sem acento: "danos morais" → "dano:* | mora:*" (acha danos, dano, morais, moral) */
export function consultaPorPrefixo(texto) {
  const p = [...new Set(termos(texto).map((t) => (t.length >= 5 ? t.slice(0, Math.min(6, t.length - 1)) : t)))].slice(0, 12);
  return p.length ? p.map((x) => `${x}:*`).join(' | ') : null;
}

function destaque(texto, pergunta, tam = 260) {
  const q = termos(pergunta).map((t) => t.slice(0, Math.min(6, Math.max(4, t.length - 1))));
  const s = semAcento(texto);
  let pos = -1;
  for (const x of q) { const i = s.indexOf(x); if (i !== -1 && (pos === -1 || i < pos)) pos = i; }
  const ini = Math.max(0, (pos === -1 ? 0 : pos) - 80);
  return `${ini > 0 ? '…' : ''}${texto.slice(ini, ini + tam).replace(/\s+/g, ' ').trim()}${ini + tam < texto.length ? '…' : ''}`;
}

// ---------- gravação ----------
const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');

// colunas do resumo (sem o texto inteiro, que chega a 3 MB por decisão: só a leitura da decisão e a ementa por IA o pedem)
const COLUNAS = ['id', 'titulo', 'tipo', 'data', 'tribunal', 'numero_cnj', 'processo_id', 'orgao', 'resultado', 'ementa', 'ementa_fonte',
  'temas', 'paginas', 'fonte', 'notas', 'adicionado_por', 'criado_em'];
const COLUNAS_RESUMO = COLUNAS.join(', ');
const COLUNAS_D = COLUNAS.map((c) => `d.${c}`).join(', ');

/** grava a decisão e os trechos; devolve { decisao, nova } (o mesmo texto já guardado volta como nova=false) */
export async function salvarDecisao(u, meta, paginasBrutas) {
  const paginas = paginasBrutas.map(mascararDocumentos);
  const texto = paginas.join(SEPARADOR);
  if (texto.replace(/\s/g, '').length < 40) falha(422, 'Documento sem texto (escaneado?): o Rito não faz OCR.');
  if (texto.length > MAX_TEXTO) falha(413, 'Documento grande demais para o acervo.');
  const tipo = meta.tipo && ['sentenca', 'acordao', 'decisao', 'despacho', 'outro'].includes(meta.tipo) ? meta.tipo : tipoDoAto(meta.titulo);
  const em = ementaDoTexto(texto);
  const hash = sha(texto);
  return transacao(async () => {
    const ja = await linha('SELECT id FROM acervo_decisoes WHERE sha256 = $1', [hash]);
    if (ja) {
      // o mesmo texto já guardado à mão neste processo (sem o id do documento): liga ao documento, para a importação em
      // lote não baixá-lo de novo a cada volta
      if (meta.processo_id && meta.id_documento) {
        await query('UPDATE acervo_decisoes SET id_documento = $2 WHERE id = $1 AND processo_id = $3 AND id_documento IS NULL', [ja.id, meta.id_documento, meta.processo_id]);
      }
      return { decisao: await linha(`SELECT ${COLUNAS_RESUMO} FROM acervo_decisoes WHERE id = $1`, [ja.id]), nova: false };
    }
    const d = await linha(`INSERT INTO acervo_decisoes (processo_id, numero_cnj, tribunal, orgao, classe, tipo, data, titulo, id_documento,
        resultado, ementa, ementa_fonte, temas, paginas, texto, fonte, sha256, adicionado_por)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18) RETURNING ${COLUNAS_RESUMO}`, [
      meta.processo_id ?? null, meta.numero_cnj ?? null, meta.tribunal ?? null, meta.orgao ?? null, meta.classe ?? null, tipo,
      meta.data ? String(meta.data).slice(0, 10) : null, String(meta.titulo).slice(0, 300), meta.id_documento ?? null,
      resultadoDoDispositivo(texto), em?.ementa ?? null, em?.fonte ?? null, meta.temas ?? [], paginas.length, texto, meta.fonte, hash, u.id,
    ]);
    const trechos = partirEmTrechos({ id_documento: d.id, descricao: d.titulo, tipo, data_hora: d.data }, paginas);
    for (let i = 0; i < trechos.length; i += 100) {
      const lote = trechos.slice(i, i + 100);
      const vals = [], params = [];
      lote.forEach((t, j) => {
        const b = params.length;
        vals.push(`($${b + 1}, $${b + 2}, $${b + 3}, $${b + 4}, to_tsvector('simple', $${b + 5}))`);
        params.push(d.id, t.pagina, i + j, t.texto, semAcento(t.texto));
      });
      await query(`INSERT INTO acervo_trechos (decisao_id, pagina, ordem, texto, busca) VALUES ${vals.join(', ')}`, params);
    }
    return { decisao: d, nova: true };
  });
}

// O número é de algum processo do escritório (mesmo um que a RLS esconde deste usuário)? Consulta por um instante como a
// rotina do servidor (sem usuário, vê todos), na MESMA conexão da requisição: outra conexão do pool poderia não existir
// (o PGlite dos testes tem uma só) e comConta aninhado reaproveita o contexto do usuário. Devolve só sim/não.
async function processoDoEscritorio(numeroLimpo) {
  const antes = await linha(`SELECT current_setting('app.usuario_id', true) AS u, current_setting('app.ve_todos', true) AS v,
    current_setting('app.so_lista', true) AS s`);
  await query(`SELECT set_config('app.usuario_id', '', false), set_config('app.ve_todos', 'on', false), set_config('app.so_lista', 'off', false)`);
  try {
    return !!(await linha('SELECT 1 AS ok FROM processos WHERE numero_limpo = $1 LIMIT 1', [numeroLimpo]));
  } finally {
    await query(`SELECT set_config('app.usuario_id', $1, false), set_config('app.ve_todos', $2, false), set_config('app.so_lista', $3, false)`,
      [antes?.u ?? '', antes?.v ?? 'off', antes?.s ?? 'off']);
  }
}

const temasDoProcesso = (p) => (Array.isArray(p?.assuntos) ? p.assuntos.map((a) => a?.nome).filter(Boolean).slice(0, 8) : []);

/** baixa pelo MNI um documento de decisão do processo, converte e grava */
export async function guardarDoProcesso(u, processoId, idDocumento, { baixar = consultarProcessoMni, prazo = Date.now() + PRAZO_IMPORTAR_MS } = {}) {
  const p = await linha(`SELECT id, numero_cnj, numero_limpo, tribunal, classe, orgao_julgador, assuntos, nivel_sigilo FROM processos WHERE id = $1`, [processoId]);
  if (!p) falha(404, 'Processo não encontrado.');
  if (Number(p.nivel_sigilo) > 0) falha(403, 'Processo em segredo de justiça: não entra no acervo.');
  const d = await linha(`SELECT id_documento, tipo, descricao, data_hora, mimetype, nivel_sigilo FROM processo_documentos
    WHERE processo_id = $1 AND id_documento = $2`, [p.id, idDocumento]);
  if (!d) falha(404, 'Documento não está na lista deste processo (consulte o processo pelo MNI antes).');
  if (Number(d.nivel_sigilo) > 0) falha(403, 'Documento em sigilo: não entra no acervo.');
  const tipo = tipoDoAto(d.descricao, d.tipo);
  if (tipo === 'outro') falha(422, 'Só sentenças, acórdãos, decisões e despachos entram no acervo (não petições nem documentos das partes).');
  const ja = await linha(`SELECT ${COLUNAS_RESUMO} FROM acervo_decisoes WHERE processo_id = $1 AND id_documento = $2`, [p.id, d.id_documento]);
  if (ja) return { decisao: ja, nova: false };
  const cred = await credencialPje(u, p.tribunal);
  if (!cred) falha(409, `Cadastre a sua credencial do PJe do ${String(p.tribunal).toUpperCase()} (Configurações > Tribunais) para guardar decisões dele.`);
  const fuso = await fusoDoTribunal(p.tribunal);
  let res;
  try {
    // só a descida (rede) corre contra o prazo; o registro e a gravação vêm depois, no contexto da requisição
    res = await comPrazo(baixar({ ...cred, numero: p.numero_limpo, movimentos: false, idsDocumentos: [d.id_documento], fuso }), prazo - Date.now());
  } catch (e) {
    await query('INSERT INTO mni_acessos (usuario_id, processo_id, acao, id_documento, ok, erro) VALUES ($1, $2, $3, $4, false, $5)', [u.id, p.id, 'documento', d.id_documento, e.message]);
    if (e instanceof ErroMni) falha(e.temporario ? 503 : 502, e.message);
    throw e;
  }
  const doc = res.documentos.find((x) => x.id_documento === d.id_documento && x.conteudo);
  await query('INSERT INTO mni_acessos (usuario_id, processo_id, acao, id_documento, ok, erro) VALUES ($1, $2, $3, $4, $5, $6)',
    [u.id, p.id, 'documento', d.id_documento, !!doc, doc ? null : 'sem conteúdo']);
  if (!doc) falha(404, 'O tribunal não devolveu o conteúdo deste documento.');
  let paginas;
  try { paginas = await converterDocumento(doc.conteudo, doc.mimetype || d.mimetype, { tempoMs: Math.max(1000, Math.min(30000, prazo - Date.now())) }); } catch (e) { falha(422, e instanceof ErroLeitura ? e.message : 'Não foi possível ler o arquivo.'); }
  if (!paginas) falha(422, 'Formato sem texto (imagem, áudio ou vídeo).');
  return salvarDecisao(u, {
    processo_id: p.id, numero_cnj: p.numero_cnj, tribunal: p.tribunal, orgao: p.orgao_julgador, classe: p.classe, tipo,
    data: d.data_hora, titulo: d.descricao || 'Decisão', id_documento: d.id_documento, temas: temasDoProcesso(p), fonte: 'mni',
  }, paginas);
}

// ---------- IA ----------
export const SISTEMA_ACERVO = [
  'Você ajuda um advogado brasileiro a pesquisar a jurisprudência do PRÓPRIO escritório (decisões dos processos em que',
  'atuou). Receberá trechos de decisões, numerados como [n], com a decisão, o processo, o tribunal, a data e a página.',
  'Regras obrigatórias:',
  '- Responda em português do Brasil, direto, sem markdown, em até 15 linhas.',
  '- Depois de cada afirmação, cite o trecho entre colchetes, como [2] ou [1][4].',
  '- Se houver decisões em sentidos diferentes, separe: quais acolheram e quais rejeitaram a tese, citando cada uma.',
  '- Use só o que está nos trechos. Não invente decisões, datas, valores, números de processo, artigos ou súmulas.',
  '- Se a resposta não estiver nos trechos, escreva exatamente: Não encontrei isso nos trechos lidos.',
  '- Não dê opinião sobre chances e não calcule prazo.',
].join('\n');

const rotuloAcervo = (t) => [t.descricao, t.numero_cnj || 'sem processo', t.tribunal ? t.tribunal.toUpperCase() : null,
  t.data ? String(t.data).slice(0, 10) : null, `pág. ${t.pagina}`].filter(Boolean).join(' · ');

export const SISTEMA_EMENTA = [
  'Escreva a ementa de uma decisão judicial brasileira, em português, sem markdown, em até 6 linhas, no estilo de ementa',
  '(assunto em caixa alta separado por pontos, depois a tese e o resultado). Use SOMENTE o texto recebido; não invente',
  'artigos, valores, datas nem nomes. Se o texto não permitir, responda exatamente: sem dados suficientes.',
].join('\n');

// ---------- rotas ----------
function filtros(params, inicio = 1) {
  const onde = [], valores = [];
  const add = (sql, v) => { valores.push(v); onde.push(sql.replace('?', `$${inicio + valores.length - 1}`)); };
  const tipo = params?.get('tipo');
  if (['sentenca', 'acordao', 'decisao', 'despacho', 'outro'].includes(tipo)) add('d.tipo = ?', tipo);
  const resultado = params?.get('resultado');
  if (resultado && /^[a-z_]{3,30}$/.test(resultado)) add('d.resultado = ?', resultado);
  const tribunal = params?.get('tribunal');
  if (tribunal && /^[a-z0-9-]{2,12}$/.test(tribunal)) add('d.tribunal = ?', tribunal);
  const tema = params?.get('tema');
  if (tema && tema.length <= 120) add('? = ANY(d.temas)', tema);
  const proc = Number(params?.get('processo_id'));
  if (Number.isInteger(proc) && proc > 0) add('d.processo_id = ?', proc);
  return { onde, valores };
}

const resumo = (d) => ({
  id: d.id, titulo: d.titulo, tipo: d.tipo, data: d.data, tribunal: d.tribunal, numero_cnj: d.numero_cnj, processo_id: d.processo_id,
  orgao: d.orgao, resultado: d.resultado, ementa: d.ementa, ementa_fonte: d.ementa_fonte, temas: d.temas, paginas: d.paginas, fonte: d.fonte,
  notas: d.notas, adicionado_por: d.adicionado_por, criado_em: d.criado_em,
});

export async function rotasAcervo(req, caminho, corpo, u, params, { fetchFn, baixar } = {}) {
  if (!caminho.startsWith('/api/acervo')) return null;
  const m = req.method;
  let r;

  // lista e busca
  if (caminho === '/api/acervo' && m === 'GET') {
    exigirJuridico(u);
    const q = String(params?.get('q') || '').trim().slice(0, 300);
    const tsq = q ? consultaPorPrefixo(q) : null;
    const limite = Math.min(Math.max(Number(params?.get('limite')) || 30, 1), 100);
    const { onde, valores } = filtros(params, tsq ? 3 : 2);
    let lista;
    if (tsq) {
      lista = await linhas(`WITH q AS (SELECT to_tsquery('simple', $1) AS q),
        m AS (SELECT t.decisao_id, max(ts_rank_cd(t.busca, q.q)) AS nota,
                (array_agg(t.texto ORDER BY ts_rank_cd(t.busca, q.q) DESC))[1] AS melhor
              FROM acervo_trechos t, q WHERE t.busca @@ q.q GROUP BY t.decisao_id)
        SELECT ${COLUNAS_D}, m.nota, m.melhor FROM m JOIN acervo_decisoes d ON d.id = m.decisao_id
        ${onde.length ? `WHERE ${onde.join(' AND ')}` : ''} ORDER BY m.nota DESC, d.data DESC NULLS LAST LIMIT $2`, [tsq, limite, ...valores]);
    } else {
      lista = await linhas(`SELECT ${COLUNAS_D} FROM acervo_decisoes d ${onde.length ? `WHERE ${onde.join(' AND ')}` : ''}
        ORDER BY d.data DESC NULLS LAST, d.id DESC LIMIT $1`, [limite, ...valores]);
    }
    const [totais] = await linhas(`SELECT count(*)::int AS total, count(*) FILTER (WHERE processo_id IS NOT NULL)::int AS dos_processos FROM acervo_decisoes`);
    const facetas = await linhas(`SELECT tipo, resultado, tribunal, count(*)::int AS n FROM acervo_decisoes GROUP BY 1, 2, 3`);
    return [200, {
      decisoes: lista.map((d) => ({ ...resumo(d), destaque: d.melhor ? destaque(d.melhor, q) : null })),
      total: totais.total, dos_processos: totais.dos_processos, facetas,
    }];
  }

  // perguntar ao acervo
  if (caminho === '/api/acervo/perguntar' && m === 'POST') {
    exigirJuridico(u);
    const pergunta = String(corpo?.pergunta || '').trim();
    if (pergunta.length < 5) falha(400, 'Escreva a pergunta (ex.: "o juízo já reconheceu dano moral por negativação indevida?").');
    if (pergunta.length > 600) falha(400, 'Pergunta longa demais (até 600 caracteres).');
    const tsq = consultaPorPrefixo(pergunta);
    if (!tsq) falha(400, 'Use palavras do assunto na pergunta.');
    const f = new URLSearchParams();
    for (const k of ['tipo', 'resultado', 'tribunal', 'tema']) if (corpo?.[k]) f.set(k, String(corpo[k]));
    const { onde, valores } = filtros(f, 2);
    const candidatos = await linhas(`SELECT t.pagina, t.texto, d.id AS decisao_id, d.titulo, d.tipo, d.data, d.tribunal, d.numero_cnj, d.processo_id, d.resultado
      FROM acervo_trechos t JOIN acervo_decisoes d ON d.id = t.decisao_id
      WHERE t.busca @@ to_tsquery('simple', $1) ${onde.length ? `AND ${onde.join(' AND ')}` : ''}
      ORDER BY ts_rank_cd(t.busca, to_tsquery('simple', $1)) DESC LIMIT 300`, [tsq, ...valores]);
    const trechos = candidatos.map((c) => ({ ...c, descricao: c.titulo, documento: c.decisao_id }));
    const melhores = escolherTrechos(trechos, pergunta);
    const ia = await responderComIa(pergunta, melhores, { fetchFn, sistema: SISTEMA_ACERVO, rotulo: rotuloAcervo, titulo: 'Trechos do acervo' });
    return [200, {
      resposta: ia.texto, citacoes: ia.citacoes || [], provedor: ia.provedor || null,
      aviso: ia.aviso || (melhores.length ? null : 'Nada no acervo fala disso: tente outras palavras ou importe mais decisões.'),
      trechos: melhores.map((t, i) => ({ n: i + 1, decisao_id: t.decisao_id, titulo: t.titulo, tipo: t.tipo, data: t.data, tribunal: t.tribunal,
        numero_cnj: t.numero_cnj, processo_id: t.processo_id, resultado: t.resultado, pagina: t.pagina, texto: t.texto })),
    }];
  }

  // importar em lote dos processos (chamado várias vezes pelo painel até restantes = 0)
  if (caminho === '/api/acervo/importar' && m === 'POST') {
    exigirAdvogado(u);
    if (u.via_token) falha(403, 'Importe com login, não com token de API.');
    const limite = Math.min(Math.max(Number(corpo?.limite) || 5, 1), MAX_IMPORTAR);
    const tribunais = (await linhas('SELECT tribunal FROM credenciais_mni WHERE usuario_id = $1', [u.id])).map((x) => x.tribunal);
    if (!tribunais.length) falha(409, 'Cadastre a sua credencial do PJe (Configurações > Tribunais) para importar as decisões dos processos.');
    const ignorar = Array.isArray(corpo?.ignorar) ? corpo.ignorar.map(String).filter((x) => /^\d+:[A-Za-z0-9._-]{1,80}$/.test(x)).slice(-MAX_IGNORAR) : [];
    const pendentes = `FROM processo_documentos pd JOIN processos p ON p.id = pd.processo_id
      WHERE COALESCE(p.nivel_sigilo, 0) = 0 AND COALESCE(pd.nivel_sigilo, 0) = 0 AND p.tribunal = ANY($1)
        AND ${FILTRO_DECISAO_SQL('pd.descricao', 'pd.tipo')}
        AND NOT EXISTS (SELECT 1 FROM acervo_decisoes a WHERE a.processo_id = pd.processo_id AND a.id_documento = pd.id_documento)
        AND NOT ((pd.processo_id::text || ':' || pd.id_documento) = ANY($2))`;
    const lote = await linhas(`SELECT pd.processo_id, pd.id_documento, pd.descricao ${pendentes} ORDER BY pd.data_hora DESC NULLS LAST LIMIT $3`, [tribunais, ignorar, limite]);
    const feitos = { importadas: 0, ja_tinha: 0, erros: [] };
    // documento cujo texto já estava no acervo por OUTRO processo (sha256 igual): nada fica gravado para este
    // (processo, documento), e a consulta dos pendentes o traria de novo a cada volta (baixando do PJe outra vez)
    const repetidos = [];
    const prazo = Date.now() + PRAZO_IMPORTAR_MS;
    if (lote.length) {
      await comVagaMni(async () => {
        for (const x of lote) {
          if (Date.now() >= prazo) break; // o resto fica pendente (restantes > 0): a próxima volta do painel continua
          const chave = `${x.processo_id}:${x.id_documento}`;
          try {
            const { nova } = await guardarDoProcesso(u, x.processo_id, x.id_documento, { baixar, prazo });
            if (nova) feitos.importadas++; else { feitos.ja_tinha++; repetidos.push(chave); }
          } catch (e) {
            feitos.erros.push({ chave, documento: x.descricao, erro: e.message });
          }
        }
      }, () => falha(503, 'Muitas leituras de documentos do PJe ao mesmo tempo no servidor: tente de novo em instantes.'));
    }
    const novosIgnorar = [...ignorar, ...repetidos, ...feitos.erros.map((e) => e.chave)].slice(-MAX_IGNORAR);
    const [{ restantes }] = await linhas(`SELECT count(*)::int AS restantes ${pendentes}`, [tribunais, novosIgnorar]);
    const [{ sem_lista }] = await linhas(`SELECT count(*)::int AS sem_lista FROM processos p WHERE p.arquivado_em IS NULL AND p.tribunal = ANY($1)
      AND NOT EXISTS (SELECT 1 FROM processo_documentos pd WHERE pd.processo_id = p.id)`, [tribunais]);
    return [200, { ...feitos, restantes, sem_lista, ignorar: novosIgnorar }];
  }

  // adicionar: do processo (MNI), de arquivo ou de texto
  if (caminho === '/api/acervo' && m === 'POST') {
    exigirAdvogado(u);
    if (u.via_token) falha(403, 'Adicione ao acervo com login, não com token de API.');
    let res;
    if (corpo?.processo_id && corpo?.id_documento) {
      const processoId = inteiro(corpo.processo_id, { campo: 'processo_id', obrigatorio: true });
      res = await comVagaMni(() => guardarDoProcesso(u, processoId, String(corpo.id_documento).slice(0, 80), { baixar }),
        () => falha(503, 'Muitas leituras de documentos do PJe ao mesmo tempo no servidor: tente de novo em instantes.'));
    } else {
      const titulo = validarTexto(corpo?.titulo, { campo: 'o título', max: 300, obrigatorio: true });
      const numero = String(corpo?.numero_cnj || '').replace(/\D/g, '');
      const proc = numero.length === 20 ? await linha('SELECT id, numero_cnj, tribunal, orgao_julgador, classe, assuntos, nivel_sigilo FROM processos WHERE numero_limpo = $1', [numero]) : null;
      if (proc && Number(proc.nivel_sigilo) > 0) falha(403, 'Processo em segredo de justiça: não entra no acervo.');
      // a RLS esconde o processo que o usuário não acompanha: sem esta conferência a decisão iria sem processo (visível a
      // todo o jurídico) e sem passar pela regra do sigilo
      if (!proc && numero.length === 20 && await processoDoEscritorio(numero)) {
        falha(403, 'Este número é de um processo do escritório que você não acompanha: peça a quem o acompanha para guardar a decisão.');
      }
      let paginas;
      if (corpo?.arquivo_base64) {
        const buf = Buffer.from(String(corpo.arquivo_base64), 'base64');
        if (!buf.length || buf.length > LIMITE_ARQUIVO) falha(413, 'Arquivo de até 6 MB (PDF, HTML ou texto).');
        try { paginas = await converterDocumento(buf, String(corpo.mimetype || '')); } catch (e) { falha(422, e instanceof ErroLeitura ? e.message : 'Não foi possível ler o arquivo.'); }
        if (!paginas) falha(422, 'Envie PDF, HTML ou texto (imagem não tem texto para o acervo).');
      } else {
        const t = validarTexto(corpo?.texto, { campo: 'o texto da decisão', max: MAX_TEXTO, obrigatorio: true });
        paginas = [t];
      }
      const data = /^\d{4}-\d{2}-\d{2}$/.test(String(corpo?.data || '')) ? corpo.data : null;
      const tribunal = /^[a-z0-9-]{2,12}$/.test(String(corpo?.tribunal || '').toLowerCase()) ? String(corpo.tribunal).toLowerCase() : proc?.tribunal ?? null;
      res = await salvarDecisao(u, {
        processo_id: proc?.id ?? null, numero_cnj: proc?.numero_cnj ?? (numero.length === 20 ? corpo.numero_cnj : null), tribunal,
        orgao: corpo?.orgao ? String(corpo.orgao).slice(0, 200) : proc?.orgao_julgador ?? null, classe: proc?.classe ?? null,
        tipo: corpo?.tipo, data, titulo, temas: Array.isArray(corpo?.temas) ? corpo.temas.map(String).map((x) => x.slice(0, 80)).slice(0, 12) : temasDoProcesso(proc),
        fonte: corpo?.arquivo_base64 ? 'arquivo' : 'texto',
      }, paginas);
    }
    return [res.nova ? 201 : 200, { decisao: resumo(res.decisao), nova: res.nova, aviso: res.nova ? null : 'Esta decisão já estava no acervo.' }];
  }

  // uma decisão (texto inteiro por página), edição, exclusão e ementa por IA
  if ((r = caminho.match(/^\/api\/acervo\/(\d+)$/))) {
    exigirJuridico(u);
    // o texto inteiro só vem para a leitura (GET); editar e excluir não precisam dele
    const d = await linha(`SELECT ${COLUNAS_RESUMO}${m === 'GET' ? ', texto' : ''} FROM acervo_decisoes WHERE id = $1`, [Number(r[1])]);
    if (!d) falha(404, 'Decisão não encontrada no acervo.');
    if (m === 'GET') return [200, { decisao: { ...resumo(d), paginas_texto: d.texto.split(SEPARADOR) } }];
    if (m === 'PATCH') {
      exigirAdvogado(u);
      const mud = {};
      if (corpo?.titulo !== undefined) mud.titulo = validarTexto(corpo.titulo, { campo: 'o título', max: 300, obrigatorio: true });
      if (corpo?.resultado !== undefined) {
        const ok = [null, 'procedente', 'parcialmente_procedente', 'improcedente', 'extinto', 'homologado', 'provido', 'parcialmente_provido', 'nao_provido', 'outro'];
        if (!ok.includes(corpo.resultado)) falha(400, 'resultado inválido.');
        mud.resultado = corpo.resultado;
      }
      if (corpo?.tipo !== undefined) {
        if (!['sentenca', 'acordao', 'decisao', 'despacho', 'outro'].includes(corpo.tipo)) falha(400, 'tipo inválido.');
        mud.tipo = corpo.tipo;
      }
      if (corpo?.ementa !== undefined) { mud.ementa = validarTexto(corpo.ementa, { campo: 'a ementa', max: 3000 }) || null; mud.ementa_fonte = mud.ementa ? 'manual' : null; }
      if (corpo?.notas !== undefined) mud.notas = validarTexto(corpo.notas, { campo: 'as notas', max: 4000 }) || null;
      if (corpo?.temas !== undefined) {
        if (!Array.isArray(corpo.temas)) falha(400, 'temas: lista de textos.');
        mud.temas = [...new Set(corpo.temas.map((x) => String(x).trim().slice(0, 80)).filter(Boolean))].slice(0, 20);
      }
      const chaves = Object.keys(mud);
      if (!chaves.length) return [200, { decisao: resumo(d) }];
      const sets = chaves.map((k, i) => `${k} = $${i + 2}`).join(', ');
      const nova = await linha(`UPDATE acervo_decisoes SET ${sets}, atualizado_em = now() WHERE id = $1 RETURNING ${COLUNAS_RESUMO}`, [d.id, ...chaves.map((k) => mud[k])]);
      return [200, { decisao: resumo(nova) }];
    }
    if (m === 'DELETE') {
      exigirAdvogado(u);
      if (d.adicionado_por !== u.id && u.papel !== 'dono') falha(403, 'Só quem guardou a decisão ou o responsável pelo escritório tira do acervo.');
      await query('DELETE FROM acervo_decisoes WHERE id = $1', [d.id]);
      const { registrarAuditoria } = await import('./auditoria.js');
      await registrarAuditoria({ usuario: u, acao: 'acervo.remover', entidade: 'acervo_decisoes', entidadeId: d.id,
        antes: { titulo: d.titulo, processo_id: d.processo_id, tipo: d.tipo }, req });
      return [200, { ok: true }];
    }
  }
  if ((r = caminho.match(/^\/api\/acervo\/(\d+)\/ementa$/)) && m === 'POST') {
    exigirAdvogado(u);
    const d = await linha(`SELECT ${COLUNAS_RESUMO}, texto FROM acervo_decisoes WHERE id = $1`, [Number(r[1])]);
    if (!d) falha(404, 'Decisão não encontrada no acervo.');
    const { gerarTexto, lerIa, PROVEDORES } = await import('./ia.js');
    const cfg = await lerIa();
    if (!cfg || cfg.provedor === 'nenhum') falha(409, 'A IA do escritório está desligada (Configurações > WhatsApp > IA do assistente).');
    const t = d.texto.replace(/\f/g, '\n');
    const base = t.length > 9000 ? `${t.slice(0, 4500)}\n[...]\n${t.slice(-4500)}` : t;
    const gerado = await gerarTexto({ sistema: SISTEMA_EMENTA, usuario: base }, { fetchFn, cfg });
    if (!gerado) falha(503, `A IA (${PROVEDORES[cfg.provedor]?.nome ?? cfg.provedor}) não respondeu agora.`);
    const limpo = gerado.trim();
    if (/^sem dados suficientes/i.test(limpo)) return [200, { decisao: resumo(d), aviso: 'A IA não achou dados suficientes para a ementa.' }];
    if (!iaConfiavel(base, limpo, { max: 1500 })) return [200, { decisao: resumo(d), aviso: 'A ementa da IA trazia número que não está na decisão e foi descartada.' }];
    const nova = await linha(`UPDATE acervo_decisoes SET ementa = $2, ementa_fonte = 'ia', atualizado_em = now() WHERE id = $1 RETURNING ${COLUNAS_RESUMO}`, [d.id, limpo]);
    return [200, { decisao: resumo(nova) }];
  }
  return null;
}

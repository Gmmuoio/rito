// Jurimetria da carteira: análise quantitativa, SÓ LEITURA, da carteira de processos do escritório.
// Agrega processos, prazos, movimentações e clientes e devolve SÓ NÚMEROS: nunca nome, CPF/CNPJ nem detalhe de
// processo. Segredo de justiça (nivel_sigilo > 0): entra na contagem, mas nada identifica o processo.
// A RLS por escritório (db.js/comConta) já limita tudo ao escritório; as consultas partem de `processos`, que também
// respeita quais processos a pessoa pode ver (migracoes/008). Acesso: só dono/advogado.
import { linha, linhas } from './db.js';
import { exigirAdvogado } from './auth.js';
import { hoje as hojeLocal, somarDias } from './datas.js';

const PARADO_DIAS = 90; // sem andamento há mais de ~90 dias
const TOP_CLIENTES = 5; // concentração: tamanho do topo (anônimo)

// ---------- cálculos puros (testados em unidade) ----------

// mediana de uma lista de números (ignora nulos e não-números); null se vazia
export function mediana(valores) {
  const nums = (valores || []).filter((v) => typeof v === 'number' && Number.isFinite(v)).sort((a, b) => a - b);
  if (!nums.length) return null;
  const meio = Math.floor(nums.length / 2);
  return nums.length % 2 ? nums[meio] : (nums[meio - 1] + nums[meio]) / 2;
}

// parte sobre total, em porcentagem com uma casa decimal (0 quando o total é 0)
export function fatia(parte, total) {
  if (!total || total <= 0) return 0;
  return Math.round((parte / total) * 1000) / 10;
}

// Concentração da carteira: dado um valor por entidade (nº de processos OU soma de valor por cliente), devolve o topo
// ANÔNIMO (posição, valor e a parcela que ele representa) e a parcela do topo inteiro no total. Sem identificar ninguém.
export function concentracaoTop(valores, n = TOP_CLIENTES) {
  const ordenados = (valores || [])
    .filter((v) => typeof v === 'number' && Number.isFinite(v) && v > 0)
    .sort((a, b) => b - a);
  const total = ordenados.reduce((s, v) => s + v, 0);
  const top = ordenados.slice(0, n).map((valor, i) => ({ posicao: i + 1, valor, parcela: fatia(valor, total) }));
  const somaTop = top.reduce((s, t) => s + t.valor, 0);
  return { entidades: ordenados.length, total, top, parcela_top: fatia(somaTop, total) };
}

// arredonda para inteiro (dias), aceitando numeric/texto do Postgres; null quando não há valor
function dias(v) {
  if (v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n) : null;
}

// ---------- montagem (consulta o banco dentro do contexto da conta) ----------

export async function montarJurimetria(u, { agora = Date.now() } = {}) {
  const hoje = hojeLocal(new Date(agora));
  const em7 = somarDias(hoje, 7);
  const em30 = somarDias(hoje, 30);

  // processos: contagens, segredo de justiça e tempos, numa passada só
  const resumo = await linha(`SELECT
      count(*)::int AS total,
      count(*) FILTER (WHERE arquivado_em IS NULL)::int AS ativos,
      count(*) FILTER (WHERE arquivado_em IS NOT NULL)::int AS arquivados,
      count(*) FILTER (WHERE coalesce(nivel_sigilo, 0) > 0)::int AS sigilosos,
      avg(current_date - coalesce(data_ajuizamento, criado_em::date)) FILTER (WHERE arquivado_em IS NULL) AS idade_media_ativos,
      avg(arquivado_em::date - coalesce(data_ajuizamento, criado_em::date)) FILTER (WHERE arquivado_em IS NOT NULL) AS tempo_medio_arquivamento
    FROM processos`);

  const porTribunal = await linhas(`SELECT coalesce(tribunal, '(sem tribunal)') AS tribunal,
      count(*)::int AS total, count(*) FILTER (WHERE arquivado_em IS NULL)::int AS ativos
    FROM processos GROUP BY 1 ORDER BY total DESC, tribunal`);

  const porClasse = await linhas(`SELECT classe_codigo, count(*)::int AS total
    FROM processos GROUP BY classe_codigo ORDER BY total DESC, classe_codigo NULLS LAST`);

  const porArea = await linhas(`SELECT coalesce(c.area, '(sem área)') AS area, count(*)::int AS total
    FROM processos p LEFT JOIN casos c ON c.id = p.caso_id GROUP BY 1 ORDER BY total DESC, area`); // sem caso entra em "(sem área)"

  // valor da causa: total, mediana e por tribunal (mediana calculada em JS a partir dos valores crus)
  const valores = await linhas(`SELECT coalesce(tribunal, '(sem tribunal)') AS tribunal, valor_causa
    FROM processos WHERE valor_causa IS NOT NULL`);
  const todosValores = valores.map((v) => Number(v.valor_causa));
  const porTribValor = new Map();
  for (const v of valores) {
    if (!porTribValor.has(v.tribunal)) porTribValor.set(v.tribunal, []);
    porTribValor.get(v.tribunal).push(Number(v.valor_causa));
  }
  const valorCausa = {
    com_valor: todosValores.length,
    total: Math.round(todosValores.reduce((s, v) => s + v, 0) * 100) / 100,
    mediana: mediana(todosValores),
    por_tribunal: [...porTribValor.entries()]
      .map(([tribunal, lista]) => ({
        tribunal,
        total: Math.round(lista.reduce((s, v) => s + v, 0) * 100) / 100,
        mediana: mediana(lista),
      }))
      .sort((a, b) => b.total - a.total || a.tribunal.localeCompare(b.tribunal)),
  };

  // prazos: cumpridos × perdidos e a vencer em 7 / 30 dias
  const p = await linha(`SELECT
      count(*)::int AS total,
      count(*) FILTER (WHERE situacao = 'cumprido')::int AS cumpridos,
      count(*) FILTER (WHERE situacao = 'perdido')::int AS perdidos,
      count(*) FILTER (WHERE situacao = 'aberto')::int AS abertos,
      count(*) FILTER (WHERE situacao = 'aberto' AND vencimento < $1)::int AS vencidos_abertos,
      count(*) FILTER (WHERE situacao = 'aberto' AND vencimento BETWEEN $1 AND $2)::int AS a_vencer_7,
      count(*) FILTER (WHERE situacao = 'aberto' AND vencimento BETWEEN $1 AND $3)::int AS a_vencer_30
    FROM prazos`, [hoje, em7, em30]);
  // "perdido" só é marcado à mão: prazo vencido que ficou aberto também conta como fora do prazo (senão o indicador
  // dava 100% com prazos estourados). Sem base para o cálculo, null (não 0%).
  const concluidos = p.cumpridos + p.perdidos;
  const base = concluidos + p.vencidos_abertos;
  const prazos = {
    total: p.total, cumpridos: p.cumpridos, perdidos: p.perdidos, abertos: p.abertos, vencidos_abertos: p.vencidos_abertos,
    concluidos, pct_no_prazo: base > 0 ? fatia(p.cumpridos, base) : null,
    a_vencer_7: p.a_vencer_7, a_vencer_30: p.a_vencer_30,
  };

  // clientes: concentração (top anônimo por nº de processos e por valor da causa)
  const cli = await linhas(`SELECT pc.cliente_id,
      count(DISTINCT p.id)::int AS processos,
      coalesce(sum(p.valor_causa), 0) AS valor
    FROM processos p JOIN processo_clientes pc ON pc.processo_id = p.id
    GROUP BY pc.cliente_id`);
  const clientes = {
    com_processo: cli.length,
    por_processos: concentracaoTop(cli.map((c) => c.processos)),
    por_valor: concentracaoTop(cli.map((c) => Number(c.valor))),
  };

  // parados: ativos sem andamento (última movimentação, ou o cadastro) há mais de PARADO_DIAS dias
  const par = await linha(`SELECT count(*)::int AS total FROM processos p
    WHERE p.arquivado_em IS NULL
      AND coalesce((SELECT max(m.data_hora) FROM movimentacoes m WHERE m.processo_id = p.id), p.criado_em)
          < now() - ($1::int * interval '1 day')`, [PARADO_DIAS]);

  return {
    gerado_em: new Date(agora).toISOString(),
    hoje,
    volume: {
      total: resumo.total, ativos: resumo.ativos, arquivados: resumo.arquivados, sigilosos: resumo.sigilosos,
      por_tribunal: porTribunal,
      por_classe: porClasse.map((c) => ({ classe_codigo: c.classe_codigo, total: c.total })),
      por_area: porArea,
    },
    valor_causa: valorCausa,
    prazos,
    tempo: {
      idade_media_dias_ativos: dias(resumo.idade_media_ativos),
      tempo_medio_dias_arquivamento: dias(resumo.tempo_medio_arquivamento),
    },
    clientes,
    parados: { dias: PARADO_DIAS, total: par.total },
  };
}

export async function rotasJurimetria(req, caminho, corpo, u, _params) {
  if (req.method !== 'GET' || caminho !== '/api/jurimetria') return null;
  exigirAdvogado(u); // só dono/advogado
  return [200, await montarJurimetria(u)];
}

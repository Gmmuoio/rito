// Monitorar o nome de um CLIENTE no DJEN ("novos processos do envolvido"): avisa quando o cliente aparece numa
// publicação de um processo que o escritório ainda não tem (ex.: o cliente foi processado e ainda não contou).
// Só nome de cliente cadastrado (finalidade: defender o próprio cliente; não é ferramenta para vigiar terceiros).
// Guarda só o essencial da aparição (número, tribunal, polo, datas), nunca o texto da publicação.
import { comConta, linha, linhas, query } from './db.js';
import { consultarComunicacoes, ErroDjen } from './djen.js';
import { somarDias, hoje as hojeLocal } from './datas.js';
import { proximaAposFalha } from './monitor.js';
import { emitir } from './webhooks.js';

const DIAS_PRIMEIRA = 30;
const HORAS_ENTRE = 12;
const semAcento = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
const soDigitos = (s) => String(s || '').replace(/\D/g, '');
const formatarCnj = (d) => (d.length === 20 ? `${d.slice(0, 7)}-${d.slice(7, 9)}.${d.slice(9, 13)}.${d.slice(13, 14)}.${d.slice(14, 16)}.${d.slice(16)}` : d);

// junta as publicações por processo; polo = o do destinatário com o nome do cliente
export function agruparPorProcesso(itens, termo) {
  const alvo = semAcento(termo);
  const porProcesso = new Map();
  for (const i of itens) {
    const numero = soDigitos(i.numero_processo);
    if (numero.length !== 20 || i.ativo === false) continue;
    const data = String(i.data_disponibilizacao || '').slice(0, 10);
    const dest = (i.destinatarios || []).find((d) => semAcento(d.nome) === alvo) || (i.destinatarios || []).find((d) => semAcento(d.nome).includes(alvo));
    const a = porProcesso.get(numero) || { numero_limpo: numero, numero_cnj: i.numeroprocessocommascara || formatarCnj(numero), sigla_tribunal: i.siglaTribunal || null,
      polo: null, primeira_data: data, ultima_data: data, publicacoes: 0, tipo_documento: null, datas: [] };
    a.publicacoes++;
    if (/^\d{4}-\d{2}-\d{2}$/.test(data)) a.datas.push(data);
    if (data < a.primeira_data) a.primeira_data = data;
    if (data >= a.ultima_data) { a.ultima_data = data; a.tipo_documento = i.tipoDocumento || a.tipo_documento; }
    if (dest?.polo && !a.polo) a.polo = dest.polo;
    porProcesso.set(numero, a);
  }
  return [...porProcesso.values()];
}

export async function consultarTermo(contaId, termoId, { fetchFn, manual = false } = {}) {
  const t = await comConta(contaId, () => linha('SELECT * FROM termos_monitorados WHERE id = $1 AND ativo', [termoId]));
  if (!t) return { ok: false, erro: 'Monitoramento não encontrado.' };
  const hoje = hojeLocal();
  const inicio = t.ultima_data ? somarDias(String(t.ultima_data).slice(0, 10), -1) : somarDias(hoje, -DIAS_PRIMEIRA);
  let r;
  try {
    r = await consultarComunicacoes({ nomeParte: t.termo, inicio, fim: hoje }, { fetchFn });
  } catch (e) {
    if (!(e instanceof ErroDjen)) throw e;
    const falhas = manual ? t.falhas_seguidas : t.falhas_seguidas + 1;
    await comConta(contaId, () => query(`UPDATE termos_monitorados SET falhas_seguidas = $2, ultimo_erro = $3,
      proxima_consulta = now() + make_interval(secs => $4) WHERE id = $1`, [t.id, falhas, e.message, (e.temporario ? proximaAposFalha(falhas) : 86400000) / 1000]));
    return { ok: false, erro: e.message };
  }
  return comConta(contaId, async () => {
    const grupos = agruparPorProcesso(r.itens, t.termo);
    let novos = 0;
    for (const g of grupos) {
      const proc = await linha('SELECT id FROM processos WHERE numero_limpo = $1', [g.numero_limpo]);
      const a = await linha(`INSERT INTO termo_aparicoes (termo_id, numero_limpo, numero_cnj, sigla_tribunal, polo, primeira_data, ultima_data, publicacoes, tipo_documento, processo_id, vista_em)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, CASE WHEN $10::int IS NOT NULL THEN now() END)
        ON CONFLICT (conta_id, termo_id, numero_limpo) DO UPDATE SET
          ultima_data = GREATEST(termo_aparicoes.ultima_data, EXCLUDED.ultima_data),
          primeira_data = LEAST(termo_aparicoes.primeira_data, EXCLUDED.primeira_data),
          -- a janela de cada consulta repete o último dia já visto: somar tudo inflava a contagem a cada rodada. Soma só
          -- as publicações depois da última data já contada (e nunca fica abaixo do que esta consulta viu sozinha)
          publicacoes = GREATEST(EXCLUDED.publicacoes, termo_aparicoes.publicacoes
            + (SELECT count(*)::int FROM unnest($11::date[]) AS x(d) WHERE x.d > termo_aparicoes.ultima_data)),
          tipo_documento = COALESCE(EXCLUDED.tipo_documento, termo_aparicoes.tipo_documento),
          polo = COALESCE(termo_aparicoes.polo, EXCLUDED.polo),
          processo_id = COALESCE(termo_aparicoes.processo_id, EXCLUDED.processo_id)
        RETURNING id, (xmax = 0) AS nova, processo_id`,
      [t.id, g.numero_limpo, g.numero_cnj, g.sigla_tribunal, g.polo, g.primeira_data, g.ultima_data, g.publicacoes, g.tipo_documento, proc?.id ?? null, g.datas]);
      if (a.nova && !a.processo_id) {
        novos++;
        await emitir('cliente.novo_processo', { aparicao_id: a.id, cliente_id: t.cliente_id, numero_cnj: g.numero_cnj, tribunal: g.sigla_tribunal,
          polo: g.polo === 'P' ? 'passivo' : g.polo === 'A' ? 'ativo' : null, primeira_publicacao: g.primeira_data });
      }
    }
    // veio em parte: o cursor vai só até o último dia percorrido sem buraco (r.ate), nunca para trás; antes ficava
    // parado e a próxima consulta repetia o mesmo período para sempre
    await query(`UPDATE termos_monitorados SET consultado_em = now(), falhas_seguidas = 0, ultimo_erro = $3,
        ultima_data = CASE WHEN $4 THEN $2::date ELSE GREATEST(ultima_data, $6::date) END, proxima_consulta = now() + make_interval(hours => $5) WHERE id = $1`,
    [t.id, hoje, r.completo ? null : 'Muitas publicações de uma vez: parte será buscada na próxima consulta.', r.completo, HORAS_ENTRE, r.ate ?? null]);
    return { ok: true, processos: grupos.length, novos };
  });
}


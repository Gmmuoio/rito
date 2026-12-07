// Intimações do DJEN: consulta por OAB da equipe e por processo cadastrado, gravação sem repetir e rotina automática.
//
// Por que as duas consultas: por OAB chega intimação até de processo que ainda não está no Rito; por processo chega
// mesmo quando o advogado do escritório não é o destinatário (ex.: intimação da parte). Visto ao vivo em 06/12/2026:
// processos ajuizados em dez/2026 já tinham intimações no DJEN e ainda não estavam no DataJud.
//
// Datas (Lei 11.419/2006, art. 4º, §§ 3º e 4º; CPC, art. 224): publicação = 1º dia útil seguinte à disponibilização;
// o prazo começa no 1º dia útil seguinte à publicação (calcularVencimento já pula o dia de início).
import { banco, comConta, transacao, linha, linhas, query, foraDoContexto } from './db.js';
import { consultarComunicacoes, normalizarComunicacao, ErroDjen } from './djen.js';
import { somarDias, diaUtil, hoje as hojeLocal } from './datas.js';
import { lerAjustes } from './ajustes.js';
import { proximaAposFalha } from './monitor.js';
import { consultarTermo } from './termos.js';
import { emitir } from './webhooks.js';

const DIAS_PRIMEIRA_OAB = 30;      // 1ª consulta de uma OAB: últimos 30 dias
const DIAS_NOVAS_NA_PRIMEIRA = 5;  // ...mas só as dos últimos 5 dias entram como novas (o resto, como lidas)
const HORAS_ENTRE_CONSULTAS = 6;   // o DJEN publica nos dias úteis; 4 consultas por dia bastam
// comunicações só informativas: gravadas como lidas (aparecem no processo, não ocupam o Radar)
const INFORMATIVA = /lista de distribui|distribui[cç][aã]o/i;

export function dataPublicacao(disponibilizacao, feriados = []) {
  const extras = new Set(feriados);
  let d = somarDias(disponibilizacao, 1);
  while (!diaUtil(d, extras)) d = somarDias(d, 1);
  return d;
}

// Grava comunicações (dentro da conta). Devolve quantas são novas.
async function gravar(itens, { oabId = null, marcarAntesDe = null } = {}) {
  const { feriados } = await lerAjustes();
  const linhasNovas = itens.map(normalizarComunicacao)
    .filter((c) => Number.isFinite(c.djen_id) && c.numero_limpo.length === 20 && c.data_disponibilizacao)
    .map((c) => ({ ...c, data_publicacao: dataPublicacao(c.data_disponibilizacao, feriados), lida: (!!marcarAntesDe && c.data_disponibilizacao < marcarAntesDe) || INFORMATIVA.test(c.tipo_comunicacao || '') }));
  if (!linhasNovas.length) return { novas: 0, total: 0 };
  return transacao(async () => {
    const inseridas = await linhas(`
      INSERT INTO intimacoes (djen_id, hash, numero_comunicacao, processo_id, oab_id, numero_limpo, numero_cnj, sigla_tribunal,
        tipo_comunicacao, tipo_documento, nome_orgao, nome_classe, meio, data_disponibilizacao, data_publicacao, texto, link,
        destinatarios, advogados, cancelada, lida_em, chave_texto)
      SELECT x.djen_id, x.hash, x.numero_comunicacao, p.id, $2, x.numero_limpo, x.numero_cnj, x.sigla_tribunal,
        x.tipo_comunicacao, x.tipo_documento, x.nome_orgao, x.nome_classe, x.meio, x.data_disponibilizacao::date,
        x.data_publicacao::date, x.texto, x.link, COALESCE(x.destinatarios, '[]'), COALESCE(x.advogados, '[]'),
        COALESCE(x.cancelada, false), CASE WHEN x.lida THEN now() END, chave_intimacao(x.numero_limpo, x.texto)
      FROM jsonb_to_recordset($1::jsonb) AS x(djen_id bigint, hash text, numero_comunicacao bigint, numero_limpo text,
        numero_cnj text, sigla_tribunal text, tipo_comunicacao text, tipo_documento text, nome_orgao text, nome_classe text,
        meio text, data_disponibilizacao text, data_publicacao text, texto text, link text, destinatarios jsonb,
        advogados jsonb, cancelada boolean, lida boolean)
      LEFT JOIN processos p ON p.numero_limpo = x.numero_limpo AND p.arquivado_em IS NULL
      ON CONFLICT (conta_id, djen_id) DO UPDATE SET
        cancelada = EXCLUDED.cancelada,
        oab_id = COALESCE(intimacoes.oab_id, EXCLUDED.oab_id),
        processo_id = COALESCE(intimacoes.processo_id, EXCLUDED.processo_id)
      RETURNING id, (xmax = 0) AS inserida, chave_texto`, [JSON.stringify(linhasNovas), oabId]);
    // a mesma decisão para cada parte, ou republicada: vira uma intimação só (migracoes/005)
    await query('SELECT agrupar_intimacoes($1::text[])', [[...new Set(inseridas.map((r) => r.chave_texto))]]);
    const ids = inseridas.filter((r) => r.inserida).map((r) => r.id);
    const novasLinhas = ids.length ? await linhas(`SELECT i.id, coalesce(p.numero_cnj, i.numero_cnj) AS numero_cnj, i.processo_id, i.sigla_tribunal, i.tipo_documento, i.data_publicacao
      FROM intimacoes i LEFT JOIN processos p ON p.id = i.processo_id WHERE i.id = ANY($1) AND i.lida_em IS NULL AND i.principal_id IS NULL`, [ids]) : [];
    const novas = novasLinhas.length;
    // aviso para outros sistemas: só identificadores, nunca o texto da publicação
    if (novas) await emitir('intimacao.nova', { intimacoes: novasLinhas.slice(0, 50) });
    return { novas, total: linhasNovas.length };
  });
}

// ---------- consulta de uma OAB ----------
export async function consultarOab(contaId, oabId, { fetchFn, manual = false } = {}) {
  const o = await comConta(contaId, () => linha('SELECT * FROM oabs_monitoradas WHERE id = $1 AND ativo', [oabId]));
  if (!o) return { ok: false, erro: 'OAB não encontrada.' };
  const hoje = hojeLocal();
  const primeira = !o.ultima_data;
  const inicio = primeira ? somarDias(hoje, -DIAS_PRIMEIRA_OAB) : somarDias(o.ultima_data, -1); // 1 dia de folga
  let r;
  try {
    r = await consultarComunicacoes({ numeroOab: o.numero, ufOab: o.uf, inicio, fim: hoje }, { fetchFn });
  } catch (e) {
    if (!(e instanceof ErroDjen)) throw e;
    const falhas = manual ? o.falhas_seguidas : o.falhas_seguidas + 1;
    const espera = !e.temporario ? 24 * 3600000 : manual ? 5 * 60000 : proximaAposFalha(falhas);
    await comConta(contaId, () => query(`UPDATE oabs_monitoradas SET falhas_seguidas = $2, ultimo_erro = $3,
      proxima_consulta = now() + make_interval(secs => $4) WHERE id = $1`, [o.id, falhas, e.message, espera / 1000]));
    return { ok: false, erro: e.message, temporario: e.temporario };
  }
  return comConta(contaId, async () => {
    const g = await gravar(r.itens, { oabId: o.id, marcarAntesDe: primeira ? somarDias(hoje, -DIAS_NOVAS_NA_PRIMEIRA) : null });
    await query(`UPDATE oabs_monitoradas SET consultado_em = now(), falhas_seguidas = 0,
        ultimo_erro = $3, ultima_data = CASE WHEN $4 THEN $2::date ELSE ultima_data END,
        proxima_consulta = now() + make_interval(hours => $5) WHERE id = $1`,
    [o.id, hoje, r.completo ? null : 'Muitas comunicações de uma vez: parte será buscada na próxima consulta.', r.completo, HORAS_ENTRE_CONSULTAS]);
    return { ok: true, ...g, completo: r.completo };
  });
}

// ---------- consulta de um processo ----------
export async function consultarProcessoDjen(contaId, processoId, { fetchFn } = {}) {
  const p = await comConta(contaId, () => linha('SELECT id, numero_limpo, djen_ultima_data FROM processos WHERE id = $1', [processoId]));
  if (!p) return { ok: false, erro: 'Processo não encontrado.' };
  const hoje = hojeLocal();
  const primeira = !p.djen_ultima_data;
  let r;
  try {
    // 1ª vez: o histórico todo do processo no DJEN (costuma ser pequeno)
    r = await consultarComunicacoes({ numeroProcesso: p.numero_limpo, ...(primeira ? {} : { inicio: somarDias(p.djen_ultima_data, -1), fim: hoje }) }, { fetchFn });
  } catch (e) {
    if (!(e instanceof ErroDjen)) throw e;
    await comConta(contaId, () => query(`UPDATE processos SET djen_erro = $2, djen_proxima = now() + interval '1 hour' WHERE id = $1`, [p.id, e.message]));
    return { ok: false, erro: e.message };
  }
  return comConta(contaId, async () => {
    const g = await gravar(r.itens, { marcarAntesDe: primeira ? somarDias(hoje, -DIAS_NOVAS_NA_PRIMEIRA) : null });
    await query(`UPDATE processos SET djen_consultado_em = now(), djen_erro = NULL, djen_ultima_data = $2,
      djen_proxima = now() + interval '12 hours' WHERE id = $1`, [p.id, hoje]);
    return { ok: true, ...g };
  });
}

// ---------- segundo plano e rotina ----------
const emAndamento = new Set();
export const consultandoDjen = (chave) => emAndamento.has(chave);
export function emSegundoPlano(chave, fn) {
  if (emAndamento.has(chave)) return false;
  emAndamento.add(chave);
  foraDoContexto(() => setImmediate(() => {
    fn().catch((e) => console.error(`DJEN (${chave}):`, e.message)).finally(() => emAndamento.delete(chave));
  }));
  return true;
}

const estado = { rodando: false, ultima_rodada: null, processadas: 0 };
export const estadoDjen = () => ({ ...estado });

export async function rodadaDjen({ porRodada = Number(process.env.DJEN_POR_RODADA) || 40, fetchFn } = {}) {
  if (estado.rodando) return { pulada: true };
  estado.rodando = true;
  let feitas = 0;
  try {
    const contas = (await banco().query('SELECT id FROM contas WHERE ativo ORDER BY id')).rows;
    const fila = [];
    for (const c of contas) {
      const devidas = await comConta(c.id, () => linhas(`
        SELECT 'oab' AS tipo, id, proxima_consulta AS quando FROM oabs_monitoradas WHERE ativo AND proxima_consulta <= now()
        UNION ALL
        SELECT 'processo', id, djen_proxima FROM processos WHERE monitorar AND arquivado_em IS NULL AND djen_proxima <= now()
        UNION ALL
        SELECT 'termo', id, proxima_consulta FROM termos_monitorados WHERE ativo AND proxima_consulta <= now()
        ORDER BY quando LIMIT $1`, [porRodada]));
      for (const d of devidas) fila.push({ conta: c.id, ...d });
    }
    fila.sort((a, b) => String(a.quando).localeCompare(String(b.quando)));
    for (const item of fila.slice(0, porRodada)) {
      const chave = `${item.tipo}:${item.conta}:${item.id}`;
      if (emAndamento.has(chave)) continue;
      emAndamento.add(chave);
      try {
        if (item.tipo === 'oab') await consultarOab(item.conta, item.id, { fetchFn });
        else if (item.tipo === 'termo') await consultarTermo(item.conta, item.id, { fetchFn });
        else await consultarProcessoDjen(item.conta, item.id, { fetchFn });
        feitas++;
      } catch (e) {
        console.error(`DJEN rotina (${chave}):`, e.message);
      } finally { emAndamento.delete(chave); }
    }
    return { feitas, na_fila: fila.length };
  } finally {
    Object.assign(estado, { rodando: false, ultima_rodada: new Date().toISOString(), processadas: feitas });
  }
}

let timer = null;
export function iniciarRotinaDjen({ intervaloMin = Number(process.env.DJEN_INTERVALO_MIN) || 15 } = {}) {
  if (timer || process.env.MONITOR === '0') return;
  timer = setInterval(() => rodadaDjen().catch((e) => console.error('DJEN:', e.message)), intervaloMin * 60000);
  timer.unref();
  setTimeout(() => rodadaDjen().catch((e) => console.error('DJEN:', e.message)), 30000).unref();
}

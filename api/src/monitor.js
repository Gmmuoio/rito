// Monitoramento de processos: sincroniza com o DataJud e roda a rotina automática.
//
// Sincronizar = consultar o DataJud, atualizar os dados do processo e gravar só as movimentações que ainda não existem
// (a impressão digital impede duplicar). Movimentação gravada com vista_em NULL aparece no Radar.
// Na primeira sincronização, o histórico antigo entra como já visto: só as 5 mais recentes ficam como novas.
//
// Rotina: a cada MONITOR_INTERVALO_MIN minutos, pega os processos cuja próxima sincronização já chegou (no máximo
// MONITOR_POR_RODADA por rodada) e consulta um por vez (o cliente do DataJud já espaça as chamadas).
// Próxima consulta: +12 h se teve novidade, +24 h se não teve. Falha temporária: espera 1 h, 2 h, 4 h... até 24 h.
import { avisarNovidades } from './cerebro.js';
import { lerConfig } from './secretaria.js';
import { jidDoTelefone } from './whatsapp.js';
import { banco, comConta, transacao, linha, linhas, query, foraDoContexto } from './db.js';
import { consultarProcesso, normalizar, ErroDataJud } from './datajud.js';
import { impressao, classificar } from './movimentos.js';
import { emitir } from './webhooks.js';

const NOVAS_NA_PRIMEIRA = 5;
const HORAS = 3600000;
export const proximaAposFalha = (falhas) => Math.min(24, 2 ** Math.max(0, falhas - 1)) * HORAS;

const estado = { rodando: false, ultima_rodada: null, proxima_rodada: null, ultima_duracao_ms: null, processados: 0, falhas: 0, ultimo_erro: null };
export const estadoMonitor = () => ({ ...estado });

// Processos sendo sincronizados agora (conta:id): evita duas consultas iguais ao mesmo tempo
const emAndamento = new Set();
export const sincronizando = (contaId, processoId) => emAndamento.has(`${contaId}:${processoId}`);

// Sincroniza um processo (a consulta ao DataJud pode levar mais de 1 minuto quando ele está sobrecarregado).
// opcoes.manual: pedido pela tela (cadastro, botão Atualizar). Falha manual NÃO conta em falhas_seguidas (não dispara
// o alerta do Radar à toa) e a rotina tenta de novo em 5 min. opcoes.fetchFn: para testes.
export async function sincronizarProcesso(contaId, processoId, { fetchFn, manual = false } = {}) {
  const p = await comConta(contaId, () => linha(`SELECT id, numero_limpo, numero_cnj, tribunal, sincronizado_em, falhas_seguidas, encontrado,
      NOT EXISTS (SELECT 1 FROM movimentacoes m WHERE m.processo_id = processos.id) AS primeira
    FROM processos WHERE id = $1`, [processoId]));
  if (!p) return { ok: false, erro: 'Processo não encontrado.' };

  let registros;
  try {
    registros = await consultarProcesso(p.numero_limpo, p.tribunal, { fetchFn });
  } catch (e) {
    if (!(e instanceof ErroDataJud)) throw e;
    const falhas = manual ? p.falhas_seguidas : p.falhas_seguidas + 1;
    const espera = !e.temporario ? 24 * HORAS : manual ? 5 * 60000 : proximaAposFalha(falhas);
    await comConta(contaId, () => query(`UPDATE processos SET falhas_seguidas = $2, ultimo_erro = $3,
      proxima_sincronizacao = now() + make_interval(secs => $4) WHERE id = $1`, [p.id, falhas, e.message, espera / 1000]));
    return { ok: false, erro: e.message, temporario: e.temporario, falhas_seguidas: falhas };
  }

  const dados = normalizar(registros);
  if (!dados.encontrado) {
    await comConta(contaId, () => query(`UPDATE processos SET encontrado = false, falhas_seguidas = 0, ultimo_erro = NULL,
      sincronizado_em = now(), proxima_sincronizacao = now() + interval '24 hours' WHERE id = $1`, [p.id]));
    // só na passagem para "não encontrado": a nova consulta a cada 24 h não repete o aviso aos outros sistemas
    if (p.encontrado !== false) await comConta(contaId, () => emitir('processo.nao_encontrado', { processo: { id: p.id, numero_cnj: p.numero_cnj } }));
    return { ok: true, encontrado: false, novas: 0, relevantes: 0 };
  }

  // movimentações com impressão e relevância; na 1ª vez, só as N mais recentes ficam como novas
  const movs = dados.movimentos.map((m, i, todas) => ({
    ...m,
    impressao: impressao(m),
    relevante: classificar(m).relevante,
    vista: p.primeira && i < todas.length - NOVAS_NA_PRIMEIRA,
  }));

  const r = await comConta(contaId, () => transacao(async () => {
    const inseridas = movs.length ? await linhas(`
      INSERT INTO movimentacoes (processo_id, grau, data_hora, codigo, nome, complementos, orgao, relevante, impressao, vista_em)
      SELECT $1, x.grau, x.data_hora::timestamptz, x.codigo, x.nome, COALESCE(x.complementos, '[]'), x.orgao, x.relevante, x.impressao,
        CASE WHEN x.vista THEN now() END
      FROM jsonb_to_recordset($2::jsonb) AS x(grau text, data_hora text, codigo integer, nome text, complementos jsonb,
        orgao text, relevante boolean, impressao text, vista boolean)
      ON CONFLICT (processo_id, impressao) DO NOTHING
      RETURNING id, relevante, vista_em`, [p.id, JSON.stringify(movs)]) : [];
    const novas = inseridas.filter((m) => m.vista_em === null);
    const relevantes = novas.filter((m) => m.relevante).length;
    await query(`UPDATE processos SET encontrado = true, classe = $2, assuntos = $3, orgao_julgador = $4, grau = $5, graus = $6,
        data_ajuizamento = $7, nivel_sigilo = $8, datajud_atualizado_em = $9, sincronizado_em = now(),
        classe_codigo = $11, sistema = $12, formato = $13,
        falhas_seguidas = 0, ultimo_erro = NULL,
        proxima_sincronizacao = now() + CASE WHEN $10 THEN interval '12 hours' ELSE interval '24 hours' END
      WHERE id = $1`, [p.id, dados.classe, JSON.stringify(dados.assuntos), dados.orgao_julgador, dados.grau,
      JSON.stringify(dados.graus), dados.data_ajuizamento, dados.nivel_sigilo, dados.atualizado_em, novas.length > 0,
      dados.classe_codigo, dados.sistema, dados.formato]);
    if (novas.length) await emitir('processo.movimentacao_nova', { processo: { id: p.id, numero_cnj: p.numero_cnj }, novas: novas.length, relevantes });
    return { ok: true, encontrado: true, novas: novas.length, relevantes, total: movs.length, _novasIds: novas.filter((m) => m.relevante).map((m) => m.id) };
  }));
  // ato relevante novo: o cliente vinculado recebe o aviso pela fila da secretaria (src/cerebro.js). Fora da transação:
  // falha no aviso não desfaz a sincronização.
  const ids = r._novasIds;
  delete r._novasIds;
  // na 1ª sincronização (processo recém-cadastrado) nada vira aviso: seria o histórico inteiro do processo
  if (ids?.length && !p.primeira) {
    await avisarNovidades(contaId, p.id, ids, { jidDoTelefone, lerConfig, fetchFn: fetchFnIa })
      .catch((e) => console.error(`Aviso ao cliente (processo ${p.id}):`, e.message));
  }
  return r;
}
// IA dos avisos: a mesma do escritório (fetch padrão); testes trocam por _definirFetchIa
let fetchFnIa;
export function _definirFetchIa(fn) { fetchFnIa = fn; }

// Dispara a sincronização em segundo plano (a requisição responde na hora). false = já estava sincronizando.
export function sincronizarEmSegundoPlano(contaId, processoId, opcoes = {}) {
  const chave = `${contaId}:${processoId}`;
  if (emAndamento.has(chave)) return false;
  emAndamento.add(chave);
  foraDoContexto(() => {
    setImmediate(() => {
      sincronizarProcesso(contaId, processoId, { manual: true, ...opcoes })
        .catch((e) => console.error(`Sincronização do processo ${processoId} (conta ${contaId}):`, e.message))
        .finally(() => emAndamento.delete(chave));
    });
  });
  return true;
}

// Uma rodada da rotina: processos vencidos de todos os escritórios, os mais atrasados primeiro.
export async function rodada({ porRodada = Number(process.env.MONITOR_POR_RODADA) || 30, fetchFn } = {}) {
  if (estado.rodando) return { pulada: true };
  estado.rodando = true;
  const inicio = Date.now();
  let processados = 0, falhas = 0;
  try {
    const contas = (await banco().query('SELECT id FROM contas WHERE ativo ORDER BY id')).rows;
    const fila = [];
    for (const c of contas) {
      const devidos = await comConta(c.id, () => linhas(`SELECT id, proxima_sincronizacao FROM processos
        WHERE monitorar AND arquivado_em IS NULL AND tribunal IS NOT NULL AND proxima_sincronizacao <= now()
        ORDER BY proxima_sincronizacao LIMIT $1`, [porRodada]));
      for (const d of devidos) fila.push({ conta: c.id, id: d.id, quando: d.proxima_sincronizacao });
    }
    fila.sort((a, b) => String(a.quando).localeCompare(String(b.quando)));
    for (const item of fila.slice(0, porRodada)) {
      const chave = `${item.conta}:${item.id}`;
      if (emAndamento.has(chave)) continue; // já está sendo consultado (pedido manual)
      emAndamento.add(chave);
      try {
        const r = await sincronizarProcesso(item.conta, item.id, { fetchFn });
        processados++;
        if (!r.ok) falhas++;
        if (!r.ok && /esperar|limite|429/i.test(r.erro || '')) break;
      } catch (e) {
        falhas++;
        estado.ultimo_erro = e.message;
        console.error(`Monitor: processo ${item.id} (conta ${item.conta}):`, e.message);
        // erro inesperado (banco, dado estranho): o processo vai para o fim da fila (1 h), senão voltava à frente em
        // toda rodada e travava a fila de todos os escritórios
        await comConta(item.conta, () => query(`UPDATE processos SET ultimo_erro = $2, proxima_sincronizacao = now() + interval '1 hour' WHERE id = $1`,
          [item.id, String(e.message).slice(0, 300)])).catch(() => {});
      } finally {
        emAndamento.delete(chave);
      }
    }
    return { processados, falhas, na_fila: fila.length };
  } finally {
    Object.assign(estado, { rodando: false, ultima_rodada: new Date().toISOString(), ultima_duracao_ms: Date.now() - inicio, processados, falhas });
  }
}

let timer = null;
export function iniciarMonitor({ intervaloMin = Number(process.env.MONITOR_INTERVALO_MIN) || 10 } = {}) {
  if (timer || process.env.MONITOR === '0') return;
  const agendar = () => { estado.proxima_rodada = new Date(Date.now() + intervaloMin * 60000).toISOString(); };
  timer = setInterval(() => { agendar(); rodada().catch((e) => { estado.ultimo_erro = e.message; console.error('Monitor:', e.message); }); }, intervaloMin * 60000);
  timer.unref();
  agendar();
  // primeira rodada logo depois de subir
  setTimeout(() => rodada().catch((e) => console.error('Monitor:', e.message)), 15000).unref();
}
export function pararMonitor() { if (timer) clearInterval(timer); timer = null; }

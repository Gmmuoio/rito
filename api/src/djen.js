// Cliente da API de Comunicações Processuais do DJEN (Diário de Justiça Eletrônico Nacional, CNJ).
// É a API que o site oficial https://comunica.pje.jus.br usa. Pública, sem chave. Conferido em 06/12/2026:
//   GET https://comunicaapi.pje.jus.br/api/v1/comunicacao?numeroOab=&ufOab=&numeroProcesso=&siglaTribunal=
//       &dataDisponibilizacaoInicio=AAAA-MM-DD&dataDisponibilizacaoFim=AAAA-MM-DD&pagina=1&itensPorPagina=N
//   → { status, message, count, items[] }   (datas em AAAA-MM-DD; dd/mm/aaaa é lido trocado!)
//   Limite: cabeçalho X-RateLimit-Limit: 20 (por janela de tempo) → espaçamos as chamadas.
import { ErroDataJud as ErroFonte } from './datajud.js';
import { soDigitos, lerNumeroCnj } from './cnj.js';

export class ErroDjen extends ErroFonte {}

const cfg = () => ({
  base: process.env.DJEN_URL || 'https://comunicaapi.pje.jus.br',
  intervalo: Number(process.env.DJEN_INTERVALO_MS ?? 3500), // ~17 chamadas por minuto, abaixo do limite de 20
  tempoLimite: Number(process.env.DJEN_TEMPO_LIMITE_MS ?? 30000),
  porPagina: 100,
  maxPaginas: 10, // até 1.000 comunicações por consulta (OAB muito ativa: a janela de datas fica menor)
});

let ultima = 0;
let fila = Promise.resolve();
function naVez(fn) {
  const vez = fila.then(async () => {
    const espera = ultima + cfg().intervalo - Date.now();
    if (espera > 0) await new Promise((ok) => setTimeout(ok, espera));
    try { return await fn(); } finally { ultima = Date.now(); }
  });
  fila = vez.catch(() => {});
  return vez;
}

async function pagina(params, numero, fetchFn) {
  const { base, tempoLimite, porPagina } = cfg();
  const q = new URLSearchParams({ ...params, pagina: String(numero), itensPorPagina: String(porPagina) });
  let resp;
  try {
    resp = await fetchFn(`${base}/api/v1/comunicacao?${q}`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(tempoLimite) });
  } catch (e) {
    throw new ErroDjen(`DJEN fora do ar ou lento (${e.name === 'TimeoutError' ? 'tempo esgotado' : e.message}).`);
  }
  if (resp.status === 429) throw new ErroDjen('DJEN pediu para esperar (limite de consultas).', { status: 429 });
  const texto = await resp.text();
  let json;
  try { json = JSON.parse(texto); } catch { throw new ErroDjen(`Resposta inesperada do DJEN (HTTP ${resp.status}).`, { status: resp.status }); }
  if (!resp.ok || json.status !== 'success') {
    throw new ErroDjen(`DJEN com erro (${json.message || `HTTP ${resp.status}`}).`, { status: resp.status, temporario: resp.status >= 500 || resp.status === 429 });
  }
  return json;
}

// Consulta comunicações. filtro: { numeroOab, ufOab } ou { numeroProcesso }, mais { inicio, fim } (AAAA-MM-DD).
export async function consultarComunicacoes(filtro, { fetchFn = fetch } = {}) {
  const params = {};
  if (filtro.numeroOab) {
    params.numeroOab = soDigitos(filtro.numeroOab).replace(/^0+/, '');
    params.ufOab = String(filtro.ufOab || '').toUpperCase();
    if (!params.numeroOab || !/^[A-Z]{2}$/.test(params.ufOab)) throw new ErroDjen('OAB inválida.', { temporario: false });
  } else if (filtro.numeroProcesso) {
    params.numeroProcesso = soDigitos(filtro.numeroProcesso);
    if (params.numeroProcesso.length !== 20) throw new ErroDjen('Número de processo inválido.', { temporario: false });
  } else if (filtro.nomeParte) {
    // nome de parte exige período (o DJEN tem milhões de publicações; sem período a busca é pesada e imprecisa)
    params.nomeParte = String(filtro.nomeParte).trim().slice(0, 150);
    if (params.nomeParte.length < 5) throw new ErroDjen('Nome da parte muito curto.', { temporario: false });
    if (!filtro.inicio) throw new ErroDjen('Busca por nome precisa de período.', { temporario: false });
  } else {
    throw new ErroDjen('Informe a OAB, o número do processo ou o nome da parte.', { temporario: false });
  }
  if (filtro.inicio) params.dataDisponibilizacaoInicio = filtro.inicio;
  if (filtro.fim) params.dataDisponibilizacaoFim = filtro.fim;

  const itens = [];
  const { maxPaginas, porPagina } = cfg();
  for (let n = 1; n <= maxPaginas; n++) {
    const json = await naVez(() => pagina(params, n, fetchFn));
    itens.push(...(json.items || []));
    if ((json.items || []).length < porPagina || itens.length >= json.count) return { itens, completo: true };
  }
  // passou do teto: devolve o que veio e avisa (quem chama encurta a janela de datas)
  return { itens, completo: false };
}

const limpo = (v, max = 500) => (v == null ? null : String(v).trim().slice(0, max) || null);
const dataIso = (v) => (/^\d{4}-\d{2}-\d{2}/.test(String(v || '')) ? String(v).slice(0, 10) : null);

// Uma comunicação no formato do Rito
export function normalizarComunicacao(i) {
  const numero = soDigitos(i.numero_processo || i.numeroprocessocommascara);
  const cnj = lerNumeroCnj(numero);
  return {
    djen_id: Number(i.id),
    hash: limpo(i.hash, 200),
    numero_comunicacao: Number.isFinite(Number(i.numeroComunicacao)) ? Number(i.numeroComunicacao) : null,
    numero_limpo: numero,
    numero_cnj: cnj.erro ? limpo(i.numeroprocessocommascara, 40) : cnj.formatado,
    sigla_tribunal: limpo(i.siglaTribunal, 20),
    tipo_comunicacao: limpo(i.tipoComunicacao, 100),
    tipo_documento: limpo(i.tipoDocumento, 100),
    nome_orgao: limpo(i.nomeOrgao, 300),
    nome_classe: limpo(i.nomeClasse, 300),
    meio: limpo(i.meiocompleto || i.meio, 100),
    data_disponibilizacao: dataIso(i.data_disponibilizacao),
    texto: i.texto == null ? null : String(i.texto).slice(0, 200000),
    link: /^https?:\/\//.test(String(i.link || '')) ? String(i.link).slice(0, 1000) : null,
    destinatarios: (i.destinatarios || []).map((d) => ({ nome: limpo(d.nome, 300), polo: limpo(d.polo, 10) })),
    advogados: (i.destinatarioadvogados || []).map((d) => ({
      nome: limpo(d.advogado?.nome, 300), numero_oab: limpo(d.advogado?.numero_oab, 20), uf_oab: limpo(d.advogado?.uf_oab, 2),
    })),
    cancelada: i.ativo === false || !!i.data_cancelamento,
  };
}

// Cliente da API de Comunicações Processuais do DJEN (Diário de Justiça Eletrônico Nacional, CNJ).
// É a API que o site oficial https://comunica.pje.jus.br usa. Pública, sem chave. Conferido em 06/12/2026:
//   GET https://comunicaapi.pje.jus.br/api/v1/comunicacao?numeroOab=&ufOab=&numeroProcesso=&siglaTribunal=
//       &dataDisponibilizacaoInicio=AAAA-MM-DD&dataDisponibilizacaoFim=AAAA-MM-DD&pagina=1&itensPorPagina=N
//   → { status, message, count, items[] }   (datas em AAAA-MM-DD; dd/mm/aaaa é lido trocado!)
//   Limite: cabeçalho X-RateLimit-Limit: 20 (por janela de tempo) → espaçamos as chamadas.
import crypto from 'node:crypto';
import { AsyncResource } from 'node:async_hooks';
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

// Fila única de chamadas ao DJEN (o limite de consultas é um só). Pedido de quem está esperando na tela (certidão)
// entra com prioridade, à frente das páginas da rotina, e com espera máxima: a rotina pode ter dezenas de páginas
// na fila, e a requisição que espera segura uma conexão do banco (comConta) o tempo todo.
let ultima = 0;
const pendentes = [];
let rodando = false;
function naVez(fn, { prioridade = false, esperaMaxMs = 0 } = {}) {
  return new Promise((ok, erro) => {
    // roda no contexto assíncrono de quem pediu (não no de quem estiver girando a fila)
    const item = { fn: AsyncResource.bind(fn), ok, erro, prioridade };
    if (esperaMaxMs > 0) {
      item.timer = setTimeout(() => {
        const i = pendentes.indexOf(item);
        if (i === -1) return; // já começou
        pendentes.splice(i, 1);
        erro(new ErroDjen('O DJEN está ocupado com a consulta automática: tente de novo em instantes.', { status: 503, temporario: true }));
      }, esperaMaxMs);
      item.timer.unref?.();
    }
    if (prioridade) {
      const i = pendentes.findIndex((x) => !x.prioridade);
      pendentes.splice(i === -1 ? pendentes.length : i, 0, item);
    } else pendentes.push(item);
    girar();
  });
}
async function girar() {
  if (rodando) return;
  rodando = true;
  try {
    while (pendentes.length) {
      const espera = ultima + cfg().intervalo - Date.now();
      if (espera > 0) await new Promise((ok) => setTimeout(ok, espera));
      const item = pendentes.shift(); // depois da pausa: quem desistiu nela já saiu da fila
      if (!item) break;
      clearTimeout(item.timer);
      try { item.ok(await item.fn()); } catch (e) { item.erro(e); } finally { ultima = Date.now(); }
    }
  } finally { rodando = false; }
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
// Devolve { itens, completo, ate }: ate = último dia percorrido sem buraco desde o início (com período; null se nem o
// primeiro trecho foi). Um dia só acima do teto conta como percorrido (não há como pedir mais dele). Com completo=false,
// quem chama avança o cursor só até ate: a próxima consulta recomeça no pedaço que faltou, não no período inteiro.
export async function consultarComunicacoes(filtro, { fetchFn = fetch } = {}, profundidade = 0) {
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
  // período que dá para dividir: se passar do teto de páginas, parte ao meio e busca cada metade (sem perder nada)
  const divisivel = filtro.inicio && filtro.fim && filtro.inicio < filtro.fim && profundidade < 10;
  for (let n = 1; n <= maxPaginas; n++) {
    const json = await naVez(() => pagina(params, n, fetchFn));
    itens.push(...(json.items || []));
    if ((json.items || []).length < porPagina || itens.length >= json.count) return { itens, completo: true, ate: filtro.fim || null };
    if (n === 1 && divisivel && json.count > maxPaginas * porPagina) break; // nem adianta seguir: divide já
  }
  if (divisivel) {
    const dia = (s, n) => new Date(Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) + n * 86400000).toISOString().slice(0, 10);
    const dias = Math.round((Date.parse(filtro.fim) - Date.parse(filtro.inicio)) / 86400000);
    const meio = dia(filtro.inicio, Math.floor(dias / 2));
    const a = await consultarComunicacoes({ ...filtro, fim: meio }, { fetchFn }, profundidade + 1);
    const b = await consultarComunicacoes({ ...filtro, inicio: dia(meio, 1) }, { fetchFn }, profundidade + 1);
    const vistos = new Set();
    const juntos = [...a.itens, ...b.itens].filter((i) => (vistos.has(i.id) ? false : vistos.add(i.id)));
    // até onde já foi percorrido, sem buraco: se a 1ª metade foi inteira, segue pelo que a 2ª percorreu do começo dela
    const ate = a.ate === meio ? (b.ate || meio) : a.ate;
    return { itens: juntos, completo: a.completo && b.completo, ate };
  }
  // um dia só com mais que o teto: é o máximo que a API entrega (consultar de novo traria as mesmas páginas, para
  // sempre); conta como percorrido para o cursor seguir, e completo=false avisa que parte ficou de fora.
  // Sem período (ou janela que não dá mais para dividir): nada percorrido com certeza
  const umDia = !!filtro.inicio && filtro.inicio === filtro.fim;
  return { itens, completo: false, ate: umDia ? filtro.fim : null };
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

// Baixa a certidão (comprovante OFICIAL em PDF) de uma comunicação pelo hash. API pública, sem chave:
//   GET /api/v1/comunicacao/{hash}/certidao  → application/pdf
// Devolve { bytes: Buffer, mime, sha256, tamanho }. Usa a mesma fila (naVez) das consultas, mas com prioridade e espera
// máxima (esperaMaxMs): quem pede está na tela, segurando uma conexão do banco.
export const MAX_CERTIDAO = 10 * 1024 * 1024; // certidão de verdade tem dezenas de KB; mais que isso não é certidão
export async function baixarCertidao(hash, { fetchFn = fetch, esperaMaxMs = 15000 } = {}) {
  const h = String(hash || '').trim();
  // só o alfabeto do hash do DJEN: com "." passava ".." e a URL virava /api/v1/certidao
  if (!/^[A-Za-z0-9_-]{1,200}$/.test(h)) throw new ErroDjen('Comunicação sem hash para a certidão.', { temporario: false });
  const { base } = cfg();
  const tempoLimite = Math.min(cfg().tempoLimite, 20000);
  return naVez(async () => {
    let resp;
    try {
      resp = await fetchFn(`${base}/api/v1/comunicacao/${encodeURIComponent(h)}/certidao`,
        { headers: { Accept: 'application/pdf' }, signal: AbortSignal.timeout(tempoLimite) });
    } catch (e) {
      throw new ErroDjen(`DJEN fora do ar ou lento (${e.name === 'TimeoutError' ? 'tempo esgotado' : e.message}).`);
    }
    if (resp.status === 429) throw new ErroDjen('DJEN pediu para esperar (limite de consultas).', { status: 429, temporario: true });
    if (resp.status === 404) throw new ErroDjen('O DJEN não tem certidão para esta comunicação.', { status: 404, temporario: false });
    if (!resp.ok) throw new ErroDjen(`DJEN com erro ao baixar a certidão (HTTP ${resp.status}).`, { status: resp.status, temporario: resp.status >= 500 });
    const buf = await lerComTeto(resp, MAX_CERTIDAO);
    // só aceitamos um PDF de verdade (o endpoint devolve application/pdf, %PDF-...): nunca arquivamos uma página de erro
    if (buf.length < 5 || buf.subarray(0, 5).toString('latin1') !== '%PDF-') {
      throw new ErroDjen('O DJEN não devolveu um PDF de certidão.', { temporario: true });
    }
    return { bytes: buf, mime: 'application/pdf', sha256: crypto.createHash('sha256').update(buf).digest('hex'), tamanho: buf.length };
  }, { prioridade: true, esperaMaxMs });
}

// Lê o corpo até `teto` bytes: confere o Content-Length antes e conta o que chega (o cabeçalho pode faltar ou mentir)
async function lerComTeto(resp, teto) {
  const grande = () => new ErroDjen('Arquivo da certidão grande demais: não foi arquivado.', { status: 413, temporario: false });
  const declarado = Number(resp.headers?.get?.('content-length'));
  if (Number.isFinite(declarado) && declarado > teto) { resp.body?.cancel?.().catch(() => {}); throw grande(); }
  if (!resp.body?.getReader) {
    const buf = Buffer.from(await resp.arrayBuffer());
    if (buf.length > teto) throw grande();
    return buf;
  }
  const leitor = resp.body.getReader();
  const partes = [];
  let total = 0;
  for (;;) {
    const { done, value } = await leitor.read();
    if (done) break;
    total += value.byteLength;
    if (total > teto) { leitor.cancel().catch(() => {}); throw grande(); }
    partes.push(value);
  }
  return Buffer.concat(partes, total);
}

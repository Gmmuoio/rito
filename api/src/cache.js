// Cache em memória seguro para multi-inquilino (RLS-safe), sem dependências externas.
// - Chave SEMPRE inclui conta_id + usuario_id + papel + visibilidade de processos + rota normalizada,
//   garantindo que nenhum dado vaze entre escritórios, papéis ou conjuntos distintos de processos liberados.
// - Só cacheia rotas sem escritores fora das rotas logadas (nesta fase: /api/ajustes; o Radar entra
//   quando houver invalidação centralizada para rotinas em segundo plano e escritas via GET).
// - Contador de geração por conta evita gravar dado velho se uma escrita ocorrer durante um GET em andamento.
// - Serializa o JSON e calcula ETag fraco (W/"...") uma única vez por gravação; suporta 304 no HIT e no MISS.
// - Supõe instância única do processo Node. Desligável com CACHE=0.
import crypto from 'node:crypto';

const MAX_ENTRADAS = 500;
const TTL_POR_ROTA_MS = new Map([
  ['/api/ajustes', 60_000],
]);

// Parâmetros de query aceitos por rota na chave (impede poluição do cache com ?x=1..500)
const PARAMS_POR_ROTA = new Map([
  ['/api/ajustes', []],
]);

// Map preserva ordem de inserção (LRU simples)
const entradas = new Map(); // chave -> { contaId, status, json, etag, expiraEm }
const geracoes = new Map(); // contaId -> número inteiro crescente a cada invalidação

export function cacheLigado() {
  return process.env.CACHE !== '0';
}

export function ttlDaRota(caminho) {
  return TTL_POR_ROTA_MS.get(caminho) || 0;
}

export function geracaoConta(contaId) {
  return geracoes.get(contaId) || 0;
}

export function normalizarRotaCache(caminho, searchParams = null) {
  const permitidos = PARAMS_POR_ROTA.get(caminho);
  if (!permitidos?.length || !searchParams) return caminho;
  const qs = new URLSearchParams();
  for (const nome of permitidos) {
    const val = searchParams.get(nome);
    if (val !== null && val !== '') qs.set(nome, val);
  }
  const s = qs.toString();
  return s ? `${caminho}?${s}` : caminho;
}

export function chaveCache(u, veTodos, caminho, searchParams = null) {
  const rota = normalizarRotaCache(caminho, searchParams);
  return `${u.conta_id}:${u.id}:${u.papel}:${veTodos ? '1' : '0'}:${rota}`;
}

export function gerarEtagDeTexto(json) {
  const hash = crypto.createHash('sha256').update(json).digest('base64url').slice(0, 16);
  return `W/"${hash}"`;
}

export function lerCache(chave, agora = Date.now()) {
  if (!cacheLigado()) return null;
  const item = entradas.get(chave);
  if (!item) return null;
  if (item.expiraEm <= agora) {
    entradas.delete(chave);
    return null;
  }
  // move para o fim (mais recente)
  entradas.delete(chave);
  entradas.set(chave, item);
  return item;
}

export function gravarCache(chave, { contaId, status, corpo, ttlMs, geracaoEsperada }, agora = Date.now()) {
  if (!cacheLigado() || ttlMs <= 0 || status !== 200) return null;
  const json = JSON.stringify(corpo);
  const etag = gerarEtagDeTexto(json);
  // Se uma escrita invalidou a conta enquanto o GET rodava, devolve a ETag mas não grava dado velho
  if (geracaoEsperada !== undefined && geracaoConta(contaId) !== geracaoEsperada) {
    return { etag, json, gravado: false };
  }
  if (entradas.has(chave)) entradas.delete(chave);
  entradas.set(chave, { contaId, status, json, etag, expiraEm: agora + ttlMs });
  while (entradas.size > MAX_ENTRADAS) {
    const maisAntiga = entradas.keys().next().value;
    entradas.delete(maisAntiga);
  }
  return { etag, json, gravado: true };
}

export function invalidarConta(contaId) {
  geracoes.set(contaId, geracaoConta(contaId) + 1);
  for (const [k, item] of entradas) {
    if (item.contaId === contaId) entradas.delete(k);
  }
}

export function limparCache() {
  entradas.clear();
  geracoes.clear();
}

export function tamanhoCache() {
  return entradas.size;
}

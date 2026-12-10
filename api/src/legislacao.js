// Rotas de legislação (Jurídico Open; ver legislacao-consultas.js e CREDITOS.md).
// As consultas rodam numa thread à parte (legislacao-trabalhador.js), uma por vez, com prazo: uma busca por termo
// muito comum não trava as outras rotas da API.
import { Worker } from 'node:worker_threads';
import { falha, texto, inteiro, opcao } from './http.js';
import { exigirJuridico } from './auth.js';

export { caminhoDoIndice, conferirIndice } from './legislacao-consultas.js';
import { PASTAS_TRIBUNAIS } from './legislacao-consultas.js';

const PRAZO_MS = 15000;
let trabalhador = null;
let proximo = 1;
const pendentes = new Map();

function iniciar() {
  const w = new Worker(new URL('./legislacao-trabalhador.js', import.meta.url));
  w.unref(); // não segura o processo aberto (testes, desligamento)
  w.on('message', ({ id, ok, valor, status, mensagem }) => {
    const p = pendentes.get(id); if (!p) return;
    pendentes.delete(id); clearTimeout(p.prazo);
    if (ok) p.resolve(valor); else p.reject(Object.assign(new Error(mensagem), { status }));
  });
  const morreu = (e) => {
    if (trabalhador === w) trabalhador = null;
    for (const [id, p] of pendentes) { clearTimeout(p.prazo); p.reject(Object.assign(new Error('A consulta de legislação caiu; tente de novo.'), { status: 503 })); pendentes.delete(id); }
    if (e) console.error('[legislacao] thread caiu:', e.message || e);
  };
  w.on('error', morreu);
  w.on('exit', () => morreu());
  return w;
}

function chamar(fn, args) {
  trabalhador ||= iniciar();
  const w = trabalhador;
  const id = proximo++;
  return new Promise((resolve, reject) => {
    const prazo = setTimeout(() => {
      // consulta presa: derruba a thread (a próxima chamada abre outra) e avisa
      pendentes.delete(id);
      reject(Object.assign(new Error('A busca demorou demais. Use palavras mais específicas.'), { status: 504 }));
      w.terminate();
    }, PRAZO_MS);
    pendentes.set(id, { resolve, reject, prazo });
    w.postMessage({ id, fn, args });
  });
}
const consultar = async (fn, args) => {
  try { return await chamar(fn, args); } catch (e) { falha(e.status || 500, e.message); }
};

export const statusLegislacao = () => chamar('status');

// para o "cérebro" (src/cerebro.js): consulta sem derrubar a análise. Sem o índice instalado, ou se a consulta
// falhar/demorar, devolve null e a análise segue só com as referências.
// a situação do índice fica guardada 5 min (antes, cada artigo e cada busca do cérebro perguntava antes: 2 idas à thread)
let semIndiceAte = 0;
let comIndiceAte = 0;
export async function consultarLegislacaoSeHouver(fn, args) {
  if (Date.now() < semIndiceAte) return null;
  try {
    if (Date.now() >= comIndiceAte) {
      const st = await chamar('status');
      if (!st?.disponivel) { semIndiceAte = Date.now() + 5 * 60000; return null; }
      comIndiceAte = Date.now() + 5 * 60000;
    }
    return await chamar(fn, args);
  } catch {
    return null;
  }
}
export async function fecharLegislacao() {
  if (!trabalhador) return;
  const w = trabalhador; trabalhador = null;
  await w.terminate();
}

// ---------- rotas ----------
const MAX_CONFERENCIA = 300_000; // caracteres da peça inteira
const MAX_BLOCOS = 5000;

// corpo { blocos: [{ texto, citacao }] } (citacao = citação longa, recuada) ou { texto } (a peça como texto corrido)
function blocosDaPeca(corpo) {
  let blocos;
  if (Array.isArray(corpo?.blocos)) {
    if (corpo.blocos.length > MAX_BLOCOS) falha(413, 'Peça grande demais para conferir de uma vez.');
    blocos = corpo.blocos.map((b) => {
      if (!b || typeof b !== 'object' || (b.texto !== undefined && typeof b.texto !== 'string')) falha(400, 'Cada bloco precisa de { texto, citacao }.');
      return { texto: b.texto ?? '', citacao: b.citacao === true };
    });
  } else if (typeof corpo?.texto === 'string') {
    blocos = corpo.texto.replace(/\r\n?/g, '\n').split(/\n{2,}/).map((t) => ({ texto: t, citacao: false }));
  } else falha(400, 'Envie { blocos } ou { texto } com o texto da peça.');
  const total = blocos.reduce((n, b) => n + b.texto.length, 0);
  if (!blocos.some((b) => b.texto.trim())) falha(400, 'A peça está vazia.');
  if (total > MAX_CONFERENCIA) falha(413, 'Peça grande demais para conferir de uma vez.');
  return blocos;
}

export async function rotasLegislacao(req, caminho, corpo, u, params) {
  if (!caminho.startsWith('/api/legislacao')) return null;
  exigirJuridico(u);

  // conferência das citações da peça (lê o texto enviado; não grava nada)
  if (caminho === '/api/legislacao/conferir' && req.method === 'POST') {
    const r = await consultar('conferir', { blocos: blocosDaPeca(corpo) });
    return [200, { ...r, acervo: await consultar('acervo'), aviso: 'A conferência diz se a norma, o artigo e a súmula existem e se o texto citado bate com o acervo. Se a citação sustenta o argumento, só a leitura diz.' }];
  }
  if (req.method !== 'GET') return null;

  if (caminho === '/api/legislacao/status') return [200, await statusLegislacao()];

  if (caminho === '/api/legislacao/busca') {
    const q = texto(params.get('q'), { campo: 'a busca', max: 300, obrigatorio: true });
    const limite = inteiro(params.get('limite') ?? 10, { campo: 'limite', min: 1, max: 50 });
    const pagina = inteiro(params.get('pagina') ?? 1, { campo: 'página', min: 1, max: 100 });
    const uf = params.get('uf') || null;
    if (uf && !/^[A-Za-z]{2}$/.test(uf)) falha(400, 'UF inválida.');
    const ano = params.get('ano') || null;
    if (ano && !/^\d{4}$/.test(ano)) falha(400, 'Ano inválido.');
    const tribunal = params.get('tribunal');
    if (tribunal && !PASTAS_TRIBUNAIS[tribunal]) falha(400, 'Tribunal inválido (stf, stj, tst, tnu, trf4 ou stm).');
    if (tribunal && params.get('escopo') !== 'jurisprudencia') falha(400, 'O filtro de tribunal vale só para escopo=jurisprudencia.');
    const r = await consultar('buscar', {
      q, uf, ano, limite, pagina,
      tipo: texto(params.get('tipo'), { campo: 'tipo', max: 80 }),
      caminho: tribunal ? PASTAS_TRIBUNAIS[tribunal] : texto(params.get('norma'), { campo: 'norma', max: 300 }),
      vigentes: params.get('vigentes') === '1',
      modo: opcao(params.get('modo'), ['todas', 'qualquer', 'frase'], { campo: 'modo', padrao: 'todas' }),
      escopo: opcao(params.get('escopo'), ['leis', 'jurisprudencia'], { campo: 'escopo', padrao: undefined }) || undefined,
    });
    return [200, { ...r, acervo: await consultar('acervo'), aviso: 'Confira a redação e a vigência na fonte oficial antes de usar.' }];
  }

  if (caminho === '/api/legislacao/artigo') {
    const norma = texto(params.get('norma'), { campo: 'a norma', max: 300, obrigatorio: true });
    const numero = texto(params.get('numero'), { campo: 'o número do artigo', max: 20, obrigatorio: true });
    const r = await consultar('artigo', { caminho: norma, numero });
    if (!r) falha(404, 'Artigo não encontrado nessa norma.');
    return [200, r];
  }
  return null;
}

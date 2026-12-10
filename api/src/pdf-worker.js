// Leitura de PDF (pdf.js) FORA da thread principal da API.
// Por quê: o pdf.js é síncrono em boa parte do trabalho; um PDF de 40 MB (ou malformado de propósito) travava o event
// loop da API inteira, sem limite de tempo nem de memória. Aqui cada PDF é lido num worker_thread com:
//   • teto de memória (resourceLimits): estourou, o worker morre sozinho e a API segue;
//   • tempo máximo: passou, o worker é terminado (terminate) e volta um erro claro;
//   • fila global pequena (PDF_WORKERS, padrão 2 ao mesmo tempo), com espera máxima na fila.
// O mesmo arquivo é a API (thread principal) e o corpo do worker (quando carregado como worker).
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';

export class ErroLeitura extends Error {}

const MAX_JUNTOS = Math.max(1, Number(process.env.PDF_WORKERS) || 2);
const TEMPO_PADRAO_MS = Number(process.env.PDF_TEMPO_MS) || 30000;
const MEMORIA_MB = Number(process.env.PDF_MEMORIA_MB) || 256;
const ESPERA_FILA_MS = 60000;

// ---------- thread principal: fila e execução com limites ----------
let ativos = 0;
const fila = [];
function liberar() {
  ativos--;
  const prox = fila.shift();
  if (prox) { clearTimeout(prox.timer); prox.comecar(); }
}
function vaga(esperaMs) {
  if (ativos < MAX_JUNTOS) { ativos++; return Promise.resolve(); }
  return new Promise((ok, erro) => {
    const item = { comecar: () => { ativos++; ok(); } };
    item.timer = setTimeout(() => {
      const i = fila.indexOf(item);
      if (i !== -1) fila.splice(i, 1);
      erro(new ErroLeitura('O servidor está lendo outros PDFs agora: tente de novo em instantes.'));
    }, esperaMs);
    item.timer.unref?.();
    fila.push(item);
  });
}

/**
 * Roda um script num worker com teto de memória e de tempo. `script` é URL de arquivo (ou código, com eval: true).
 * Devolve a 1ª mensagem do worker. Exportado (com _) para os testes simularem um worker que trava.
 */
export async function _executarEmWorker(script, { dados, transferir = [], tempoMs = TEMPO_PADRAO_MS, eval: ehCodigo = false, esperaMs = ESPERA_FILA_MS } = {}) {
  await vaga(esperaMs);
  try {
    return await new Promise((ok, erro) => {
      let fim = false;
      const w = new Worker(script, {
        eval: ehCodigo, workerData: dados, transferList: transferir,
        resourceLimits: { maxOldGenerationSizeMb: MEMORIA_MB, maxYoungGenerationSizeMb: 32 },
        stdout: true, stderr: true, // o que o pdf.js escreve no console não suja o log da API
      });
      const acabar = (f) => { if (fim) return; fim = true; clearTimeout(t); w.terminate().catch(() => {}); f(); };
      const t = setTimeout(() => acabar(() => erro(new ErroLeitura(`O PDF demorou mais de ${Math.round(tempoMs / 1000)} s para ser lido e a leitura foi interrompida.`))), tempoMs);
      w.once('message', (m) => acabar(() => ok(m)));
      w.once('error', (e) => acabar(() => erro(new ErroLeitura(e?.code === 'ERR_WORKER_OUT_OF_MEMORY'
        ? 'PDF pesado demais para ler no servidor (memória).' : 'PDF inválido ou corrompido.'))));
      w.once('exit', () => acabar(() => erro(new ErroLeitura('PDF inválido ou corrompido.'))));
    });
  } finally { liberar(); }
}

/** PDF → lista de páginas (texto), lida num worker. Sem texto em nenhuma página = documento escaneado. */
export async function lerPdfEmWorker(buf, { maxPaginas = 1500, tempoMs = TEMPO_PADRAO_MS } = {}) {
  // cópia própria: transferir o ArrayBuffer de um Buffer do pool do Node desligaria outros Buffers
  const copia = new Uint8Array(buf);
  const r = await _executarEmWorker(new URL(import.meta.url), { dados: { tipo: 'pdf', bytes: copia, maxPaginas }, transferir: [copia.buffer], tempoMs });
  if (r?.ok) return r.paginas;
  if (r?.erro === 'sem-leitor') throw new ErroLeitura('O leitor de PDF não está instalado neste servidor (rode npm install na pasta api).');
  throw new ErroLeitura(r?.erro === 'senha' ? 'PDF protegido por senha.' : 'PDF inválido ou corrompido.');
}

// ---------- dentro do worker ----------
async function extrair(bytes, maxPaginas) {
  let lib;
  try {
    lib = await import('pdfjs-dist/legacy/build/pdf.mjs');
  } catch {
    return { ok: false, erro: 'sem-leitor' };
  }
  const tarefa = lib.getDocument({
    data: bytes, isEvalSupported: false, disableFontFace: true, useSystemFonts: false, stopAtErrors: false, verbosity: 0,
  });
  let doc;
  try {
    doc = await tarefa.promise;
  } catch (e) {
    await tarefa.destroy().catch(() => {});
    return { ok: false, erro: /password/i.test(e?.name || e?.message || '') ? 'senha' : 'invalido' };
  }
  try {
    const paginas = [];
    const total = Math.min(doc.numPages, maxPaginas);
    for (let i = 1; i <= total; i++) {
      const p = await doc.getPage(i);
      const c = await p.getTextContent();
      // junta os pedaços; quebra de linha quando o pdf.js marca fim de linha (hasEOL) ou a altura muda
      let texto = '', y = null;
      for (const it of c.items) {
        if (!('str' in it)) continue;
        const yi = it.transform?.[5];
        if (y !== null && yi !== undefined && Math.abs(yi - y) > 2 && !texto.endsWith('\n')) texto += '\n';
        texto += it.str + (it.hasEOL ? '\n' : '');
        if (yi !== undefined) y = yi;
      }
      paginas.push(texto);
      p.cleanup();
    }
    return { ok: true, paginas };
  } catch {
    return { ok: false, erro: 'invalido' };
  } finally {
    await tarefa.destroy().catch(() => {});
  }
}

if (!isMainThread && workerData?.tipo === 'pdf') {
  parentPort.postMessage(await extrair(workerData.bytes, workerData.maxPaginas));
}

// Thread das consultas de legislação: o SQLite síncrono roda aqui, longe do laço de eventos da API.
import { parentPort } from 'node:worker_threads';
import { buscar, artigo, status, acervo, fecharIndice, conferirCitacoes } from './legislacao-consultas.js';

const FUNCOES = { buscar, artigo: ({ caminho, numero }) => artigo(caminho, numero), status, acervo, conferir: conferirCitacoes };

parentPort.on('message', ({ id, fn, args }) => {
  try {
    if (fn === 'fechar') { fecharIndice(); return parentPort.postMessage({ id, ok: true, valor: null }); }
    parentPort.postMessage({ id, ok: true, valor: FUNCOES[fn](args || {}) });
  } catch (e) {
    parentPort.postMessage({ id, ok: false, status: e.status || 500, mensagem: e.status ? e.message : 'Falha ao consultar a legislação.' });
    if (!e.status) console.error('[legislacao]', e);
  }
});

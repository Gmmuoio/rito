// Estado único das notificações: o sino e os números da barra lateral leem daqui.
// Limpar no sino zera a barra; abrir uma área pela barra marca como lidas as notificações dela.
import { useSyncExternalStore } from 'react';
import { notificacoesApi, type Notificacao } from './api';

interface Estado { itens: Notificacao[]; naoLidas: number; erro: string | null }
let estado: Estado = { itens: [], naoLidas: 0, erro: null };
const ouvintes = new Set<() => void>();
function definir(novo: Partial<Estado>) { estado = { ...estado, ...novo }; ouvintes.forEach((f) => f()); }

export async function carregarNotificacoes() {
  try {
    const r = await notificacoesApi.listar();
    definir({ itens: r.itens, naoLidas: r.nao_lidas, erro: null });
  } catch (e) {
    definir({ erro: e instanceof Error ? e.message : 'Não deu para carregar.' });
  }
}

/** marca como lidas (todas, ou só as que passam no filtro) e avisa o servidor */
export function marcarNotificacoes(filtro?: (n: Notificacao) => boolean) {
  const alvo = estado.itens.filter((n) => !n.lida && (!filtro || filtro(n)));
  if (!filtro && !estado.naoLidas) return;
  if (filtro && !alvo.length) return;
  const chaves = new Set(alvo.map((n) => n.chave));
  definir({
    itens: estado.itens.map((n) => (chaves.has(n.chave) ? { ...n, lida: true } : n)),
    naoLidas: filtro ? Math.max(0, estado.naoLidas - alvo.length) : 0,
  });
  notificacoesApi.marcar(filtro ? [...chaves] : undefined).catch(() => void carregarNotificacoes());
}

export function zerarNotificacoes() { definir({ itens: [], naoLidas: 0, erro: null }); }

export function useNotificacoes(): Estado {
  return useSyncExternalStore((f) => { ouvintes.add(f); return () => { ouvintes.delete(f); }; }, () => estado);
}

// cada área da barra lateral e as notificações que ela "contém"
const DO_PROCESSO = new Set(['prazo', 'intimacao', 'movimentacao', 'processo', 'novo_processo', 'compartilhado']);
export const notificacaoDaArea: Partial<Record<string, (n: Notificacao) => boolean>> = {
  radar: (n) => n.tipo !== 'whatsapp',
  whatsapp: (n) => n.tipo === 'whatsapp',
  processos: (n) => DO_PROCESSO.has(n.tipo),
};

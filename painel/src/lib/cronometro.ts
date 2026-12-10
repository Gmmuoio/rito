// Cronômetro de horas (#58): conta o tempo de uma atividade e, ao parar, abre o lançamento com a duração.
// Fica no localStorage, por usuário: sobrevive a recarregar a página e é o mesmo em todas as abas.
import { useCallback, useEffect, useState } from 'react';

export interface EstadoCronometro {
  /** quando começou o trecho atual (ms desde 1970); null = pausado */
  inicio: number | null;
  /** tempo já contado em trechos anteriores (pausas) */
  acumuladoMs: number;
}

const EVENTO = 'rito-cronometro';
const chave = (usuarioId: number) => `rito.horas.cronometro.${usuarioId}`;

function ler(usuarioId: number): EstadoCronometro | null {
  try {
    const v = JSON.parse(localStorage.getItem(chave(usuarioId)) || 'null');
    if (v && typeof v.acumuladoMs === 'number' && (v.inicio === null || typeof v.inicio === 'number')) return v;
  } catch {
    /* valor estragado: trata como parado */
  }
  return null;
}

function gravar(usuarioId: number, estado: EstadoCronometro | null) {
  if (estado) localStorage.setItem(chave(usuarioId), JSON.stringify(estado));
  else localStorage.removeItem(chave(usuarioId));
  window.dispatchEvent(new Event(EVENTO));
}

export const decorridoMs = (e: EstadoCronometro | null, agora = Date.now()) =>
  e ? e.acumuladoMs + (e.inicio ? Math.max(0, agora - e.inicio) : 0) : 0;

/** minutos para o lançamento: arredonda para o minuto mais próximo, no mínimo 1 */
export const minutosDoCronometro = (ms: number) => Math.max(1, Math.round(ms / 60000));

export function formatarRelogio(ms: number): string {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h}:${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

export function useCronometro(usuarioId: number) {
  const [estado, setEstado] = useState<EstadoCronometro | null>(() => ler(usuarioId));
  const [agora, setAgora] = useState(() => Date.now());

  useEffect(() => {
    const recarregar = () => setEstado(ler(usuarioId));
    recarregar();
    window.addEventListener(EVENTO, recarregar);
    window.addEventListener('storage', recarregar); // outras abas
    return () => {
      window.removeEventListener(EVENTO, recarregar);
      window.removeEventListener('storage', recarregar);
    };
  }, [usuarioId]);

  const rodando = !!estado?.inicio;
  useEffect(() => {
    if (!rodando) return;
    setAgora(Date.now());
    const t = setInterval(() => setAgora(Date.now()), 1000);
    return () => clearInterval(t);
  }, [rodando]);

  const iniciar = useCallback(() => gravar(usuarioId, { inicio: Date.now(), acumuladoMs: 0 }), [usuarioId]);
  const pausar = useCallback(() => {
    const e = ler(usuarioId);
    if (e?.inicio) gravar(usuarioId, { inicio: null, acumuladoMs: decorridoMs(e) });
  }, [usuarioId]);
  const retomar = useCallback(() => {
    const e = ler(usuarioId);
    if (e && !e.inicio) gravar(usuarioId, { ...e, inicio: Date.now() });
  }, [usuarioId]);
  const zerar = useCallback(() => gravar(usuarioId, null), [usuarioId]);

  return { ativo: !!estado, rodando, ms: decorridoMs(estado, agora), iniciar, pausar, retomar, zerar };
}

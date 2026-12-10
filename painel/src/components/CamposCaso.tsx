// Cliente → Caso → Processo encadeados (#58), usado no lançamento de horas e de despesas.
// O cliente vem do caso já escolhido (lembrado, atalho ou cópia); caso que não está mais ativo é esquecido.
import { useEffect, useMemo, useState } from 'react';
import { horasApi, type CasoParaLancar } from '../lib/api-faturamento';

const INPUT = 'w-full rounded-xl border border-black/[0.08] bg-white px-3 py-2 text-sm focus:outline-none focus:border-[#e07a5f] disabled:bg-[#f6f5f2] disabled:text-neutral-400';
const ROTULO = 'block space-y-1 text-[11px] font-medium text-neutral-600';

export function CamposCaso({
  casos,
  casoId,
  processoId,
  onCaso,
  onProcesso,
  autoFocus,
}: {
  casos: CasoParaLancar[];
  casoId: string;
  processoId: string;
  onCaso: (id: string) => void;
  onProcesso: (id: string) => void;
  autoFocus?: boolean;
}) {
  const [clienteId, setClienteId] = useState('');
  const [processos, setProcessos] = useState<Array<{ id: number; numero_cnj: string }>>([]);

  const clientes = useMemo(() => {
    const m = new Map<number, string>();
    for (const c of casos) m.set(c.cliente_id, c.cliente_nome);
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1], 'pt-BR'));
  }, [casos]);
  const casosDoCliente = casos.filter((c) => String(c.cliente_id) === clienteId);

  useEffect(() => {
    if (!casos.length || clienteId) return;
    const c = casos.find((k) => String(k.id) === casoId);
    if (c) setClienteId(String(c.cliente_id));
    else if (casoId) onCaso('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [casos]);

  useEffect(() => {
    if (!casoId) {
      setProcessos([]);
      return;
    }
    horasApi.processosDoCaso(Number(casoId)).then((r) => setProcessos(r.processos)).catch(() => setProcessos([]));
  }, [casoId]);

  function escolherCliente(id: string) {
    setClienteId(id);
    onProcesso('');
    const lista = casos.filter((c) => String(c.cliente_id) === id);
    onCaso(lista.length === 1 ? String(lista[0].id) : '');
  }

  return (
    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
      <label className={ROTULO}>
        <span>Cliente</span>
        <select value={clienteId} onChange={(e) => escolherCliente(e.target.value)} className={INPUT} required autoFocus={autoFocus}>
          <option value="">Escolha o cliente…</option>
          {clientes.map(([id, nome]) => (
            <option key={id} value={id}>{nome}</option>
          ))}
        </select>
      </label>
      <label className={ROTULO}>
        <span>Caso</span>
        <select value={casoId} onChange={(e) => { onCaso(e.target.value); onProcesso(''); }} className={INPUT} required disabled={!clienteId}>
          <option value="">{clienteId ? (casosDoCliente.length ? 'Escolha o caso…' : 'Cliente sem casos ativos') : 'Escolha o cliente antes'}</option>
          {casosDoCliente.map((c) => (
            <option key={c.id} value={c.id}>{c.codigo ? `${c.codigo} · ` : ''}{c.titulo}</option>
          ))}
        </select>
      </label>
      <label className={ROTULO}>
        <span>Processo (opcional)</span>
        <select value={processoId} onChange={(e) => onProcesso(e.target.value)} className={INPUT} disabled={!processos.length}>
          <option value="">{!casoId ? '—' : processos.length ? 'Sem processo específico' : 'Caso sem processos'}</option>
          {processos.map((p) => (
            <option key={p.id} value={p.id}>{p.numero_cnj}</option>
          ))}
        </select>
      </label>
    </div>
  );
}

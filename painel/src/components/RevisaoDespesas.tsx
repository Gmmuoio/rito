// Faturamento → Revisão → Despesas (#58): fila das despesas em aberto por caso; aprovar, glosar (com motivo),
// aprovar em lote e reabrir revisadas. Mesmas regras das horas: a API decide quem revisa o quê.
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Check, CheckCheck, Paperclip, RotateCcw, X } from 'lucide-react';
import { ErroApi, arquivosApi, type SessaoRito } from '../lib/api';
import { despesasApi, formatarReais, type Despesa } from '../lib/api-faturamento';
import { formatarDataCurta, hojeIso, somarDiasIso } from '../lib/format';

const CARTAO = 'rounded-[26px] border border-black/[0.06] bg-white p-5 space-y-4';

interface Props {
  sessao: SessaoRito;
  onAbrirCaso: (id: number) => void;
  onAviso: (m: string) => void;
  onErro: (m: string) => void;
}

export function RevisaoDespesas({ sessao, onAbrirCaso, onAviso, onErro }: Props) {
  const [modo, setModo] = useState<'fila' | 'revisadas'>('fila');
  const [lista, setLista] = useState<Despesa[] | null>(null);
  const [selecionados, setSelecionados] = useState<Set<number>>(new Set());
  const [glosando, setGlosando] = useState<Despesa | null>(null);
  const ehDono = sessao.usuario.papel === 'dono';
  const erro = (e: unknown, padrao: string) => onErro(e instanceof ErroApi ? e.message : padrao);

  async function carregar() {
    setLista(null);
    setSelecionados(new Set());
    try {
      const r = modo === 'fila' ? await despesasApi.listar({ situacao: 'aberto' }) : await despesasApi.listar({ de: somarDiasIso(hojeIso(), -60) });
      setLista(r.despesas.filter((d) =>
        modo === 'fila' ? ehDono || d.usuario_id !== sessao.usuario.id : ['aprovado', 'glosado'].includes(d.situacao) && !d.fatura_id,
      ));
    } catch (e) {
      setLista([]);
      erro(e, 'Erro ao carregar as despesas.');
    }
  }
  useEffect(() => {
    void carregar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modo]);

  const grupos = useMemo(() => {
    const m = new Map<number, { titulo: string; cliente: string; itens: Despesa[] }>();
    for (const d of lista || []) {
      const g = m.get(d.caso_id) || { titulo: d.caso_titulo, cliente: d.cliente_nome, itens: [] };
      g.itens.push(d);
      m.set(d.caso_id, g);
    }
    return [...m.entries()];
  }, [lista]);

  async function executar(fn: () => Promise<unknown>, msg: string) {
    try {
      await fn();
      onAviso(msg);
      await carregar();
    } catch (e) {
      erro(e, 'Não foi possível concluir.');
    }
  }
  const alternar = (id: number) => {
    const s = new Set(selecionados);
    if (s.has(id)) s.delete(id);
    else s.add(id);
    setSelecionados(s);
  };

  return (
    <div className={CARTAO}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-1.5">
          {(['fila', 'revisadas'] as const).map((m) => (
            <button key={m} type="button" onClick={() => setModo(m)} className={`rounded-full px-3.5 py-1.5 text-xs font-medium cursor-pointer ${modo === m ? 'bg-[#1c2026] text-white' : 'text-neutral-600 hover:bg-[#f6f5f2]'}`}>
              {m === 'fila' ? `Para revisar${lista && modo === 'fila' ? ` (${lista.length})` : ''}` : 'Revisadas (60 dias)'}
            </button>
          ))}
        </div>
        {modo === 'fila' && selecionados.size > 0 && (
          <button type="button" onClick={() => void executar(() => despesasApi.aprovarLote([...selecionados]), `${selecionados.size} despesa(s) aprovada(s).`)} className="inline-flex items-center gap-1.5 rounded-full bg-[#e07a5f] hover:bg-[#c46247] text-white px-4 py-2 text-xs font-medium cursor-pointer">
            <CheckCheck className="w-3.5 h-3.5" /> Aprovar {selecionados.size} selecionada(s)
          </button>
        )}
      </div>

      {lista === null ? (
        <div className="text-xs text-neutral-400 py-6 text-center">Carregando…</div>
      ) : grupos.length === 0 ? (
        <div className="text-xs text-neutral-400 py-8 text-center">{modo === 'fila' ? 'Nenhuma despesa para revisar agora.' : 'Nenhuma despesa revisada nos últimos 60 dias ainda sem fatura.'}</div>
      ) : (
        <div className="space-y-4">
          {grupos.map(([casoId, g]) => {
            const ids = g.itens.map((d) => d.id);
            const todos = ids.every((id) => selecionados.has(id));
            return (
              <div key={casoId}>
                <div className="flex items-center justify-between px-1 pb-1.5 text-[11px]">
                  <button type="button" onClick={() => onAbrirCaso(casoId)} className="font-medium text-[#1c2026] hover:underline cursor-pointer">{g.cliente} · {g.titulo}</button>
                  <span className="flex items-center gap-3 text-neutral-500 tabular-nums">
                    {formatarReais(g.itens.reduce((s, d) => s + d.valor_centavos, 0))}
                    {modo === 'fila' && (
                      <label className="flex items-center gap-1 cursor-pointer">
                        <input type="checkbox" checked={todos} onChange={() => { const s = new Set(selecionados); ids.forEach((id) => (todos ? s.delete(id) : s.add(id))); setSelecionados(s); }} /> todas
                      </label>
                    )}
                  </span>
                </div>
                <div className="divide-y divide-black/[0.05] rounded-2xl border border-black/[0.06]">
                  {g.itens.map((d) => (
                    <div key={d.id} className="flex flex-wrap md:flex-nowrap items-start gap-3 px-4 py-3">
                      {modo === 'fila' && <input type="checkbox" checked={selecionados.has(d.id)} onChange={() => alternar(d.id)} className="mt-1" aria-label="Selecionar despesa" />}
                      <div className="w-24 shrink-0 text-sm font-semibold tabular-nums">{formatarReais(d.valor_centavos)}</div>
                      <div className="flex-1 min-w-0">
                        <div className="text-xs text-neutral-500">
                          {d.usuario_nome} · {formatarDataCurta(d.data)}{d.numero_cnj ? ` · ${d.numero_cnj}` : ''}
                          {d.reembolsavel ? ' · cobrar do cliente' : ' · não cobra do cliente'}
                          {d.pago_por === 'profissional' ? ' · pago pelo profissional' : ''}
                        </div>
                        <div className="text-sm text-[#1c2026] break-words">
                          {d.tipo_despesa_nome && <span className="mr-1.5 inline-block rounded-md bg-[#f6f5f2] px-1.5 py-0.5 text-[10px] font-medium text-neutral-600 align-middle">{d.tipo_despesa_nome}</span>}
                          {d.descricao}
                        </div>
                        {d.comprovante_id ? (
                          <a href={arquivosApi.urlDownload(d.comprovante_id)} target="_blank" rel="noreferrer" className="mt-0.5 inline-flex items-center gap-1 text-[11px] text-neutral-500 hover:text-[#c46247]"><Paperclip className="w-3 h-3" /> {d.comprovante_nome || 'comprovante'}</a>
                        ) : (
                          <div className="text-[11px] text-neutral-400">sem comprovante</div>
                        )}
                        {d.revisao_motivo && <div className="text-[11px] text-neutral-500">Motivo: {d.revisao_motivo}</div>}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {modo === 'fila' ? (
                          <>
                            <button type="button" onClick={() => void executar(() => despesasApi.aprovar(d.id), 'Despesa aprovada.')} className="inline-flex items-center gap-1 rounded-full bg-[#dff2ea] text-[#174f3d] px-3 py-1.5 text-[11px] font-medium cursor-pointer"><Check className="w-3 h-3" /> Aprovar</button>
                            <button type="button" onClick={() => setGlosando(d)} className="inline-flex items-center gap-1 rounded-full border border-red-200 text-red-700 px-3 py-1.5 text-[11px] cursor-pointer"><X className="w-3 h-3" /> Glosar</button>
                          </>
                        ) : (
                          <>
                            <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${d.situacao === 'glosado' ? 'bg-red-50 text-red-700' : 'bg-[#dff2ea] text-[#174f3d]'}`}>{d.situacao === 'glosado' ? 'Glosada' : 'Aprovada'}</span>
                            <button type="button" onClick={() => void executar(() => despesasApi.reabrir(d.id), 'Despesa reaberta.')} className="inline-flex items-center gap-1 rounded-full border border-black/[0.08] px-3 py-1.5 text-[11px] cursor-pointer"><RotateCcw className="w-3 h-3" /> Reabrir</button>
                          </>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {glosando && (
        <ModalGlosa
          d={glosando}
          onFechar={() => setGlosando(null)}
          onConfirmar={async (motivo) => {
            const d = glosando;
            setGlosando(null);
            await executar(() => despesasApi.glosar(d.id, motivo), 'Despesa glosada.');
          }}
        />
      )}
    </div>
  );
}

function ModalGlosa({ d, onFechar, onConfirmar }: { d: Despesa; onFechar: () => void; onConfirmar: (motivo: string) => Promise<void> }) {
  const [motivo, setMotivo] = useState('');
  function enviar(e: FormEvent) {
    e.preventDefault();
    if (motivo.trim()) void onConfirmar(motivo.trim());
  }
  return (
    <div className="fixed inset-0 z-40 bg-black/30 flex items-center justify-center p-4" onClick={onFechar}>
      <form onSubmit={enviar} onClick={(e) => e.stopPropagation()} className="w-full max-w-md rounded-[26px] bg-white p-6 space-y-3 shadow-xl">
        <div className="text-sm font-semibold">Glosar despesa</div>
        <div className="text-xs text-neutral-500">{d.usuario_nome} · {formatarReais(d.valor_centavos)} · {d.descricao}</div>
        <p className="text-xs text-neutral-600">Glosada, a despesa não vai para a fatura do cliente nem é reembolsada ao profissional.</p>
        <label className="block text-xs text-neutral-600 space-y-1">
          <span>Motivo (vai para o histórico e aparece para quem lançou)</span>
          <textarea value={motivo} onChange={(e) => setMotivo(e.target.value)} rows={2} maxLength={500} className="w-full rounded-xl border border-black/[0.08] bg-white px-3 py-2 text-sm focus:outline-none focus:border-[#e07a5f]" autoFocus />
        </label>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onFechar} className="rounded-full px-4 py-2 text-xs text-neutral-600 hover:bg-[#f6f5f2] cursor-pointer">Cancelar</button>
          <button type="submit" disabled={!motivo.trim()} className="rounded-full bg-red-700 px-4 py-2 text-xs font-medium text-white disabled:opacity-40 cursor-pointer">Glosar</button>
        </div>
      </form>
    </div>
  );
}

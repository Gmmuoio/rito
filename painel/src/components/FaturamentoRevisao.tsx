// Faturamento → Revisão (#58): fila de horas em aberto por caso; aprovar, ajustar (com motivo), glosar (com motivo),
// aprovar em lote e reabrir revisadas. A API decide quem revisa o quê (ninguém revisa as próprias, salvo o dono).
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Check, CheckCheck, RotateCcw, Scissors, X } from 'lucide-react';
import { ErroApi, type SessaoRito } from '../lib/api';
import {
  arredondarMinutos,
  formatarDuracao,
  formatarReais,
  horasApi,
  lerDuracao,
  type Apontamento,
} from '../lib/api-faturamento';
import { formatarDataCurta, hojeIso, somarDiasIso } from '../lib/format';

const CARTAO = 'rounded-[26px] border border-black/[0.06] bg-white p-5 space-y-4';
const INPUT = 'w-full rounded-xl border border-black/[0.08] bg-white px-3 py-2 text-sm focus:outline-none focus:border-[#e07a5f]';

interface Props {
  sessao: SessaoRito;
  onAbrirCaso: (id: number) => void;
  onAviso: (m: string) => void;
  onErro: (m: string) => void;
}

type Acao = { tipo: 'ajustar' | 'glosar'; a: Apontamento } | null;

export function FaturamentoRevisao({ sessao, onAbrirCaso, onAviso, onErro }: Props) {
  const [modo, setModo] = useState<'fila' | 'revisadas'>('fila');
  const [lista, setLista] = useState<Apontamento[] | null>(null);
  const [selecionados, setSelecionados] = useState<Set<number>>(new Set());
  const [acao, setAcao] = useState<Acao>(null);
  const [unidade, setUnidade] = useState(1);
  const ehDono = sessao.usuario.papel === 'dono';
  const erro = (e: unknown, padrao: string) => onErro(e instanceof ErroApi ? e.message : padrao);

  async function carregar() {
    setLista(null);
    setSelecionados(new Set());
    try {
      const r =
        modo === 'fila'
          ? await horasApi.listar({ situacao: 'aberto' })
          : await horasApi.listar({ de: somarDiasIso(hojeIso(), -60) });
      // fila: só o que esta pessoa pode revisar (as próprias ficam de fora, salvo o dono)
      const visiveis = r.apontamentos.filter((a) =>
        modo === 'fila' ? ehDono || a.usuario_id !== sessao.usuario.id : ['aprovado', 'glosado'].includes(a.situacao) && !a.fatura_id,
      );
      setLista(visiveis);
    } catch (e) {
      setLista([]);
      erro(e, 'Erro ao carregar as horas.');
    }
  }
  useEffect(() => {
    void carregar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modo]);
  useEffect(() => {
    horasApi.config().then((r) => setUnidade(r.config.unidade_minutos)).catch(() => {});
  }, []);

  const grupos = useMemo(() => {
    const m = new Map<number, { titulo: string; cliente: string; itens: Apontamento[] }>();
    for (const a of lista || []) {
      const g = m.get(a.caso_id) || { titulo: a.caso_titulo, cliente: a.cliente_nome, itens: [] };
      g.itens.push(a);
      m.set(a.caso_id, g);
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
          <button type="button" onClick={() => void executar(() => horasApi.aprovarLote([...selecionados]), `${selecionados.size} lançamento(s) aprovados.`)} className="inline-flex items-center gap-1.5 rounded-full bg-[#e07a5f] hover:bg-[#c46247] text-white px-4 py-2 text-xs font-medium cursor-pointer">
            <CheckCheck className="w-3.5 h-3.5" /> Aprovar {selecionados.size} selecionado(s)
          </button>
        )}
      </div>

      {lista === null ? (
        <div className="text-xs text-neutral-400 py-6 text-center">Carregando…</div>
      ) : grupos.length === 0 ? (
        <div className="text-xs text-neutral-400 py-8 text-center">{modo === 'fila' ? 'Nada para revisar agora.' : 'Nenhuma hora revisada nos últimos 60 dias ainda sem fatura.'}</div>
      ) : (
        <div className="space-y-4">
          {grupos.map(([casoId, g]) => {
            const ids = g.itens.map((a) => a.id);
            const todos = ids.every((id) => selecionados.has(id));
            return (
              <div key={casoId}>
                <div className="flex items-center justify-between px-1 pb-1.5 text-[11px]">
                  <button type="button" onClick={() => onAbrirCaso(casoId)} className="font-medium text-[#1c2026] hover:underline cursor-pointer">{g.cliente} · {g.titulo}</button>
                  <span className="flex items-center gap-3 text-neutral-500 tabular-nums">
                    {formatarDuracao(g.itens.reduce((s, a) => s + a.minutos, 0))}
                    {modo === 'fila' && (
                      <label className="flex items-center gap-1 cursor-pointer">
                        <input type="checkbox" checked={todos} onChange={() => { const s = new Set(selecionados); ids.forEach((id) => (todos ? s.delete(id) : s.add(id))); setSelecionados(s); }} /> todos
                      </label>
                    )}
                  </span>
                </div>
                <div className="divide-y divide-black/[0.05] rounded-2xl border border-black/[0.06]">
                  {g.itens.map((a) => (
                    <div key={a.id} className="flex flex-wrap md:flex-nowrap items-start gap-3 px-4 py-3">
                      {modo === 'fila' && <input type="checkbox" checked={selecionados.has(a.id)} onChange={() => alternar(a.id)} className="mt-1" aria-label="Selecionar lançamento" />}
                      <div className="w-14 shrink-0 text-sm font-semibold tabular-nums">
                        {formatarDuracao(a.minutos)}
                        {a.minutos_cobrados !== a.minutos && <div className="text-[10px] font-normal text-neutral-500">cobra {formatarDuracao(a.minutos_cobrados)}</div>}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="text-xs text-neutral-500">
                          {a.usuario_nome} · {formatarDataCurta(a.data)}{a.numero_cnj ? ` · ${a.numero_cnj}` : ''}{a.faturavel ? '' : ' · não faturável'}
                          {a.valor_hora_centavos !== undefined && a.faturavel && (a.valor_hora_centavos == null ? <span className="text-red-700"> · sem valor da hora</span> : ` · ${formatarReais(a.valor_hora_centavos)}/h`)}
                        </div>
                        <div className="text-sm text-[#1c2026] break-words">{a.descricao}</div>
                        {a.revisao_motivo && <div className="text-[11px] text-neutral-500">Motivo: {a.revisao_motivo}</div>}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {modo === 'fila' ? (
                          <>
                            <button type="button" onClick={() => void executar(() => horasApi.aprovar(a.id), 'Aprovado.')} className="inline-flex items-center gap-1 rounded-full bg-[#dff2ea] text-[#174f3d] px-3 py-1.5 text-[11px] font-medium cursor-pointer"><Check className="w-3 h-3" /> Aprovar</button>
                            <button type="button" onClick={() => setAcao({ tipo: 'ajustar', a })} className="inline-flex items-center gap-1 rounded-full border border-black/[0.08] px-3 py-1.5 text-[11px] cursor-pointer"><Scissors className="w-3 h-3" /> Ajustar</button>
                            <button type="button" onClick={() => setAcao({ tipo: 'glosar', a })} className="inline-flex items-center gap-1 rounded-full border border-red-200 text-red-700 px-3 py-1.5 text-[11px] cursor-pointer"><X className="w-3 h-3" /> Glosar</button>
                          </>
                        ) : (
                          <>
                            <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${a.situacao === 'glosado' ? 'bg-red-50 text-red-700' : 'bg-[#dff2ea] text-[#174f3d]'}`}>{a.situacao === 'glosado' ? 'Glosado' : a.minutos_cobrados !== a.minutos ? 'Ajustado' : 'Aprovado'}</span>
                            <button type="button" onClick={() => void executar(() => horasApi.reabrir(a.id), 'Lançamento reaberto.')} className="inline-flex items-center gap-1 rounded-full border border-black/[0.08] px-3 py-1.5 text-[11px] cursor-pointer"><RotateCcw className="w-3 h-3" /> Reabrir</button>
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

      {acao && (
        <ModalRevisao
          acao={acao}
          unidade={unidade}
          onFechar={() => setAcao(null)}
          onConfirmar={async (minutos, motivo) => {
            const { tipo, a } = acao;
            setAcao(null);
            await executar(
              () => (tipo === 'glosar' ? horasApi.glosar(a.id, motivo) : horasApi.aprovar(a.id, { minutos_faturados: minutos, motivo })),
              tipo === 'glosar' ? 'Lançamento glosado.' : 'Aprovado com ajuste.',
            );
          }}
        />
      )}
    </div>
  );
}

function ModalRevisao({
  acao,
  unidade,
  onFechar,
  onConfirmar,
}: {
  acao: NonNullable<Acao>;
  unidade: number;
  onFechar: () => void;
  onConfirmar: (minutos: number | null, motivo: string) => Promise<void>;
}) {
  const { tipo, a } = acao;
  const [duracao, setDuracao] = useState(`${Math.floor(a.minutos / 60)}:${String(a.minutos % 60).padStart(2, '0')}`);
  const [motivo, setMotivo] = useState('');
  const lido = lerDuracao(duracao);
  const minutos = lido === null ? null : Math.min(a.minutos, arredondarMinutos(lido, unidade));
  const valido = motivo.trim().length > 0 && (tipo === 'glosar' || (minutos !== null && minutos >= 0));

  function enviar(e: FormEvent) {
    e.preventDefault();
    if (valido) void onConfirmar(tipo === 'ajustar' ? minutos : null, motivo.trim());
  }

  return (
    <div className="fixed inset-0 z-40 bg-black/30 flex items-center justify-center p-4" onClick={onFechar}>
      <form onSubmit={enviar} onClick={(e) => e.stopPropagation()} className="w-full max-w-md rounded-[26px] bg-white p-6 space-y-3 shadow-xl">
        <div className="text-sm font-semibold">{tipo === 'glosar' ? 'Glosar lançamento' : 'Aprovar com ajuste'}</div>
        <div className="text-xs text-neutral-500">{a.usuario_nome} · {formatarDuracao(a.minutos)} · {a.descricao}</div>
        {tipo === 'ajustar' && (
          <label className="block text-xs text-neutral-600 space-y-1">
            <span>Tempo a cobrar (até {formatarDuracao(a.minutos)})</span>
            <input value={duracao} onChange={(e) => setDuracao(e.target.value)} className={INPUT} autoFocus />
            {minutos !== null && <span className="text-[11px] text-neutral-500">Cobra {formatarDuracao(minutos)}{lido !== null && lido > a.minutos ? ' (não pode passar do lançado)' : ''}</span>}
          </label>
        )}
        <label className="block text-xs text-neutral-600 space-y-1">
          <span>Motivo (vai para o histórico e aparece para quem lançou)</span>
          <textarea value={motivo} onChange={(e) => setMotivo(e.target.value)} rows={2} maxLength={500} className={INPUT} autoFocus={tipo === 'glosar'} />
        </label>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onFechar} className="rounded-full px-4 py-2 text-xs text-neutral-600 hover:bg-[#f6f5f2] cursor-pointer">Cancelar</button>
          <button type="submit" disabled={!valido} className={`rounded-full px-4 py-2 text-xs font-medium text-white disabled:opacity-40 cursor-pointer ${tipo === 'glosar' ? 'bg-red-700' : 'bg-[#1c2026]'}`}>
            {tipo === 'glosar' ? 'Glosar' : 'Aprovar com ajuste'}
          </button>
        </div>
      </form>
    </div>
  );
}

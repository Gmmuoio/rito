import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  Calendar as CalendarIcon,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  History,
  Plus,
  RotateCcw,
  Sparkles,
  X,
} from 'lucide-react';
import {
  clientesApi,
  ErroApi,
  prazosApi,
  processosApi,
  type Cliente,
  type HistoricoPrazo,
  type Prazo,
  type ProcessoResumo,
  type SessaoRito,
} from '../lib/api';
import {
  diffDiasIso,
  formatarDataCurta,
  formatarDataDiaMes,
  formatarRelativoPrazo,
  gradeCalendarioMes,
  hojeIso,
  iniciais,
  somarDiasIso,
  tomAvatar,
} from '../lib/format';

import { Kpi, Migalha, Paginado, Topo } from '../ui/kit';
interface Props {
  sessao: SessaoRito;
  buscaGlobal: string;
  onAtualizarResumo?: () => void;
}

const MESES_PT = [
  'Janeiro',
  'Fevereiro',
  'Março',
  'Abril',
  'Maio',
  'Junho',
  'Julho',
  'Agosto',
  'Setembro',
  'Outubro',
  'Novembro',
  'Dezembro',
];
const DIAS_SEMANA_CURTO = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

function estiloCartaoPrazo(p: Prazo): { card: string; badge: string } {
  if (p.situacao === 'cumprido') {
    return {
      card: 'bg-[#dff2ea] border-[#bde3d3] text-[#174f3d]',
      badge: 'bg-emerald-600/15 text-emerald-800',
    };
  }
  if (p.situacao === 'perdido') {
    return {
      card: 'bg-red-100/80 border-red-200 text-red-900',
      badge: 'bg-red-600/15 text-red-800',
    };
  }
  const diff = diffDiasIso(p.vencimento);
  if (diff <= 0) {
    return {
      card: 'bg-[#f3f1ec] border-black/10 text-[#7c2916]',
      badge: 'bg-[#1c2026]/20 text-[#9a3412]',
    };
  }
  if (diff <= 2) {
    return {
      card: 'bg-[#fef0d7] border-[#f6d49b] text-[#78480a]',
      badge: 'bg-amber-600/15 text-amber-800',
    };
  }
  return {
    card: 'bg-[var(--r-sup-3)] border-[var(--r-borda-forte)] text-[var(--r-tinta)]',
    badge: 'bg-blue-600/15 text-blue-800',
  };
}

export function PaginaPrazos({ sessao, buscaGlobal, onAtualizarResumo, embutida }: Props & { embutida?: boolean }) {
  const hoje = hojeIso();
  const [anoMes, setAnoMes] = useState<{ ano: number; mes: number }>(() => {
    const [y, m] = hoje.split('-').map(Number);
    return { ano: y, mes: m - 1 };
  });
  const [visao, setVisao] = useState<'mes' | 'semana' | 'lista'>('mes');
  const [filtros, setFiltros] = useState({ abertos: true, cumpridos: true, perdidos: true });
  const [prazos, setPrazos] = useState<Prazo[]>([]);
  const [processos, setProcessos] = useState<ProcessoResumo[]>([]);
  const [clientes, setClientes] = useState<Cliente[]>([]);
  const [selecionadoId, setSelecionadoId] = useState<number | null>(null);
  const [historico, setHistorico] = useState<HistoricoPrazo[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);

  // Modal de criação
  const [modalNovo, setModalNovo] = useState(false);
  const [descricao, setDescricao] = useState('');
  const [processoId, setProcessoId] = useState('');
  const [clienteId, setClienteId] = useState('');
  const [modoData, setModoData] = useState<'fixa' | 'calcular'>('fixa');
  const [vencimento, setVencimento] = useState(() => somarDiasIso(hoje, 1));
  const [inicioCalc, setInicioCalc] = useState(hoje);
  const [diasCalc, setDiasCalc] = useState('15');
  const [diasUteis, setDiasUteis] = useState(true);
  const [previaCalc, setPreviaCalc] = useState<{ vencimento: string; observacao: string } | null>(null);
  const [erroModal, setErroModal] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  // Adiamento inline no painel lateral
  const [adiando, setAdiando] = useState(false);
  const [novoVenc, setNovoVenc] = useState('');
  const [motivoAdiar, setMotivoAdiar] = useState('');

  async function carregar() {
    setCarregando(true);
    setErro(null);
    try {
      const [pz, pr, cl] = await Promise.all([
        prazosApi.listar('todos', undefined, { porEquipe: true }),
        processosApi.listar().catch(() => ({ processos: [] })),
        clientesApi.listar().catch(() => ({ clientes: [] })),
      ]);
      setPrazos(pz.prazos);
      setProcessos(pr.processos);
      setClientes(cl.clientes);
      if (pz.prazos.length > 0 && selecionadoId === null) {
        const primeiroAberto = pz.prazos.find((x) => x.situacao === 'aberto') ?? pz.prazos[0];
        setSelecionadoId(primeiroAberto.id);
      }
      onAtualizarResumo?.();
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao carregar prazos.');
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => {
    void carregar();
  }, []);

  const selecionado = useMemo(
    () => prazos.find((p) => p.id === selecionadoId) ?? null,
    [prazos, selecionadoId],
  );

  useEffect(() => {
    if (!selecionadoId) {
      setHistorico([]);
      return;
    }
    prazosApi
      .historico(selecionadoId)
      .then((r) => setHistorico(r.historico))
      .catch(() => setHistorico([]));
  }, [selecionadoId]);

  const filtrados = useMemo(() => {
    const q = buscaGlobal.trim().toLowerCase();
    return prazos.filter((p) => {
      if (p.situacao === 'aberto' && !filtros.abertos) return false;
      if (p.situacao === 'cumprido' && !filtros.cumpridos) return false;
      if (p.situacao === 'perdido' && !filtros.perdidos) return false;
      if (!q) return true;
      return (
        p.descricao.toLowerCase().includes(q) ||
        (p.numero_cnj || '').toLowerCase().includes(q) ||
        (p.cliente_nome || '').toLowerCase().includes(q)
      );
    });
  }, [prazos, filtros, buscaGlobal]);

  const metricas = useMemo(() => {
    const abertos = prazos.filter((p) => p.situacao === 'aberto');
    const urgentes = abertos.filter((p) => diffDiasIso(p.vencimento) >= 0 && diffDiasIso(p.vencimento) <= 1);
    const atrasados = abertos.filter((p) => diffDiasIso(p.vencimento) < 0);
    const cumpridos = prazos.filter((p) => p.situacao === 'cumprido');
    return { abertos: abertos.length, urgentes: urgentes.length, atrasados: atrasados.length, cumpridos: cumpridos.length };
  }, [prazos]);

  const proximoPrazo = useMemo(() => {
    return prazos
      .filter((p) => p.situacao === 'aberto')
      .sort((a, b) => a.vencimento.localeCompare(b.vencimento))[0] ?? null;
  }, [prazos]);

  // Grade do mês (28, 35 ou 42 dias para nunca cortar os últimos dias em meses de 6 semanas)
  const diasGradeMes = useMemo(
    () =>
      gradeCalendarioMes(anoMes.ano, anoMes.mes).map((d) => ({
        ...d,
        ehHoje: d.iso === hoje,
        itens: filtrados.filter((p) => p.vencimento.slice(0, 10) === d.iso),
      })),
    [anoMes, filtrados, hoje],
  );

  // Grade semanal (a partir de segunda/domingo desta semana)
  const diasGradeSemana = useMemo(() => {
    const dt = new Date(`${hoje}T12:00:00Z`);
    const diaSem = dt.getUTCDay();
    const inicio = somarDiasIso(hoje, -diaSem);
    return Array.from({ length: 7 }, (_, i) => {
      const iso = somarDiasIso(inicio, i);
      return {
        iso,
        rotulo: DIAS_SEMANA_CURTO[i],
        dia: iso.slice(8, 10),
        ehHoje: iso === hoje,
        itens: filtrados.filter((p) => p.vencimento.slice(0, 10) === iso),
      };
    });
  }, [filtrados, hoje]);

  function mudarMes(delta: number) {
    setAnoMes((atual) => {
      const dt = new Date(Date.UTC(atual.ano, atual.mes + delta, 1));
      return { ano: dt.getUTCFullYear(), mes: dt.getUTCMonth() };
    });
  }

  async function calcularPrevia() {
    const n = Number(diasCalc);
    if (!inicioCalc || !n || n <= 0) return;
    setErroModal(null);
    try {
      const r = await prazosApi.calcular({ inicio: inicioCalc, dias: n, dias_uteis: diasUteis });
      setPreviaCalc({ vencimento: r.vencimento, observacao: r.observacao });
    } catch (err) {
      setErroModal(err instanceof ErroApi ? err.message : 'Erro ao calcular vencimento.');
    }
  }

  async function criarPrazo(e: FormEvent) {
    e.preventDefault();
    setSalvando(true);
    setErroModal(null);
    setErro(null);
    try {
      const res = await prazosApi.criar({
        descricao,
        processo_id: processoId ? Number(processoId) : undefined,
        cliente_id: clienteId ? Number(clienteId) : undefined,
        ...(modoData === 'fixa'
          ? { vencimento }
          : { inicio: inicioCalc, dias: Number(diasCalc), dias_uteis: diasUteis }),
      });
      setModalNovo(false);
      setDescricao('');
      setPreviaCalc(null);
      await carregar();
      setSelecionadoId(res.prazo.id);
    } catch (err) {
      setErroModal(err instanceof ErroApi ? err.message : 'Erro ao criar prazo.');
    } finally {
      setSalvando(false);
    }
  }

  async function marcarCumprido(id: number) {
    setErro(null);
    try {
      await prazosApi.cumprir(id);
      await carregar();
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao cumprir prazo.');
    }
  }

  async function reabrirPrazo(id: number) {
    setErro(null);
    try {
      await prazosApi.reabrir(id);
      await carregar();
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao reabrir prazo.');
    }
  }

  async function salvarAdiamento(e: FormEvent) {
    e.preventDefault();
    if (!selecionado || !novoVenc || !motivoAdiar.trim()) return;
    setErro(null);
    try {
      await prazosApi.adiar(selecionado.id, novoVenc, motivoAdiar.trim());
      setAdiando(false);
      setMotivoAdiar('');
      await carregar();
      const h = await prazosApi.historico(selecionado.id);
      setHistorico(h.historico);
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao adiar prazo.');
    }
  }

  return (
    <div className="space-y-5">
      {!embutida && <Topo linha={<Migalha para="processos" rotulo="Processos" />} titulo="Prazos" />}
      {!embutida && <div className="k-grade k-g4">
        <Kpi icone={CalendarClock} rotulo="Em aberto" valor={metricas.abertos} />
        <Kpi icone={Clock} rotulo="Hoje e amanhã" valor={metricas.urgentes} nota={metricas.urgentes ? 'olhe primeiro' : 'nada para já'} />
        <Kpi icone={AlertTriangle} rotulo="Atrasados" valor={metricas.atrasados} tom={metricas.atrasados ? 'urgente' : undefined} nota={metricas.atrasados ? 'resolva primeiro' : 'nenhum atrasado'} />
        <Kpi icone={CheckCircle2} rotulo="Cumpridos" valor={metricas.cumpridos} tom="ok" />
      </div>}

      {erro && (
        <div className="flex items-start gap-2.5 rounded-2xl bg-red-50 border border-red-200 p-3.5 text-sm text-red-800">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{erro}</span>
        </div>
      )}

      {/* Workspace de 3 colunas (Ref 2 + Ref 3) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Coluna esquerda: mini-calendário + lembrete em destaque + filtros (Ref 2) */}
        <aside className={`xl:col-span-3 space-y-4 ${embutida ? 'hidden' : ''}`}>
          {/* Card em destaque: Próximo prazo (inspirado no card teal da Ref 2) */}
          <div className="rounded-[24px] bg-[#145353] text-white p-5 space-y-4 shadow-xs">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-teal-200 uppercase tracking-wider">
                Próximo prazo
              </span>
              <Clock className="w-4 h-4 text-teal-200" />
            </div>
            {proximoPrazo ? (
              <>
                <div>
                  <h3 className="text-base font-semibold leading-snug">{proximoPrazo.descricao}</h3>
                  <p className="text-xs text-teal-100/80 mt-1">
                    {formatarDataCurta(proximoPrazo.vencimento)} ·{' '}
                    {formatarRelativoPrazo(proximoPrazo.vencimento).texto}
                  </p>
                  {(proximoPrazo.cliente_nome || proximoPrazo.numero_cnj) && (
                    <p className="text-[11px] text-teal-100/70 mt-1 truncate">
                      {[proximoPrazo.cliente_nome, proximoPrazo.numero_cnj].filter(Boolean).join(' · ')}
                    </p>
                  )}
                </div>
                <div className="flex items-center justify-between pt-1">
                  <button
                    type="button"
                    onClick={() => setSelecionadoId(proximoPrazo.id)}
                    className="text-xs font-medium text-teal-100 hover:text-white underline underline-offset-4 cursor-pointer"
                  >
                    Ver detalhes
                  </button>
                  {sessao.permissoes.advogado && (
                    <button
                      type="button"
                      onClick={() => void marcarCumprido(proximoPrazo.id)}
                      title="Marcar como cumprido"
                      className="w-9 h-9 rounded-full bg-[#1c2026] hover:bg-black text-white flex items-center justify-center transition cursor-pointer"
                    >
                      <Check className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </>
            ) : (
              <p className="text-xs text-teal-100/80">Nenhum prazo aberto na agenda.</p>
            )}
          </div>

          {/* Mini-calendário */}
          <div className="card-superficie rounded-[24px] p-4">
            <div className="flex items-center justify-between mb-3">
              <span className="text-sm font-semibold text-[#1c2026]">
                {MESES_PT[anoMes.mes]} {anoMes.ano}
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => mudarMes(-1)}
                  className="p-1 rounded-lg hover:bg-neutral-100 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4 text-neutral-600" />
                </button>
                <button
                  type="button"
                  onClick={() => mudarMes(1)}
                  className="p-1 rounded-lg hover:bg-neutral-100 cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4 text-neutral-600" />
                </button>
              </div>
            </div>
            <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-medium text-neutral-400 mb-1.5">
              {['D', 'S', 'T', 'Q', 'Q', 'S', 'S'].map((d, i) => (
                <div key={i}>{d}</div>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-1 text-center text-xs tabular-nums">
              {diasGradeMes.map((d) => (
                <button
                  key={d.iso}
                  type="button"
                  onClick={() => {
                    if (d.itens[0]) setSelecionadoId(d.itens[0].id);
                  }}
                  className={`relative h-7 w-7 mx-auto rounded-full flex items-center justify-center transition cursor-pointer ${
                    d.ehHoje
                      ? 'bg-[#145353] text-white font-semibold'
                      : d.mesAtual
                        ? 'text-neutral-700 hover:bg-neutral-100'
                        : 'text-neutral-300'
                  }`}
                >
                  {d.dia}
                  {d.itens.length > 0 && !d.ehHoje && (
                    <span className="absolute bottom-0.5 w-1 h-1 rounded-full bg-[#1c2026]" />
                  )}
                </button>
              ))}
            </div>
          </div>

          {/* Filtros */}
          <div className="card-superficie rounded-[24px] p-4 space-y-2.5">
            <div className="text-xs font-semibold text-[#1c2026] uppercase tracking-wider">Filtros</div>
            {(
              [
                ['abertos', 'Prazos em aberto', 'accent-[#1c2026]'],
                ['cumpridos', 'Cumpridos', 'accent-emerald-600'],
                ['perdidos', 'Perdidos', 'accent-red-600'],
              ] as const
            ).map(([k, label, accent]) => (
              <label key={k} className="flex items-center gap-2.5 text-xs text-neutral-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={filtros[k]}
                  onChange={(e) => setFiltros((f) => ({ ...f, [k]: e.target.checked }))}
                  className={`rounded ${accent}`}
                />
                {label}
              </label>
            ))}
          </div>
        </aside>

        {/* Coluna central: Calendário / Semana / Lista */}
        <section className={`${embutida ? 'xl:col-span-8' : 'xl:col-span-6'} card-superficie rounded-[26px] p-5 space-y-4`}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => mudarMes(-1)}
                className="p-1.5 rounded-xl border border-black/10 hover:bg-neutral-50 cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => mudarMes(1)}
                className="p-1.5 rounded-xl border border-black/10 hover:bg-neutral-50 cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
              <h2 className="text-base font-semibold text-[#1c2026] ml-1">
                {MESES_PT[anoMes.mes]} {anoMes.ano}
              </h2>
            </div>

            <div className="flex items-center gap-2">
              <div className="inline-flex rounded-full bg-[#f3f1ec] p-1 text-xs font-medium">
                {(['mes', 'semana', 'lista'] as const).map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setVisao(v)}
                    className={`px-3 py-1 rounded-full capitalize transition cursor-pointer ${
                      visao === v ? 'bg-[#1c2026] text-white' : 'text-neutral-600 hover:text-[#1c2026]'
                    }`}
                  >
                    {v === 'mes' ? 'Mês' : v === 'semana' ? 'Semana' : 'Lista'}
                  </button>
                ))}
              </div>

              {sessao.permissoes.advogado && (
                <button
                  type="button"
                  onClick={() => {
                    setErroModal(null);
                    setModalNovo(true);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#1c2026] hover:bg-black text-white px-3.5 py-2 text-xs font-medium transition cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Novo prazo
                </button>
              )}
            </div>
          </div>

          {visao === 'mes' && (
            <div>
              <div className="grid grid-cols-7 border-b border-black/[0.06] pb-2 text-center text-[11px] font-medium text-neutral-400">
                {DIAS_SEMANA_CURTO.map((d) => (
                  <div key={d}>{d}</div>
                ))}
              </div>
              <div className="grid grid-cols-7 border-l border-black/[0.06]">
                {diasGradeMes.map((cel) => (
                  <div
                    key={cel.iso}
                    className={`min-h-[96px] border-r border-b border-black/[0.06] p-1.5 flex flex-col gap-1 ${
                      cel.mesAtual ? 'bg-white' : 'grade-calendario-fora'
                    }`}
                  >
                    <div className="flex justify-end">
                      <span
                        className={`text-[11px] tabular-nums w-6 h-6 rounded-full flex items-center justify-center ${
                          cel.ehHoje
                            ? 'bg-[#1c2026] text-white font-semibold'
                            : cel.mesAtual
                              ? 'text-neutral-600'
                              : 'text-neutral-300'
                        }`}
                      >
                        {cel.dia}
                      </span>
                    </div>
                    <div className="space-y-1">
                      {cel.itens.slice(0, 2).map((p) => {
                        const st = estiloCartaoPrazo(p);
                        const ativo = selecionadoId === p.id;
                        return (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => setSelecionadoId(p.id)}
                            className={`w-full text-left rounded-lg border px-1.5 py-1 text-[10px] leading-tight transition cursor-pointer truncate ${st.card} ${
                              ativo ? 'ring-2 ring-[#1c2026]' : ''
                            }`}
                          >
                            <div className="font-semibold truncate">{p.descricao}</div>
                            {p.cliente_nome && (
                              <div className="opacity-75 truncate text-[9px]">{p.cliente_nome}</div>
                            )}
                          </button>
                        );
                      })}
                      {cel.itens.length > 2 && (
                        <div className="text-[10px] text-neutral-500 pl-1">
                          +{cel.itens.length - 2} mais
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {visao === 'semana' && (
            <div className="grid grid-cols-1 sm:grid-cols-7 gap-2">
              {diasGradeSemana.map((d) => (
                <div
                  key={d.iso}
                  className={`rounded-2xl p-2.5 border min-h-[260px] flex flex-col gap-2 ${
                    d.ehHoje
                      ? 'bg-[#f8eadc]/40 border-black/20'
                      : 'bg-[#faf9f7] border-black/[0.05]'
                  }`}
                >
                  <div className="text-center pb-2 border-b border-black/[0.05]">
                    <div className="text-[11px] text-neutral-500">{d.rotulo}</div>
                    <div className={`text-lg font-semibold tabular-nums ${d.ehHoje ? 'text-neutral-500' : 'text-[#1c2026]'}`}>
                      {d.dia}
                    </div>
                  </div>
                  <div className="space-y-2 flex-1">
                    {d.itens.map((p) => {
                      const st = estiloCartaoPrazo(p);
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => setSelecionadoId(p.id)}
                          className={`w-full text-left rounded-xl border p-2 text-xs transition cursor-pointer ${st.card} ${
                            selecionadoId === p.id ? 'ring-2 ring-[#1c2026]' : ''
                          }`}
                        >
                          <div className="font-semibold leading-snug">{p.descricao}</div>
                          {p.cliente_nome && <div className="text-[10px] opacity-80 mt-1 truncate">{p.cliente_nome}</div>}
                        </button>
                      );
                    })}
                    {d.itens.length === 0 && (
                      <div className="text-[11px] text-neutral-400 text-center pt-6">Livre</div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {visao === 'lista' && (
            <div className="space-y-2">
              {!carregando && filtrados.length === 0 && (
                <div className="py-10 text-center text-sm text-neutral-500">
                  Nenhum prazo encontrado com os filtros atuais.
                </div>
              )}
              <Paginado itens={filtrados} rotulo="prazos">{(visFiltrados) => visFiltrados.map((p) => {
                const rel = formatarRelativoPrazo(p.vencimento);
                const st = estiloCartaoPrazo(p);
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setSelecionadoId(p.id)}
                    className={`w-full text-left rounded-2xl border p-3.5 flex items-center justify-between gap-3 transition cursor-pointer ${
                      selecionadoId === p.id
                        ? 'bg-[#faf9f7] border-[#1c2026]'
                        : 'bg-white border-black/[0.06] hover:bg-[#faf9f7]'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className={`font-medium text-sm text-[#1c2026] ${p.situacao === 'cumprido' ? 'line-through text-neutral-400' : ''}`}>
                        {p.descricao}
                      </div>
                      <div className="text-xs text-neutral-500 mt-0.5 truncate">
                        {[p.cliente_nome, p.numero_cnj].filter(Boolean).join(' · ') || 'Sem vínculo'}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <span className={`inline-block rounded-full px-2.5 py-0.5 text-[11px] font-medium ${st.badge}`}>
                        {p.situacao === 'cumprido' ? 'Cumprido' : rel.texto}
                      </span>
                      <div className="text-[11px] text-neutral-400 mt-0.5 tabular-nums">
                        {formatarDataCurta(p.vencimento)}
                      </div>
                    </div>
                  </button>
                );
              })}</Paginado>
            </div>
          )}
        </section>

        {/* Coluna direita: Detalhes do prazo selecionado (Ref 3 Schedule Details) */}
        <aside className={`${embutida ? 'xl:col-span-4' : 'xl:col-span-3'} card-superficie rounded-[26px] p-5 space-y-4`}>
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-[#1c2026]">Detalhes do prazo</h3>
            {selecionado && (
              <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${estiloCartaoPrazo(selecionado).badge}`}>
                {selecionado.situacao === 'aberto'
                  ? formatarRelativoPrazo(selecionado.vencimento).texto
                  : selecionado.situacao}
              </span>
            )}
          </div>

          {!selecionado ? (
            <div className="py-12 text-center text-xs text-neutral-400">
              <CalendarIcon className="w-6 h-6 mx-auto mb-2 opacity-50" />
              Clique em um prazo no calendário para ver detalhes e ações.
            </div>
          ) : (
            <>
              <div>
                <h4 className="text-base font-semibold text-[#1c2026] leading-snug">
                  {selecionado.descricao}
                </h4>
                <div className="mt-2 space-y-1.5 text-xs text-neutral-600">
                  <div className="flex items-center justify-between">
                    <span className="text-neutral-400">Vencimento</span>
                    <span className="font-semibold text-[#1c2026] tabular-nums">
                      {formatarDataCurta(selecionado.vencimento)}
                    </span>
                  </div>
                  {selecionado.cliente_nome && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-neutral-400">Cliente</span>
                      <span className="font-medium text-[#1c2026] truncate">{selecionado.cliente_nome}</span>
                    </div>
                  )}
                  {selecionado.numero_cnj && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-neutral-400">Processo</span>
                      <span className="font-mono text-[11px] text-[#1c2026] truncate">{selecionado.numero_cnj}</span>
                    </div>
                  )}
                  {selecionado.responsavel_nome && (
                    <div className="flex items-center justify-between gap-2 pt-1">
                      <span className="text-neutral-400">Responsável</span>
                      <span className="inline-flex items-center gap-1.5 font-medium text-[#1c2026]">
                        <span
                          className={`w-5 h-5 rounded-full text-[10px] font-semibold flex items-center justify-center ${tomAvatar(selecionado.responsavel_nome)}`}
                        >
                          {iniciais(selecionado.responsavel_nome)}
                        </span>
                        {selecionado.responsavel_nome}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {/* Ações */}
              {sessao.permissoes.advogado && (
                <div className="pt-2 border-t border-black/[0.06] space-y-2">
                  {selecionado.situacao === 'aberto' ? (
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => void marcarCumprido(selecionado.id)}
                        className="inline-flex items-center justify-center gap-1.5 rounded-full bg-[#1c2026] hover:bg-black text-white py-2 text-xs font-medium transition cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" />
                        Cumprir
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setAdiando((v) => !v);
                          setNovoVenc(somarDiasIso(selecionado.vencimento, 3));
                        }}
                        className="inline-flex items-center justify-center gap-1.5 rounded-full border border-black/10 bg-white hover:bg-neutral-50 text-[#1c2026] py-2 text-xs font-medium transition cursor-pointer"
                      >
                        Adiar
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void reabrirPrazo(selecionado.id)}
                      className="w-full inline-flex items-center justify-center gap-1.5 rounded-full border border-black/10 bg-white hover:bg-neutral-50 text-[#1c2026] py-2 text-xs font-medium transition cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Reabrir prazo
                    </button>
                  )}

                  {adiando && (
                    <form onSubmit={salvarAdiamento} className="rounded-2xl bg-[#faf9f7] p-3 space-y-2.5 border border-black/[0.06]">
                      <div className="text-[11px] font-semibold text-[#1c2026]">Registrar adiamento</div>
                      <input
                        type="date"
                        required
                        value={novoVenc}
                        onChange={(e) => setNovoVenc(e.target.value)}
                        className="w-full rounded-xl border border-black/10 bg-white px-2.5 py-1.5 text-xs"
                      />
                      <input
                        required
                        value={motivoAdiar}
                        onChange={(e) => setMotivoAdiar(e.target.value)}
                        placeholder="Motivo (ex.: suspensão de expediente)"
                        className="w-full rounded-xl border border-black/10 bg-white px-2.5 py-1.5 text-xs"
                      />
                      <div className="flex gap-2">
                        <button
                          type="submit"
                          className="flex-1 rounded-full bg-[#1c2026] text-white py-1.5 text-xs font-medium cursor-pointer"
                        >
                          Confirmar
                        </button>
                        <button
                          type="button"
                          onClick={() => setAdiando(false)}
                          className="px-3 rounded-full border border-black/10 text-xs text-neutral-600 cursor-pointer"
                        >
                          Cancelar
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              )}

              {/* Histórico de alterações */}
              <div className="pt-2 border-t border-black/[0.06] space-y-2">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-neutral-400">
                  <History className="w-3.5 h-3.5" />
                  Histórico
                </div>
                {historico.length === 0 ? (
                  <p className="text-xs text-neutral-400">Sem adiamentos registrados.</p>
                ) : (
                  <ul className="space-y-2">
                    {historico.map((h, i) => (
                      <li key={i} className="rounded-xl bg-[#faf9f7] p-2.5 text-xs space-y-0.5">
                        <div className="font-medium text-[#1c2026]">
                          {formatarDataDiaMes(h.vencimento_antes)} → {formatarDataDiaMes(h.vencimento_depois)}
                        </div>
                        <div className="text-neutral-600">{h.motivo}</div>
                        <div className="text-[10px] text-neutral-400">{h.usuario || 'Equipe'}</div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </>
          )}
        </aside>
      </div>

      {/* Modal: Novo prazo */}
      {modalNovo && (
        <div className="fixed inset-0 z-50 bg-black/35 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-[26px] bg-white p-6 shadow-xl border border-black/10 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-semibold text-[#1c2026]">Novo prazo</h3>
              <button
                type="button"
                onClick={() => setModalNovo(false)}
                className="p-1.5 rounded-full hover:bg-neutral-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={criarPrazo} className="space-y-3.5">
              {erroModal && (
                <div role="alert" className="rounded-2xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-red-700">
                  {erroModal}
                </div>
              )}
              <div>
                <label className="block text-xs font-medium text-neutral-600 mb-1">Descrição</label>
                <input
                  required
                  value={descricao}
                  onChange={(e) => setDescricao(e.target.value)}
                  placeholder="Ex.: Protocolar contestação / réplica"
                  className="w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3.5 py-2.5 text-sm focus:outline-none focus:bg-white focus:border-black/30"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-600 mb-1">Processo (opcional)</label>
                  <select
                    value={processoId}
                    onChange={(e) => setProcessoId(e.target.value)}
                    className="w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3 py-2.5 text-sm"
                  >
                    <option value="">Sem processo</option>
                    {processos.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.numero_cnj}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-600 mb-1">Cliente (opcional)</label>
                  <select
                    value={clienteId}
                    onChange={(e) => setClienteId(e.target.value)}
                    className="w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3 py-2.5 text-sm"
                  >
                    <option value="">Sem cliente</option>
                    {clientes.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.nome}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="inline-flex rounded-full bg-[#f3f1ec] p-1 text-xs font-medium">
                <button
                  type="button"
                  onClick={() => setModoData('fixa')}
                  className={`px-3 py-1.5 rounded-full cursor-pointer ${
                    modoData === 'fixa' ? 'bg-[#1c2026] text-white' : 'text-neutral-600'
                  }`}
                >
                  Data fixa
                </button>
                <button
                  type="button"
                  onClick={() => setModoData('calcular')}
                  className={`px-3 py-1.5 rounded-full cursor-pointer ${
                    modoData === 'calcular' ? 'bg-[#1c2026] text-white' : 'text-neutral-600'
                  }`}
                >
                  Estimar dias úteis
                </button>
              </div>

              {modoData === 'fixa' ? (
                <div>
                  <label className="block text-xs font-medium text-neutral-600 mb-1">Vencimento</label>
                  <input
                    type="date"
                    required
                    value={vencimento}
                    onChange={(e) => setVencimento(e.target.value)}
                    className="w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3.5 py-2.5 text-sm"
                  />
                </div>
              ) : (
                <div className="rounded-2xl bg-[#faf9f7] p-3.5 space-y-3 border border-black/[0.06]">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-medium text-neutral-600 mb-1">Publicação / início</label>
                      <input
                        type="date"
                        required
                        value={inicioCalc}
                        onChange={(e) => setInicioCalc(e.target.value)}
                        className="w-full rounded-xl border border-black/10 bg-white px-2.5 py-2 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-neutral-600 mb-1">Dias</label>
                      <input
                        type="number"
                        min={1}
                        max={365}
                        required
                        value={diasCalc}
                        onChange={(e) => setDiasCalc(e.target.value)}
                        className="w-full rounded-xl border border-black/10 bg-white px-2.5 py-2 text-xs"
                      />
                    </div>
                  </div>
                  <div className="flex items-center justify-between">
                    <label className="flex items-center gap-2 text-xs text-neutral-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={diasUteis}
                        onChange={(e) => setDiasUteis(e.target.checked)}
                        className="accent-[#1c2026]"
                      />
                      Contar só dias úteis (CPC)
                    </label>
                    <button
                      type="button"
                      onClick={() => void calcularPrevia()}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-neutral-500 cursor-pointer"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      Calcular prévia
                    </button>
                  </div>
                  {previaCalc && (
                    <div className="rounded-xl bg-[#f8eadc] px-3 py-2 text-xs text-[#6f351e]">
                      Vencimento estimado: <strong>{formatarDataCurta(previaCalc.vencimento)}</strong>.{' '}
                      <span className="opacity-80">{previaCalc.observacao}</span>
                    </div>
                  )}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalNovo(false)}
                  className="rounded-full border border-black/10 px-4 py-2 text-xs font-medium text-neutral-600 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={salvando}
                  className="rounded-full bg-[#1c2026] hover:bg-black text-white px-5 py-2 text-xs font-medium transition cursor-pointer disabled:opacity-60"
                >
                  {salvando ? 'Salvando...' : 'Salvar prazo'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

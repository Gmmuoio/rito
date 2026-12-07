import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Briefcase,
  CalendarPlus,
  CheckCheck,
  Plus,
  RefreshCw,
  Scale,
  Sparkles,
  X,
} from 'lucide-react';
import {
  clientesApi,
  ErroApi,
  processosApi,
  type Cliente,
  type Movimentacao,
  type ProcessoResumo,
  type SessaoRito,
} from '../lib/api';
import { formatarDataCurta, formatarDataDiaMes, iniciais, tomAvatar } from '../lib/format';

interface Props {
  sessao: SessaoRito;
  buscaGlobal: string;
  onAtualizarResumo?: () => void;
}

const COR_BARRA_TRIBUNAL = [
  'bg-[#e07a5f]',
  'bg-[#3b82f6]',
  'bg-[#635bff]',
  'bg-[#10b981]',
];

export function PaginaProcessos({ sessao, buscaGlobal, onAtualizarResumo }: Props) {
  const [aba, setAba] = useState<'todos' | 'novidades' | 'meus'>('todos');
  const [processos, setProcessos] = useState<ProcessoResumo[]>([]);
  const [clientes, setClientes] = useState<Cliente[]>([]);
  const [selecionadoId, setSelecionadoId] = useState<number | null>(null);
  const [movimentacoes, setMovimentacoes] = useState<Movimentacao[]>([]);
  const [detalhe, setDetalhe] = useState<ProcessoResumo | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [sincronizando, setSincronizando] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  // Modal cadastrar CNJ
  const [modalNovo, setModalNovo] = useState(false);
  const [numeroCnj, setNumeroCnj] = useState('');
  const [clienteId, setClienteId] = useState('');
  const [polo, setPolo] = useState<'ativo' | 'passivo' | 'terceiro'>('ativo');
  const [anotacoes, setAnotacoes] = useState('');
  const [salvando, setSalvando] = useState(false);

  async function carregar() {
    setCarregando(true);
    setErro(null);
    try {
      const [pr, cl] = await Promise.all([
        processosApi.listar(buscaGlobal),
        clientesApi.listar().catch(() => ({ clientes: [] })),
      ]);
      setProcessos(pr.processos);
      setClientes(cl.clientes);
      if (pr.processos.length > 0 && selecionadoId === null) {
        setSelecionadoId(pr.processos[0].id);
      }
      onAtualizarResumo?.();
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao carregar processos.');
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => {
    void carregar();
  }, [buscaGlobal]);

  async function carregarDetalhe(id: number) {
    try {
      const [det, movs] = await Promise.all([
        processosApi.detalhe(id),
        processosApi.movimentacoes(id).catch(() => ({ movimentacoes: [] })),
      ]);
      setDetalhe(det.processo);
      setMovimentacoes(movs.movimentacoes);
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao carregar detalhes do processo.');
    }
  }

  useEffect(() => {
    if (selecionadoId) void carregarDetalhe(selecionadoId);
  }, [selecionadoId]);

  const filtrados = useMemo(() => {
    return processos.filter((p) => {
      if (aba === 'novidades') return Number(p.movimentacoes_novas || 0) > 0;
      if (aba === 'meus') return p.responsavel?.id === sessao.usuario.id;
      return true;
    });
  }, [processos, aba, sessao.usuario.id]);

  async function cadastrarProcesso(e: FormEvent) {
    e.preventDefault();
    setSalvando(true);
    setErro(null);
    try {
      const res = await processosApi.criar({
        numero_cnj: numeroCnj,
        cliente_ids: clienteId ? [Number(clienteId)] : [],
        polo,
        anotacoes: anotacoes.trim() || undefined,
      });
      setModalNovo(false);
      setNumeroCnj('');
      setAnotacoes('');
      if (res.aviso) setAviso(res.aviso);
      else setAviso('Processo cadastrado! Consulta inicial ao DataJud disparada em segundo plano.');
      await carregar();
      setSelecionadoId(res.processo.id);
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Número CNJ inválido ou erro ao cadastrar.');
    } finally {
      setSalvando(false);
    }
  }

  async function sincronizarDataJud(id: number) {
    setSincronizando(true);
    setErro(null);
    try {
      const res = await processosApi.sincronizar(id);
      setAviso(res.mensagem);
      setTimeout(() => void carregarDetalhe(id), 1200);
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao sincronizar no DataJud.');
    } finally {
      setSincronizando(false);
    }
  }

  async function marcarTodasVistas(id: number) {
    try {
      await processosApi.marcarVistas(id);
      await carregar();
      await carregarDetalhe(id);
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao marcar movimentações como vistas.');
    }
  }

  async function criarPrazoSugerido(movId: number) {
    try {
      const res = await processosApi.criarPrazoDaMovimentacao(movId);
      setAviso(`Prazo criado para ${formatarDataCurta(res.prazo.vencimento)} (${res.prazo.descricao}).`);
      if (selecionadoId) await carregarDetalhe(selecionadoId);
      onAtualizarResumo?.();
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao criar prazo da movimentação.');
    }
  }

  const totalNovas = processos.reduce((s, p) => s + Number(p.movimentacoes_novas || 0), 0);
  const totalPrazos = processos.reduce((s, p) => s + Number(p.prazos_abertos || 0), 0);

  return (
    <div className="space-y-5">
      {/* Cabeçalho + filtros segmentados (Ref 4 + Ref 5) */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#1c2026]">Processos & DataJud</h1>
          <p className="text-xs text-neutral-500 mt-0.5">
            Validação de dígito CNJ, descoberta automática de tribunal e linha do tempo oficial
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <div className="inline-flex rounded-full bg-white border border-black/[0.07] p-1 text-xs font-medium">
            {(
              [
                ['todos', `Todos (${processos.length})`],
                ['novidades', `Com novidades (${processos.filter((p) => Number(p.movimentacoes_novas || 0) > 0).length})`],
                ['meus', 'Meus'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setAba(id)}
                className={`px-3 py-1.5 rounded-full transition cursor-pointer ${
                  aba === id ? 'bg-[#1c2026] text-white' : 'text-neutral-600 hover:text-[#1c2026]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {sessao.permissoes.advogado && (
            <button
              type="button"
              onClick={() => setModalNovo(true)}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#e07a5f] hover:bg-[#c46247] text-white px-4 py-2 text-xs font-medium transition cursor-pointer shadow-xs"
            >
              <Plus className="w-3.5 h-3.5" />
              Cadastrar CNJ
            </button>
          )}
        </div>
      </div>

      {/* Faixa resumo estilo Ref 4 / Ref 5 */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
        <div className="card-superficie rounded-2xl p-4 flex items-center justify-between">
          <div>
            <div className="text-xs text-neutral-500">Monitorados no DataJud</div>
            <div className="text-2xl font-semibold tabular-nums text-[#1c2026] mt-0.5">
              {processos.filter((p) => p.monitoramento?.ligado).length}
              <span className="text-xs font-normal text-neutral-400"> / {processos.length}</span>
            </div>
          </div>
          <span className="w-10 h-10 rounded-2xl bg-[#dde9fb] text-[#28538e] flex items-center justify-center">
            <Scale className="w-5 h-5" />
          </span>
        </div>
        <div className="card-superficie rounded-2xl p-4 flex items-center justify-between">
          <div>
            <div className="text-xs text-neutral-500">Andamentos não lidos</div>
            <div className="text-2xl font-semibold tabular-nums text-[#1c2026] mt-0.5">{totalNovas}</div>
          </div>
          <span className="w-10 h-10 rounded-2xl bg-[#f8eadc] text-[#9a4a33] flex items-center justify-center">
            <Sparkles className="w-5 h-5" />
          </span>
        </div>
        <div className="card-superficie rounded-2xl p-4 flex items-center justify-between">
          <div>
            <div className="text-xs text-neutral-500">Prazos abertos ligados</div>
            <div className="text-2xl font-semibold tabular-nums text-[#1c2026] mt-0.5">{totalPrazos}</div>
          </div>
          <span className="w-10 h-10 rounded-2xl bg-[#eae5fb] text-[#543a9e] flex items-center justify-center">
            <Briefcase className="w-5 h-5" />
          </span>
        </div>
      </div>

      {aviso && (
        <div className="flex items-center justify-between rounded-2xl bg-[#dff2ea] border border-[#bde3d3] px-4 py-3 text-xs font-medium text-[#174f3d]">
          <span>{aviso}</span>
          <button type="button" onClick={() => setAviso(null)} className="cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {erro && (
        <div className="flex items-start gap-2.5 rounded-2xl bg-red-50 border border-red-200 p-3.5 text-sm text-red-800">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{erro}</span>
        </div>
      )}

      {/* Grade principal: cartões de processo (Ref 4) à esquerda + linha do tempo DataJud à direita */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-6 space-y-3">
          {!carregando && filtrados.length === 0 && (
            <div className="card-superficie rounded-[26px] p-10 text-center">
              <Briefcase className="w-8 h-8 mx-auto text-[#e07a5f] mb-2" />
              <p className="text-sm font-semibold text-[#1c2026]">Nenhum processo cadastrado</p>
              <p className="text-xs text-neutral-500 mt-1">
                Cole um número CNJ válido para validar o tribunal e iniciar o monitoramento pelo DataJud.
              </p>
            </div>
          )}

          {filtrados.map((p, idx) => {
            const novas = Number(p.movimentacoes_novas || 0);
            const prazosAb = Number(p.prazos_abertos || 0);
            const ativo = selecionadoId === p.id;
            const barraCor = COR_BARRA_TRIBUNAL[idx % COR_BARRA_TRIBUNAL.length];
            const pct = Math.min(100, 28 + novas * 18 + prazosAb * 15);

            return (
              <button
                key={p.id}
                type="button"
                onClick={() => setSelecionadoId(p.id)}
                className={`w-full text-left rounded-[24px] p-5 transition cursor-pointer border ${
                  ativo
                    ? 'bg-white border-[#1c2026] shadow-sm'
                    : 'bg-white border-black/[0.06] hover:border-[#e07a5f]/50'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-full bg-[#1c2026] text-white px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider">
                        {p.tribunal || 'Manual'}
                      </span>
                      {p.classe && (
                        <span className="text-xs font-medium text-neutral-600 truncate">{p.classe}</span>
                      )}
                      {novas > 0 && (
                        <span className="rounded-full bg-[#fde5dd] text-[#b54e35] px-2 py-0.5 text-[10px] font-semibold">
                          +{novas} {novas === 1 ? 'nova' : 'novas'}
                        </span>
                      )}
                    </div>
                    <div className="mt-2 font-mono text-sm font-semibold text-[#1c2026] tracking-tight">
                      {p.numero_cnj}
                    </div>
                  </div>
                  {p.responsavel && (
                    <span
                      title={p.responsavel.nome}
                      className={`w-8 h-8 rounded-full text-[11px] font-semibold flex items-center justify-center shrink-0 ${tomAvatar(p.responsavel.nome)}`}
                    >
                      {iniciais(p.responsavel.nome)}
                    </span>
                  )}
                </div>

                {/* Barra de atividade inspirada nos cards da Ref 4 */}
                <div className="mt-4">
                  <div className="flex items-center justify-between text-[11px] text-neutral-500 mb-1.5">
                    <span className="truncate">
                      {p.clientes.length > 0
                        ? p.clientes.map((c) => `${c.nome} (${c.polo})`).join(', ')
                        : 'Sem cliente vinculado'}
                    </span>
                    <span className="tabular-nums shrink-0 ml-2">
                      {prazosAb} {prazosAb === 1 ? 'prazo' : 'prazos'}
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-[#f1efe9] overflow-hidden">
                    <div className={`h-full rounded-full ${barraCor}`} style={{ width: `${pct}%` }} />
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        {/* Painel de detalhe + Timeline DataJud */}
        <aside className="lg:col-span-6 card-superficie rounded-[26px] p-6 space-y-5">
          {!detalhe ? (
            <div className="py-16 text-center text-xs text-neutral-400">
              Selecione um processo para ver a capa e os andamentos do DataJud.
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-black/[0.06]">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="rounded-full bg-[#dde9fb] text-[#28538e] px-2.5 py-0.5 text-[11px] font-semibold uppercase">
                      {detalhe.tribunal || 'Sem DataJud'}
                    </span>
                    {detalhe.grau && (
                      <span className="text-xs text-neutral-500">{detalhe.grau}</span>
                    )}
                  </div>
                  <h2 className="mt-1.5 font-mono text-base font-semibold text-[#1c2026]">
                    {detalhe.numero_cnj}
                  </h2>
                  {detalhe.orgao_julgador && (
                    <p className="text-xs text-neutral-500 mt-0.5">{detalhe.orgao_julgador}</p>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {Number(detalhe.movimentacoes_novas || 0) > 0 && (
                    <button
                      type="button"
                      onClick={() => void marcarTodasVistas(detalhe.id)}
                      className="inline-flex items-center gap-1.5 rounded-full border border-black/10 px-3 py-1.5 text-xs font-medium text-neutral-700 hover:border-[#e07a5f] cursor-pointer"
                    >
                      <CheckCheck className="w-3.5 h-3.5" />
                      Marcar vistas
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={sincronizando}
                    onClick={() => void sincronizarDataJud(detalhe.id)}
                    className="inline-flex items-center gap-1.5 rounded-full bg-[#1c2026] hover:bg-[#e07a5f] text-white px-3.5 py-1.5 text-xs font-medium transition cursor-pointer disabled:opacity-60"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${sincronizando ? 'animate-spin' : ''}`} />
                    Atualizar DataJud
                  </button>
                </div>
              </div>

              {detalhe.anotacoes && (
                <div className="rounded-2xl bg-[#faf9f7] border border-black/[0.05] p-3.5 text-xs text-neutral-700">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-neutral-400 mb-1">
                    Anotações do escritório
                  </div>
                  {detalhe.anotacoes}
                </div>
              )}

              {/* Linha do tempo de andamentos */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-[#1c2026]">
                    Andamentos ({movimentacoes.length})
                  </h3>
                  {detalhe.monitoramento?.sincronizado_em && (
                    <span className="text-[11px] text-neutral-400">
                      Sincronizado em {formatarDataDiaMes(detalhe.monitoramento.sincronizado_em)}
                    </span>
                  )}
                </div>

                {movimentacoes.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-black/10 p-6 text-center text-xs text-neutral-500">
                    {detalhe.monitoramento?.aviso ||
                      'Nenhum andamento retornado ainda. Clique em "Atualizar DataJud" para consultar.'}
                  </div>
                ) : (
                  <ol className="relative border-l-2 border-[#eceae4] ml-2.5 space-y-3.5 pl-5">
                    {movimentacoes.slice(0, 12).map((mv) => (
                      <li key={mv.id} className="relative">
                        <span
                          className={`absolute -left-[27px] top-1.5 w-3 h-3 rounded-full border-2 border-white ${
                            mv.nova
                              ? 'bg-[#e07a5f]'
                              : mv.relevante
                                ? 'bg-[#1c2026]'
                                : 'bg-neutral-300'
                          }`}
                        />
                        <div
                          className={`rounded-2xl p-3.5 border ${
                            mv.nova
                              ? 'bg-[#f8eadc]/45 border-[#e07a5f]/30'
                              : 'bg-[#faf9f7] border-black/[0.05]'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-[#1c2026]">{mv.nome}</span>
                            <span className="text-[11px] text-neutral-500 tabular-nums">
                              {formatarDataCurta(mv.data_hora)}
                            </span>
                          </div>
                          {mv.orgao && <p className="text-[11px] text-neutral-500 mt-0.5">{mv.orgao}</p>}
                          {mv.prazo_sugerido && sessao.permissoes.advogado && (
                            <div className="mt-2.5 flex items-center justify-between gap-2 pt-2 border-t border-black/[0.06]">
                              <span className="text-[11px] text-[#9a4a33] font-medium">
                                Sugestão: {mv.prazo_sugerido.dias} dias{' '}
                                {mv.prazo_sugerido.dias_uteis ? 'úteis' : 'corridos'}
                              </span>
                              <button
                                type="button"
                                onClick={() => void criarPrazoSugerido(mv.id)}
                                className="inline-flex items-center gap-1 rounded-full bg-[#1c2026] hover:bg-[#e07a5f] text-white px-2.5 py-1 text-[11px] font-medium transition cursor-pointer"
                              >
                                <CalendarPlus className="w-3 h-3" />
                                Criar prazo
                              </button>
                            </div>
                          )}
                        </div>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            </>
          )}
        </aside>
      </div>

      {/* Modal: Cadastrar processo CNJ */}
      {modalNovo && (
        <div className="fixed inset-0 z-50 bg-black/35 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-[26px] bg-white p-6 shadow-xl border border-black/10 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-semibold text-[#1c2026]">Cadastrar processo pelo CNJ</h3>
              <button
                type="button"
                onClick={() => setModalNovo(false)}
                className="p-1.5 rounded-full hover:bg-neutral-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={cadastrarProcesso} className="space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-neutral-600 mb-1">
                  Número CNJ (validação automática de dígito verificador)
                </label>
                <input
                  required
                  value={numeroCnj}
                  onChange={(e) => setNumeroCnj(e.target.value)}
                  placeholder="0000000-00.0000.8.26.0100"
                  className="w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3.5 py-2.5 font-mono text-sm focus:outline-none focus:bg-white focus:border-[#e07a5f]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-600 mb-1">Cliente</label>
                  <select
                    value={clienteId}
                    onChange={(e) => setClienteId(e.target.value)}
                    className="w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3 py-2.5 text-sm"
                  >
                    <option value="">Vincular depois</option>
                    {clientes.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.nome}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-600 mb-1">Polo do cliente</label>
                  <select
                    value={polo}
                    onChange={(e) => setPolo(e.target.value as 'ativo' | 'passivo' | 'terceiro')}
                    className="w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3 py-2.5 text-sm"
                  >
                    <option value="ativo">Polo ativo (autor)</option>
                    <option value="passivo">Polo passivo (réu)</option>
                    <option value="terceiro">Terceiro</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-neutral-600 mb-1">
                  Observações / parte contrária (opcional)
                </label>
                <textarea
                  rows={3}
                  value={anotacoes}
                  onChange={(e) => setAnotacoes(e.target.value)}
                  placeholder="Área, resumo do caso ou parte contrária..."
                  className="w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3.5 py-2.5 text-sm focus:outline-none focus:bg-white focus:border-[#e07a5f]"
                />
              </div>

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
                  className="rounded-full bg-[#e07a5f] hover:bg-[#c46247] text-white px-5 py-2 text-xs font-medium transition cursor-pointer disabled:opacity-60"
                >
                  {salvando ? 'Validando...' : 'Cadastrar e monitorar'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

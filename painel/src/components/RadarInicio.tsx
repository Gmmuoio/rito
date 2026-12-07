import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Briefcase,
  CalendarClock,
  Check,
  CheckCircle2,
  Clock,
  FileText,
  RefreshCw,
  Sparkles,
  UserPlus,
  Users,
} from 'lucide-react';
import {
  clientesApi,
  ErroApi,
  leadsApi,
  prazosApi,
  processosApi,
  radarApi,
  type ItemRadar,
  type Prazo,
  type SessaoRito,
} from '../lib/api';
import {
  diffDiasIso,
  formatarDataDiaMes,
  hojeIso,
  primeiroNome,
  saudacao,
  somarDiasIso,
} from '../lib/format';

export type SecaoDestino =
  | 'radar'
  | 'clientes'
  | 'processos'
  | 'prazos'
  | 'documentos'
  | 'honorarios'
  | 'equipe'
  | 'auditoria';

interface Props {
  sessao: SessaoRito;
  buscaGlobal: string;
  onIrPara: (secao: SecaoDestino) => void;
  onAtualizarResumo?: () => void;
}

const DOT_URGENCIA: Record<ItemRadar['urgencia'], { dot: string; texto: string; label: string }> = {
  critica: { dot: 'bg-red-500', texto: 'text-red-700', label: 'Crítico' },
  alta: { dot: 'bg-[#e07a5f]', texto: 'text-[#b54e35]', label: 'Atenção' },
  media: { dot: 'bg-blue-500', texto: 'text-blue-700', label: 'Média' },
  baixa: { dot: 'bg-emerald-500', texto: 'text-emerald-700', label: 'Em dia' },
};

const LABEL_TIPO: Record<string, string> = {
  prazo: 'Prazo',
  intimacao: 'Intimação DJEN',
  movimentacao: 'DataJud',
  lead: 'Contato landing',
  documento: 'Documento',
  tarefa: 'Tarefa',
  compromisso: 'Agenda',
  whatsapp: 'WhatsApp',
};

function textoDe(valor: ItemRadar['cliente']): string | null {
  if (!valor) return null;
  if (typeof valor === 'string') return valor;
  return valor.nome || null;
}

function numeroDe(valor: ItemRadar['processo']): string | null {
  if (!valor) return null;
  if (typeof valor === 'string') return valor;
  return valor.numero_cnj || null;
}

export function RadarInicio({ sessao, buscaGlobal, onIrPara, onAtualizarResumo }: Props) {
  const [escopo, setEscopo] = useState<'todos' | 'eu'>('todos');
  const [itens, setItens] = useState<ItemRadar[]>([]);
  const [prazos, setPrazos] = useState<Prazo[]>([]);
  const [totalProcessos, setTotalProcessos] = useState(0);
  const [movNovas, setMovNovas] = useState(0);
  const [totalClientes, setTotalClientes] = useState(0);
  const [totalLeads, setTotalLeads] = useState(0);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [acaoEmCurso, setAcaoEmCurso] = useState<string | null>(null);

  async function carregar() {
    setCarregando(true);
    setErro(null);
    try {
      const [rad, clis, lds, procs, przs] = await Promise.all([
        radarApi.listar(escopo, 14),
        clientesApi.listar().catch(() => ({ clientes: [] })),
        leadsApi.listar('abertos').catch(() => ({ leads: [] })),
        sessao.permissoes.juridico
          ? processosApi.listar().catch(() => ({ processos: [] }))
          : Promise.resolve({ processos: [] }),
        sessao.permissoes.juridico
          ? prazosApi.listar('todos').catch(() => ({ prazos: [] }))
          : Promise.resolve({ prazos: [] }),
      ]);
      setItens(Array.isArray(rad?.itens) ? rad.itens : []);
      setTotalClientes(clis.clientes.length);
      setTotalLeads(lds.leads.length);
      setTotalProcessos(procs.processos.length);
      setMovNovas(
        procs.processos.reduce((acc, p) => acc + Number(p.movimentacoes_novas || 0), 0),
      );
      setPrazos(przs.prazos);
      onAtualizarResumo?.();
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao carregar o Radar.');
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => {
    void carregar();
  }, [escopo]);

  const prazosAbertos = useMemo(() => prazos.filter((p) => p.situacao === 'aberto'), [prazos]);
  const prazosCumpridos = useMemo(() => prazos.filter((p) => p.situacao === 'cumprido'), [prazos]);
  const urgenciasCriticas = useMemo(
    () => itens.filter((i) => i.urgencia === 'critica' || i.urgencia === 'alta').length,
    [itens],
  );

  // Gráfico de pílulas dos próximos 7 dias (inspirado na Ref 1)
  const barrasSemana = useMemo(() => {
    const base = hojeIso();
    const diasNomes = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
    const lista = Array.from({ length: 7 }, (_, idx) => {
      const iso = somarDiasIso(base, idx - 1);
      const dt = new Date(`${iso}T12:00:00Z`);
      const qtd = prazosAbertos.filter((p) => p.vencimento.slice(0, 10) === iso).length;
      return {
        iso,
        dia: diasNomes[dt.getUTCDay()],
        num: iso.slice(8, 10),
        ehHoje: idx === 1,
        qtd,
      };
    });
    const max = Math.max(3, ...lista.map((b) => b.qtd));
    return { lista, max, totalSemana: lista.reduce((s, b) => s + b.qtd, 0) };
  }, [prazosAbertos]);

  const itensFiltrados = useMemo(() => {
    const q = buscaGlobal.trim().toLowerCase();
    if (!q) return itens;
    return itens.filter((i) => {
      const cli = textoDe(i.cliente)?.toLowerCase() || '';
      const proc = numeroDe(i.processo)?.toLowerCase() || '';
      return (
        i.titulo.toLowerCase().includes(q) ||
        cli.includes(q) ||
        proc.includes(q) ||
        (i.motivo || '').toLowerCase().includes(q)
      );
    });
  }, [itens, buscaGlobal]);

  async function acaoRapida(item: ItemRadar) {
    const [tipo, rawId] = item.id.split(':');
    const id = Number(rawId);
    if (!id) return;
    setAcaoEmCurso(item.id);
    try {
      if (tipo === 'prazo') {
        await prazosApi.cumprir(id);
      } else if (tipo === 'lead') {
        await leadsApi.virarCliente(id);
      } else if (tipo === 'movimentacao' && item.processo && typeof item.processo !== 'string' && item.processo.id) {
        await processosApi.marcarVistas(item.processo.id);
      }
      await carregar();
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Não foi possível concluir a ação.');
    } finally {
      setAcaoEmCurso(null);
    }
  }

  const alertasDestaque = useMemo(() => {
    const lista: Array<{
      id: string;
      titulo: string;
      descricao: string;
      tomIcone: string;
      icone: typeof AlertTriangle;
      destino: SecaoDestino;
    }> = [];

    const fatais = prazosAbertos.filter((p) => diffDiasIso(p.vencimento) <= 1);
    if (fatais.length > 0) {
      lista.push({
        id: 'fatais',
        titulo: `${fatais.length} prazo${fatais.length > 1 ? 's' : ''} vence${fatais.length > 1 ? 'm' : ''} até amanhã`,
        descricao: `${fatais[0].descricao}${fatais[0].cliente_nome ? ` · ${fatais[0].cliente_nome}` : ''}`,
        tomIcone: 'bg-[#e07a5f] text-white',
        icone: CalendarClock,
        destino: 'prazos',
      });
    }

    if (totalLeads > 0) {
      lista.push({
        id: 'leads',
        titulo: `${totalLeads} contato${totalLeads > 1 ? 's' : ''} da landing aguardando`,
        descricao: 'Converta em cliente em 1 clique para iniciar o atendimento e vincular processos.',
        tomIcone: 'bg-[#635bff] text-white',
        icone: UserPlus,
        destino: 'clientes',
      });
    }

    if (movNovas > 0) {
      lista.push({
        id: 'datajud',
        titulo: `${movNovas} andamento${movNovas > 1 ? 's' : ''} novo${movNovas > 1 ? 's' : ''} no DataJud`,
        descricao: 'Revise as movimentações relevantes e gere prazos sugeridos automaticamente.',
        tomIcone: 'bg-emerald-500 text-white',
        icone: Briefcase,
        destino: 'processos',
      });
    }

    if (lista.length === 0) {
      lista.push({
        id: 'limpo',
        titulo: 'Escritório em dia',
        descricao: 'Nenhum prazo crítico, contato sem resposta ou andamento pendente agora.',
        tomIcone: 'bg-emerald-500 text-white',
        icone: CheckCircle2,
        destino: 'prazos',
      });
    }
    return lista.slice(0, 3);
  }, [prazosAbertos, totalLeads, movNovas]);

  return (
    <div className="space-y-6">
      {/* Cabeçalho com saudação + seletor de escopo */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[28px] font-semibold tracking-tight text-[#1c2026] leading-tight">
            {saudacao()}, {primeiroNome(sessao.usuario.nome)}
          </h1>
          <p className="text-sm text-neutral-500 mt-0.5">
            Acompanhe prazos, movimentações do DataJud e contatos de {sessao.conta.nome} em tempo real.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {sessao.permissoes.juridico && (
            <div className="inline-flex rounded-full bg-white border border-black/[0.07] p-1 text-xs font-medium">
              <button
                type="button"
                onClick={() => setEscopo('todos')}
                className={`px-3 py-1.5 rounded-full transition cursor-pointer ${
                  escopo === 'todos' ? 'bg-[#1c2026] text-white' : 'text-neutral-600 hover:text-[#1c2026]'
                }`}
              >
                Escritório
              </button>
              <button
                type="button"
                onClick={() => setEscopo('eu')}
                className={`px-3 py-1.5 rounded-full transition cursor-pointer ${
                  escopo === 'eu' ? 'bg-[#1c2026] text-white' : 'text-neutral-600 hover:text-[#1c2026]'
                }`}
              >
                Meus itens
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => void carregar()}
            disabled={carregando}
            className="inline-flex items-center gap-2 rounded-full bg-white border border-black/[0.07] px-3.5 py-2 text-xs font-medium text-neutral-700 hover:border-[#e07a5f] transition cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${carregando ? 'animate-spin' : ''}`} />
            Atualizar
          </button>
        </div>
      </div>

      {erro && (
        <div className="flex items-start gap-2.5 rounded-2xl bg-red-50 border border-red-200 p-4 text-sm text-red-800">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{erro}</span>
        </div>
      )}

      {/* Faixa 1 — 3 cartões pastéis com recorte de seta (Ref 1) + widget empilhado à direita */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-8 grid grid-cols-1 sm:grid-cols-3 gap-4">
          {/* Card 1: Prazos abertos */}
          <button
            type="button"
            onClick={() => onIrPara('prazos')}
            className="group relative text-left rounded-[26px] bg-[#f8eadc] p-5 min-h-[168px] flex flex-col justify-between transition hover:-translate-y-0.5 cursor-pointer overflow-hidden"
          >
            <div>
              <div className="text-[15px] font-semibold text-[#1c2026]">Prazos abertos</div>
              <div className="text-xs text-[#6f523e] mt-0.5">
                {prazosAbertos.filter((p) => diffDiasIso(p.vencimento) <= 1).length} vencendo até amanhã
              </div>
            </div>
            <div className="flex items-end justify-between">
              <span className="text-4xl font-semibold tracking-tight tabular-nums text-[#1c2026]">
                {prazosAbertos.length}
              </span>
              <span className="w-10 h-10 rounded-full bg-[#1c2026] text-white flex items-center justify-center group-hover:bg-[#e07a5f] transition shadow-xs">
                <ArrowUpRight className="w-4 h-4" />
              </span>
            </div>
          </button>

          {/* Card 2: Processos ativos */}
          <button
            type="button"
            onClick={() => onIrPara('processos')}
            className="group relative text-left rounded-[26px] bg-[#dde9fb] p-5 min-h-[168px] flex flex-col justify-between transition hover:-translate-y-0.5 cursor-pointer overflow-hidden"
          >
            <div>
              <div className="text-[15px] font-semibold text-[#1c2026]">Processos ativos</div>
              <div className="text-xs text-[#3a557c] mt-0.5">
                {movNovas} {movNovas === 1 ? 'andamento novo' : 'andamentos novos'}
              </div>
            </div>
            <div className="flex items-end justify-between">
              <span className="text-4xl font-semibold tracking-tight tabular-nums text-[#1c2026]">
                {totalProcessos}
              </span>
              <span className="w-10 h-10 rounded-full bg-[#1c2026] text-white flex items-center justify-center group-hover:bg-[#e07a5f] transition shadow-xs">
                <ArrowUpRight className="w-4 h-4" />
              </span>
            </div>
          </button>

          {/* Card 3: Clientes & Leads */}
          <button
            type="button"
            onClick={() => onIrPara('clientes')}
            className="group relative text-left rounded-[26px] bg-[#ecebe7] p-5 min-h-[168px] flex flex-col justify-between transition hover:-translate-y-0.5 cursor-pointer overflow-hidden"
          >
            <div>
              <div className="text-[15px] font-semibold text-[#1c2026]">Clientes ativos</div>
              <div className="text-xs text-neutral-600 mt-0.5">
                {totalLeads} {totalLeads === 1 ? 'contato novo da landing' : 'contatos novos da landing'}
              </div>
            </div>
            <div className="flex items-end justify-between">
              <span className="text-4xl font-semibold tracking-tight tabular-nums text-[#1c2026]">
                {totalClientes}
              </span>
              <span className="w-10 h-10 rounded-full bg-[#1c2026] text-white flex items-center justify-center group-hover:bg-[#e07a5f] transition shadow-xs">
                <ArrowUpRight className="w-4 h-4" />
              </span>
            </div>
          </button>
        </div>

        {/* Coluna direita do topo: pílulas empilhadas + destaque (Ref 1) */}
        <div className="lg:col-span-4 flex flex-col gap-3">
          <div className="space-y-2">
            <button
              type="button"
              onClick={() => onIrPara('prazos')}
              className="w-full rounded-full bg-[#1c2026] text-white px-4 py-3 flex items-center justify-between hover:bg-[#2a3038] transition cursor-pointer shadow-xs"
            >
              <div className="flex items-center gap-3">
                <span className="w-9 h-9 rounded-full bg-[#e07a5f] flex items-center justify-center shrink-0">
                  <Clock className="w-4 h-4 text-white" />
                </span>
                <div className="text-left">
                  <div className="text-sm font-semibold tabular-nums leading-tight">
                    {urgenciasCriticas} {urgenciasCriticas === 1 ? 'urgência' : 'urgências'}
                  </div>
                  <div className="text-[11px] text-neutral-400">Prioridade alta ou crítica</div>
                </div>
              </div>
              <span className="text-xs text-neutral-300 pr-1">Radar</span>
            </button>

            <button
              type="button"
              onClick={() => onIrPara('prazos')}
              className="w-full rounded-full bg-white border border-black/[0.06] px-4 py-2.5 flex items-center justify-between hover:border-[#e07a5f]/50 transition cursor-pointer"
            >
              <div className="flex items-center gap-3">
                <span className="w-9 h-9 rounded-full bg-[#f3f1ec] flex items-center justify-center shrink-0 text-[#1c2026]">
                  <CheckCircle2 className="w-4 h-4" />
                </span>
                <div className="text-left">
                  <div className="text-sm font-semibold tabular-nums leading-tight text-[#1c2026]">
                    {prazosCumpridos.length} {prazosCumpridos.length === 1 ? 'cumprido' : 'cumpridos'}
                  </div>
                  <div className="text-[11px] text-neutral-500">Prazos encerrados no mês</div>
                </div>
              </div>
              <span className="text-xs text-neutral-500 pr-1">Histórico</span>
            </button>
          </div>

          {/* Cartão editorial de destaque */}
          <button
            type="button"
            onClick={() => onIrPara('processos')}
            className="group flex-1 rounded-[22px] bg-gradient-to-br from-[#2b313b] via-[#232830] to-[#3f2c27] text-white p-4 flex items-center justify-between text-left transition hover:brightness-105 cursor-pointer"
          >
            <div>
              <span className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2.5 py-0.5 text-[10px] font-medium uppercase tracking-wider text-[#f3b39f]">
                <Sparkles className="w-3 h-3" /> DataJud + DJEN
              </span>
              <div className="mt-2 text-sm font-semibold leading-snug">
                Monitoramento oficial ativo
              </div>
            </div>
            <span className="w-9 h-9 rounded-full bg-white/15 flex items-center justify-center shrink-0 group-hover:bg-[#e07a5f] transition">
              <ArrowUpRight className="w-4 h-4" />
            </span>
          </button>
        </div>
      </div>

      {/* Faixa 2 — Bento Grid: Gráfico semanal + Tabela à esquerda | Alertas do Radar à direita */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-8 space-y-5">
          {/* Gráfico de pílulas dos próximos 7 dias (Ref 1) */}
          <section className="card-superficie rounded-[26px] p-6">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
              <div>
                <h2 className="text-base font-semibold text-[#1c2026]">Prazos na semana</h2>
                <p className="text-xs text-neutral-500">Distribuição de vencimentos abertos nos próximos dias</p>
              </div>
              <button
                type="button"
                onClick={() => onIrPara('prazos')}
                className="rounded-full border border-black/10 px-3 py-1 text-xs font-medium text-neutral-600 hover:border-[#e07a5f] hover:text-[#1c2026] transition cursor-pointer"
              >
                Abrir calendário →
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-5 items-end">
              <div className="sm:col-span-4 rounded-2xl bg-[#faf9f7] border border-black/[0.05] p-4">
                <div className="text-3xl font-semibold tabular-nums text-[#1c2026]">
                  {barrasSemana.totalSemana}
                </div>
                <div className="text-xs text-neutral-500 mt-0.5">prazos nesta janela</div>
                <div className="mt-3 inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200/70 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700">
                  {prazosCumpridos.length} já cumpridos
                </div>
              </div>

              <div className="sm:col-span-8 grid grid-cols-7 gap-2.5 items-end pt-2">
                {barrasSemana.lista.map((b) => {
                  const alturaPct = b.qtd === 0 ? 22 : Math.max(42, Math.round((b.qtd / barrasSemana.max) * 100));
                  return (
                    <div key={b.iso} className="flex flex-col items-center gap-2">
                      <div className="w-full h-32 flex flex-col items-center justify-end gap-1.5">
                        {b.qtd > 0 && (
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-semibold tabular-nums leading-none ${
                              b.ehHoje
                                ? 'bg-[#1c2026] text-white'
                                : 'bg-[#f3f1ec] text-neutral-700'
                            }`}
                          >
                            {b.qtd}
                          </span>
                        )}
                        <div
                          style={{ height: `${Math.round(alturaPct * 0.78)}%` }}
                          className={`w-full max-w-[38px] rounded-full transition-all ${
                            b.ehHoje
                              ? 'barra-hachurada border border-[#e07a5f]/50'
                              : b.qtd > 0
                                ? 'bg-[#e07a5f]/85 hover:bg-[#e07a5f]'
                                : 'bg-[#f1efe9]'
                          }`}
                        />
                      </div>
                      <div className="text-center leading-tight">
                        <div
                          className={`text-[11px] font-medium ${
                            b.ehHoje ? 'text-[#e07a5f] font-semibold' : 'text-neutral-500'
                          }`}
                        >
                          {b.dia}
                        </div>
                        <div className="text-[10px] text-neutral-400 tabular-nums">{b.num}</div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </section>

          {/* Tabela de Atenção Imediata (Ref 1 Performance Analytics) */}
          <section className="card-superficie rounded-[26px] p-6">
            <div className="flex items-center justify-between gap-3 mb-4">
              <div>
                <h2 className="text-base font-semibold text-[#1c2026]">Fila de atenção do Radar</h2>
                <p className="text-xs text-neutral-500">
                  Ordenada automaticamente por urgência pela API
                </p>
              </div>
              <span className="rounded-full bg-[#f3f1ec] px-3 py-1 text-xs font-medium text-neutral-700 tabular-nums">
                {itensFiltrados.length} {itensFiltrados.length === 1 ? 'item' : 'itens'}
              </span>
            </div>

            {!carregando && itensFiltrados.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-black/10 py-10 text-center">
                <CheckCircle2 className="w-7 h-7 mx-auto text-[#e07a5f] mb-2" />
                <p className="text-sm font-medium text-[#1c2026]">Tudo limpo por aqui</p>
                <p className="text-xs text-neutral-500 mt-1">
                  Novos contatos, prazos e movimentações aparecem automaticamente nesta lista.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-black/[0.06] text-[11px] font-medium uppercase tracking-wider text-neutral-400">
                      <th className="py-2.5 pr-3">Item</th>
                      <th className="py-2.5 px-3">Tipo</th>
                      <th className="py-2.5 px-3">Quando</th>
                      <th className="py-2.5 px-3">Status</th>
                      <th className="py-2.5 pl-3 text-right">Ação</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black/[0.05] text-xs">
                    {itensFiltrados.slice(0, 8).map((item) => {
                      const cli = textoDe(item.cliente);
                      const proc = numeroDe(item.processo);
                      const urg = DOT_URGENCIA[item.urgencia] || DOT_URGENCIA.baixa;
                      const [tipo] = item.id.split(':');
                      const podeAcaoRapida =
                        (tipo === 'prazo' && sessao.permissoes.advogado) ||
                        tipo === 'lead' ||
                        (tipo === 'movimentacao' && sessao.permissoes.juridico);
                      const rotuloAcao =
                        tipo === 'prazo'
                          ? 'Cumprir'
                          : tipo === 'lead'
                            ? 'Virar cliente'
                            : 'Vista';

                      return (
                        <tr key={item.id} className="hover:bg-[#faf9f7] transition">
                          <td className="py-3 pr-2 max-w-[230px]">
                            <div className="font-medium text-sm text-[#1c2026] leading-snug truncate">{item.titulo}</div>
                            {(cli || proc) && (
                              <div className="text-[11px] text-neutral-500 mt-0.5 truncate">
                                {[cli, proc].filter(Boolean).join(' · ')}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-2 whitespace-nowrap">
                            <span className="rounded-full bg-[#f3f1ec] px-2.5 py-1 text-[11px] font-medium text-neutral-700">
                              {LABEL_TIPO[item.tipo] || item.tipo}
                            </span>
                          </td>
                          <td className="py-3 px-2 whitespace-nowrap text-[11px] text-neutral-600 tabular-nums">
                            {item.motivo || (item.quando ? formatarDataDiaMes(item.quando) : '—')}
                          </td>
                          <td className="py-3 px-2 whitespace-nowrap">
                            <span className={`inline-flex items-center gap-1.5 text-[11px] font-medium ${urg.texto}`}>
                              <span className={`w-2 h-2 rounded-full ${urg.dot}`} />
                              {urg.label}
                            </span>
                          </td>
                          <td className="py-3 pl-2 text-right whitespace-nowrap">
                            {podeAcaoRapida ? (
                              <button
                                type="button"
                                disabled={acaoEmCurso === item.id}
                                onClick={() => void acaoRapida(item)}
                                className="inline-flex items-center gap-1 rounded-full border border-black/10 bg-white px-3 py-1 text-xs font-medium text-[#1c2026] hover:border-[#e07a5f] hover:text-[#e07a5f] transition cursor-pointer disabled:opacity-50"
                              >
                                <Check className="w-3 h-3" />
                                {acaoEmCurso === item.id ? '...' : rotuloAcao}
                              </button>
                            ) : (
                              <span className="text-xs text-neutral-400">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>

        {/* Coluna direita: Radar de Urgências / Insights (Ref 1) */}
        <aside className="lg:col-span-4 space-y-4">
          <section className="card-superficie rounded-[26px] p-5 space-y-3.5">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-[#1c2026]">Destaques de hoje</h2>
              <span className="text-xs text-neutral-400">{formatarDataDiaMes(hojeIso())}</span>
            </div>

            {alertasDestaque.map((a) => {
              const Icone = a.icone;
              return (
                <div
                  key={a.id}
                  className="rounded-2xl bg-[#faf9f7] border border-black/[0.05] p-4 space-y-2.5"
                >
                  <div className="flex items-center gap-2.5">
                    <span className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 ${a.tomIcone}`}>
                      <Icone className="w-3.5 h-3.5" />
                    </span>
                    <h3 className="text-sm font-semibold text-[#1c2026] leading-snug">{a.titulo}</h3>
                  </div>
                  <p className="text-xs text-neutral-600 leading-relaxed">{a.descricao}</p>
                  <button
                    type="button"
                    onClick={() => onIrPara(a.destino)}
                    className="text-xs font-semibold text-[#e07a5f] hover:text-[#c46247] transition cursor-pointer"
                  >
                    Ver detalhes →
                  </button>
                </div>
              );
            })}
          </section>

          {/* Atalhos rápidos */}
          <section className="card-superficie rounded-[26px] p-5 space-y-3">
            <h3 className="text-sm font-semibold text-[#1c2026]">Acesso rápido</h3>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => onIrPara('clientes')}
                className="rounded-2xl bg-[#faf9f7] hover:bg-[#f8eadc]/60 border border-black/[0.05] p-3 text-left transition cursor-pointer"
              >
                <Users className="w-4 h-4 text-[#e07a5f] mb-1.5" />
                <div className="text-xs font-semibold text-[#1c2026]">Clientes & Leads</div>
                <div className="text-[11px] text-neutral-500">{totalLeads} aguardando</div>
              </button>
              <button
                type="button"
                onClick={() => onIrPara('documentos')}
                className="rounded-2xl bg-[#faf9f7] hover:bg-[#dde9fb]/60 border border-black/[0.05] p-3 text-left transition cursor-pointer"
              >
                <FileText className="w-4 h-4 text-[#28538e] mb-1.5" />
                <div className="text-xs font-semibold text-[#1c2026]">Documentos</div>
                <div className="text-[11px] text-neutral-500">Pendências & cobrança</div>
              </button>
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
}

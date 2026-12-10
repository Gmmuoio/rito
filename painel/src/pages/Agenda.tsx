import { Pagina, Topo } from '../ui/kit';
import { SeletorCliente } from '../components/SeletorCliente';
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import {
  AlertTriangle,
  Calendar as CalendarIcon,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  MapPin,
  MessageCircle,
  Pencil,
  Phone,
  Plus,
  RotateCcw,
  Send,
  Video,
  X,
  XCircle,
} from 'lucide-react';
import {
  clientesApi,
  equipeApi,
  ErroApi,
  processosApi,
  type Cliente,
  type MembroEquipe,
  type ProcessoResumo,
  type SessaoRito,
} from '../lib/api';
import {
  compromissosApi,
  tarefasApi,
  type AcaoCompromisso,
  type AcaoTarefa,
  type Compromisso,
  type DadosCompromisso,
  type DetalheCompromisso,
  type ModalidadeCompromisso,
  type SituacaoCompromisso,
  type SituacaoTarefa,
  type Tarefa,
  type TipoCompromisso,
} from '../lib/api-agenda';
import {
  diffDiasIso,
  formatarDataCurta,
  formatarDataDiaMes,
  formatarRelativoPrazo,
  hojeIso,
  iniciais,
  somarDiasIso,
  tomAvatar,
} from '../lib/format';

// ---------------------------------------------------------------- rótulos e estilos
const ROTULO_TIPO: Record<TipoCompromisso, string> = {
  atendimento: 'Atendimento',
  audiencia: 'Audiência',
  pericia: 'Perícia',
  outro: 'Outro',
};
const ESTILO_TIPO: Record<TipoCompromisso, string> = {
  atendimento: 'bg-[var(--r-sup-3)] border-[var(--r-borda-forte)] text-[var(--r-tinta)]',
  audiencia: 'bg-[color-mix(in_srgb,var(--sl-acento)_12%,transparent)] border-[color-mix(in_srgb,var(--sl-acento)_30%,transparent)] text-[var(--sl-acento)]',
  pericia: 'bg-[var(--r-sup-3)] border-[var(--r-borda-forte)] text-[#2f343c]',
  outro: 'bg-[#f3f1ec] border-black/[0.08] text-[#1c2026]',
};
const ROTULO_MODALIDADE: Record<ModalidadeCompromisso, string> = {
  presencial: 'Presencial',
  online: 'On-line',
  telefone: 'Telefone',
};
const ROTULO_SITUACAO: Record<SituacaoCompromisso, string> = {
  agendado: 'Agendado',
  confirmado: 'Confirmado',
  remarcar: 'Pediu remarcação',
  cancelado: 'Cancelado',
  realizado: 'Realizado',
};
const ESTILO_SITUACAO: Record<SituacaoCompromisso, string> = {
  agendado: 'bg-[var(--k-campo)] text-[var(--sl-tinta)]',
  confirmado: 'bg-emerald-600/15 text-emerald-800',
  remarcar: 'bg-amber-600/15 text-amber-800',
  cancelado: 'bg-neutral-500/15 text-neutral-600',
  realizado: 'bg-[#1c2026]/10 text-[#1c2026]',
};
const ROTULO_FILA: Record<string, string> = {
  pendente: 'Lembrete na fila',
  enviada: 'Lembrete enviado',
  erro: 'Lembrete com erro',
  cancelada: 'Lembrete cancelado',
};
const ROTULO_SITUACAO_TAREFA: Record<SituacaoTarefa, string> = {
  aberta: 'Aberta',
  concluida: 'Concluída',
  cancelada: 'Cancelada',
};
const DIAS_SEMANA_CURTO = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

const CLS_INPUT =
  'w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3.5 py-2.5 text-sm focus:outline-none focus:bg-white focus:border-[#1c2026]';
const CLS_BTN_PRIMARIO =
  'inline-flex items-center justify-center gap-1.5 rounded-full bg-[#1c2026] hover:bg-black text-white px-4 py-2 text-xs font-medium transition cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed';
const CLS_BTN_SECUNDARIO =
  'inline-flex items-center justify-center gap-1.5 rounded-full border border-black/[0.08] bg-white hover:border-[#1c2026] text-[#1c2026] px-4 py-2 text-xs font-medium transition cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed';

// ---------------------------------------------------------------- datas (fuso do navegador)
function isoLocal(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
/** meia-noite local de um dia AAAA-MM-DD, em ISO UTC para a API */
function inicioDoDiaIso(dia: string): string {
  const [y, m, d] = dia.split('-').map(Number);
  return new Date(y, m - 1, d, 0, 0, 0).toISOString();
}
function horaCurta(iso: string): string {
  return new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}
/** ISO -> valor de <input type="datetime-local"> */
function paraInputDataHora(iso: string): string {
  const d = new Date(iso);
  return `${isoLocal(d)}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
function erroTexto(err: unknown, padrao: string): string {
  return err instanceof ErroApi ? err.message : padrao;
}

function IconeModalidade({ m, className }: { m: ModalidadeCompromisso; className?: string }) {
  if (m === 'online') return <Video className={className} />;
  if (m === 'telefone') return <Phone className={className} />;
  return <MapPin className={className} />;
}

function AlertaErro({ texto, onFechar }: { texto: string; onFechar?: () => void }) {
  return (
    <div className="flex items-start gap-2.5 rounded-2xl bg-red-50 border border-red-200 p-3.5 text-sm text-red-800">
      <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
      <span className="flex-1">{texto}</span>
      {onFechar && (
        <button type="button" onClick={onFechar} className="cursor-pointer" aria-label="Fechar">
          <X className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );
}

function AlertaSucesso({ texto, onFechar }: { texto: string; onFechar: () => void }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-2xl bg-[#dff2ea] border border-[#bde3d3] px-4 py-3 text-xs font-medium text-[#174f3d]">
      <span>{texto}</span>
      <button type="button" onClick={onFechar} className="cursor-pointer" aria-label="Fechar">
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}

function Modal({ titulo, onFechar, children }: { titulo: string; onFechar: () => void; children: ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 bg-black/35 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="w-full max-w-xl max-h-[92vh] overflow-y-auto rounded-[26px] bg-white p-6 shadow-xl border border-black/10 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-lg font-semibold text-[#1c2026]">{titulo}</h3>
          <button type="button" onClick={onFechar} aria-label="Fechar" className="p-1.5 rounded-full hover:bg-neutral-100 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function Campo({ rotulo, children }: { rotulo: string; children: ReactNode }) {
  return (
    <div>
      <label className="block text-xs font-medium text-neutral-600 mb-1">{rotulo}</label>
      {children}
    </div>
  );
}

function Linha({ rotulo, children }: { rotulo: string; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <span className="text-neutral-400 shrink-0">{rotulo}</span>
      <span className="font-medium text-[#1c2026] text-right min-w-0 break-words">{children}</span>
    </div>
  );
}

// ---------------------------------------------------------------- página
interface Props {
  sessao: SessaoRito;
  buscaGlobal: string;
}

export function PaginaAgenda({ sessao, buscaGlobal }: Props) {
  const [aba, setAba] = useState<'agenda' | 'tarefas'>('agenda');
  const [clientes, setClientes] = useState<Cliente[]>([]);
  const [processos, setProcessos] = useState<ProcessoResumo[]>([]);
  const [equipe, setEquipe] = useState<MembroEquipe[]>([]);

  useEffect(() => {
    clientesApi.listar().then((r) => setClientes(r.clientes)).catch(() => setClientes([]));
    processosApi.listar().then((r) => setProcessos(r.processos)).catch(() => setProcessos([]));
    equipeApi.listar().then((r) => setEquipe(r.equipe.filter((m) => m.ativo))).catch(() => setEquipe([]));
  }, []);

  return (
    <Pagina>
      <Topo
        titulo={aba === 'agenda' ? 'Agenda' : 'Tarefas'}
        acoes={
          <nav className="k-abas" aria-label="Agenda ou tarefas">
            <button type="button" data-ativo={aba === 'agenda'} onClick={() => setAba('agenda')}><CalendarIcon className="w-3.5 h-3.5" /> Agenda</button>
            <button type="button" data-ativo={aba === 'tarefas'} onClick={() => setAba('tarefas')}><ClipboardList className="w-3.5 h-3.5" /> Tarefas</button>
          </nav>
        }
      />

      {aba === 'agenda' ? (
        <AbaCompromissos
          sessao={sessao}
          buscaGlobal={buscaGlobal}
          clientes={clientes}
          processos={processos}
          equipe={equipe}
        />
      ) : (
        <AbaTarefas
          sessao={sessao}
          buscaGlobal={buscaGlobal}
          clientes={clientes}
          processos={processos}
          equipe={equipe}
        />
      )}
    </Pagina>
  );
}

interface PropsAba {
  sessao: SessaoRito;
  buscaGlobal: string;
  clientes: Cliente[];
  processos: ProcessoResumo[];
  equipe: MembroEquipe[];
}

// ================================================================ AGENDA
interface FormCompromisso {
  tipo: TipoCompromisso;
  cliente_id: string;
  inicio: string; // datetime-local
  processo_id: string;
  responsavel_id: string;
  titulo: string;
  modalidade: ModalidadeCompromisso;
  local: string;
  instrucoes: string;
  observacoes: string;
}

function formVazio(responsavelId: number | null): FormCompromisso {
  const amanha = somarDiasIso(hojeIso(), 1);
  return {
    tipo: 'atendimento',
    cliente_id: '',
    inicio: `${amanha}T14:00`,
    processo_id: '',
    responsavel_id: responsavelId ? String(responsavelId) : '',
    titulo: '',
    modalidade: 'presencial',
    local: '',
    instrucoes: '',
    observacoes: '',
  };
}

function formDoCompromisso(c: Compromisso): FormCompromisso {
  return {
    tipo: c.tipo,
    cliente_id: String(c.cliente_id),
    inicio: paraInputDataHora(c.inicio),
    processo_id: c.processo_id ? String(c.processo_id) : '',
    responsavel_id: c.responsavel_id ? String(c.responsavel_id) : '',
    titulo: c.titulo ?? '',
    modalidade: c.modalidade,
    local: c.local ?? '',
    instrucoes: c.instrucoes ?? '',
    observacoes: c.observacoes ?? '',
  };
}

function AbaCompromissos({ sessao, buscaGlobal, clientes, processos, equipe }: PropsAba) {
  const hoje = hojeIso();
  const [visao, setVisao] = useState<'semana' | 'lista'>('semana');
  const [semana, setSemana] = useState(0); // deslocamento em semanas a partir da atual
  const [filtroCliente, setFiltroCliente] = useState('');
  const [mostrarEncerrados, setMostrarEncerrados] = useState(true);
  const [lista, setLista] = useState<Compromisso[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);

  const [selecionadoId, setSelecionadoId] = useState<number | null>(null);
  const [detalhe, setDetalhe] = useState<DetalheCompromisso | null>(null);
  const [carregandoDetalhe, setCarregandoDetalhe] = useState(false);
  const [ocupado, setOcupado] = useState(false);

  const [modal, setModal] = useState<null | { modo: 'novo' } | { modo: 'editar'; original: Compromisso }>(null);
  const [form, setForm] = useState<FormCompromisso>(() => formVazio(sessao.permissoes.juridico ? sessao.usuario.id : null));
  const [salvando, setSalvando] = useState(false);
  const [erroModal, setErroModal] = useState<string | null>(null);

  // período consultado
  const inicioSemana = useMemo(() => {
    const dt = new Date(`${hoje}T12:00:00Z`);
    return somarDiasIso(hoje, -dt.getUTCDay() + semana * 7);
  }, [hoje, semana]);
  const periodo = useMemo(
    () =>
      visao === 'semana'
        ? { de: inicioDoDiaIso(inicioSemana), ate: inicioDoDiaIso(somarDiasIso(inicioSemana, 7)) }
        : { de: inicioDoDiaIso(somarDiasIso(hoje, -7)), ate: inicioDoDiaIso(somarDiasIso(hoje, 61)) },
    [visao, inicioSemana, hoje],
  );

  async function carregar() {
    setCarregando(true);
    setErro(null);
    try {
      const r = await compromissosApi.listar({
        de: periodo.de,
        ate: periodo.ate,
        cliente: filtroCliente ? Number(filtroCliente) : undefined,
      });
      setLista(r.compromissos);
    } catch (err) {
      setErro(erroTexto(err, 'Erro ao carregar a agenda.'));
    } finally {
      setCarregando(false);
    }
  }

  async function carregarDetalhe(id: number) {
    setCarregandoDetalhe(true);
    try {
      setDetalhe(await compromissosApi.detalhe(id));
    } catch (err) {
      setDetalhe(null);
      setErro(erroTexto(err, 'Erro ao abrir o compromisso.'));
    } finally {
      setCarregandoDetalhe(false);
    }
  }

  useEffect(() => {
    void carregar();
  }, [periodo, filtroCliente]);

  useEffect(() => {
    if (selecionadoId === null) {
      setDetalhe(null);
      return;
    }
    void carregarDetalhe(selecionadoId);
  }, [selecionadoId]);

  const filtrados = useMemo(() => {
    const q = buscaGlobal.trim().toLowerCase();
    return lista.filter((c) => {
      if (!mostrarEncerrados && (c.situacao === 'cancelado' || c.situacao === 'realizado')) return false;
      if (!q) return true;
      return [c.cliente_nome, c.numero_cnj, c.titulo, c.local, c.quando, ROTULO_TIPO[c.tipo], ROTULO_SITUACAO[c.situacao]]
        .filter(Boolean)
        .some((s) => String(s).toLowerCase().includes(q));
    });
  }, [lista, buscaGlobal, mostrarEncerrados]);

  const dias = useMemo(
    () =>
      Array.from({ length: 7 }, (_, i) => {
        const iso = somarDiasIso(inicioSemana, i);
        return {
          iso,
          rotulo: DIAS_SEMANA_CURTO[i],
          dia: iso.slice(8, 10),
          ehHoje: iso === hoje,
          itens: filtrados.filter((c) => isoLocal(new Date(c.inicio)) === iso),
        };
      }),
    [filtrados, inicioSemana, hoje],
  );

  const metricas = useMemo(() => {
    const ativos = lista.filter((c) => c.situacao !== 'cancelado' && c.situacao !== 'realizado');
    return {
      total: ativos.length,
      audiencias: ativos.filter((c) => c.tipo === 'audiencia' || c.tipo === 'pericia').length,
      confirmados: ativos.filter((c) => c.situacao === 'confirmado').length,
      remarcar: ativos.filter((c) => c.situacao === 'remarcar').length,
    };
  }, [lista]);

  function abrirNovo() {
    setForm(formVazio(sessao.permissoes.juridico ? sessao.usuario.id : null));
    setErroModal(null);
    setModal({ modo: 'novo' });
  }
  function abrirEdicao(c: Compromisso) {
    setForm(formDoCompromisso(c));
    setErroModal(null);
    setModal({ modo: 'editar', original: c });
  }

  const inicioMudou =
    modal?.modo === 'editar' && form.inicio !== paraInputDataHora(modal.original.inicio);

  async function salvar(e: FormEvent) {
    e.preventDefault();
    if (!modal) return;
    if (!form.cliente_id) {
      setErroModal('Escolha o cliente.');
      return;
    }
    const data = new Date(form.inicio);
    if (!form.inicio || Number.isNaN(data.getTime())) {
      setErroModal('Informe a data e a hora.');
      return;
    }
    const dados: DadosCompromisso = {
      tipo: form.tipo,
      cliente_id: Number(form.cliente_id),
      processo_id: form.processo_id ? Number(form.processo_id) : null,
      responsavel_id: form.responsavel_id ? Number(form.responsavel_id) : null,
      titulo: form.titulo.trim() || null,
      modalidade: form.modalidade,
      local: form.local.trim() || null,
      instrucoes: form.instrucoes.trim() || null,
      observacoes: form.observacoes.trim() || null,
    };
    setSalvando(true);
    setErroModal(null);
    try {
      if (modal.modo === 'novo') {
        const r = await compromissosApi.criar({ ...dados, tipo: form.tipo, cliente_id: Number(form.cliente_id), inicio: data.toISOString() });
        setAviso(`${ROTULO_TIPO[r.compromisso.tipo]} marcado para ${r.compromisso.quando}.`);
        setModal(null);
        await carregar();
        setSelecionadoId(r.compromisso.id);
      } else {
        // só manda `inicio` se mudou: mandar o mesmo horário também cancelaria o lembrete
        const r = await compromissosApi.atualizar(modal.original.id, inicioMudou ? { ...dados, inicio: data.toISOString() } : dados);
        setAviso(
          inicioMudou
            ? `Compromisso remarcado para ${r.compromisso.quando}. O lembrete antigo foi cancelado e um novo sai na nova antecedência.`
            : 'Compromisso atualizado.',
        );
        setModal(null);
        await carregar();
        await carregarDetalhe(modal.original.id);
      }
    } catch (err) {
      setErroModal(erroTexto(err, 'Erro ao salvar o compromisso.'));
    } finally {
      setSalvando(false);
    }
  }

  async function executar(id: number, acao: AcaoCompromisso) {
    setOcupado(true);
    setErro(null);
    try {
      const r = await compromissosApi.acao(id, acao);
      const msg: Record<AcaoCompromisso, string> = {
        confirmar: 'Compromisso confirmado.',
        cancelar: 'Compromisso cancelado. Lembretes pendentes foram retirados da fila.',
        realizado: 'Compromisso marcado como realizado.',
        reabrir: 'Compromisso reaberto (agendado).',
      };
      setAviso(`${msg[acao]} ${r.compromisso.quando ? `(${r.compromisso.quando})` : ''}`.trim());
      await carregar();
      await carregarDetalhe(id);
    } catch (err) {
      setErro(erroTexto(err, 'Erro ao atualizar o compromisso.'));
    } finally {
      setOcupado(false);
    }
  }

  async function enviarLembrete(id: number) {
    setOcupado(true);
    setErro(null);
    try {
      const r = await compromissosApi.enviarLembrete(id);
      setAviso(r.aviso);
      await carregar();
      await carregarDetalhe(id);
    } catch (err) {
      setErro(erroTexto(err, 'Erro ao enviar o lembrete.'));
    } finally {
      setOcupado(false);
    }
  }

  const sel = detalhe && detalhe.compromisso.id === selecionadoId ? detalhe.compromisso : null;
  const nomeResponsavel = (id: number | null) => (id ? equipe.find((m) => m.id === id)?.nome ?? null : null);
  const numeroProcesso = (c: Compromisso) =>
    c.numero_cnj ?? (c.processo_id ? processos.find((p) => p.id === c.processo_id)?.numero_cnj ?? null : null);

  // ---- grade de horas da semana
  const HORA_PX = 64;
  const minutosDoDia = (iso: string) => { const d = new Date(iso); return d.getHours() * 60 + d.getMinutes(); };
  const [agoraMin, setAgoraMin] = useState(() => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); });
  useEffect(() => {
    const t = setInterval(() => { const d = new Date(); setAgoraMin(d.getHours() * 60 + d.getMinutes()); }, 60_000);
    return () => clearInterval(t);
  }, []);
  const faixa = useMemo(() => {
    const todos = dias.flatMap((d) => d.itens.map((c) => minutosDoDia(c.inicio)));
    const de = Math.min(8, ...todos.map((m) => Math.floor(m / 60)));
    const ate = Math.max(19, ...todos.map((m) => Math.ceil(m / 60) + 1));
    return { de, ate: Math.min(24, ate) };
  }, [dias]);
  const horas = Array.from({ length: faixa.ate - faixa.de }, (_, i) => faixa.de + i);
  // compromissos que se sobrepõem dividem a coluna (cada um dura 1h na grade)
  const raias = (itens: Compromisso[]) => {
    const ord = [...itens].sort((x, y) => minutosDoDia(x.inicio) - minutosDoDia(y.inicio));
    const fimRaia: number[] = [];
    const pos = new Map<number, { raia: number; total: number }>();
    let grupo: number[] = []; let fimGrupo = -1;
    const fecharGrupo = () => { const total = Math.max(1, ...grupo.map((id) => pos.get(id)!.raia + 1)); grupo.forEach((id) => { pos.get(id)!.total = total; }); grupo = []; fimRaia.length = 0; };
    for (const c of ord) {
      const ini = minutosDoDia(c.inicio); const fim = ini + 60;
      if (ini >= fimGrupo && grupo.length) fecharGrupo();
      let r = fimRaia.findIndex((f) => f <= ini); if (r < 0) r = fimRaia.length;
      fimRaia[r] = fim; pos.set(c.id, { raia: r, total: 1 }); grupo.push(c.id); fimGrupo = Math.max(fimGrupo, fim);
    }
    if (grupo.length) fecharGrupo();
    return pos;
  };
  const novoEm = (dia: string, hora: number) => {
    const f = formVazio(sessao.permissoes.juridico ? sessao.usuario.id : null);
    setForm({ ...f, inicio: `${dia}T${String(hora).padStart(2, '0')}:00`, cliente_id: filtroCliente });
    setErroModal(null); setModal({ modo: 'novo' });
  };
  const listaClientes = clientes.map((c) => ({ id: c.id, nome: c.nome, documento: c.cpf_cnpj }));

  function evento(c: Compromisso, pos: { raia: number; total: number } | undefined) {
    const ini = minutosDoDia(c.inicio);
    const encerrado = c.situacao === 'cancelado' || c.situacao === 'realizado';
    const p = pos ?? { raia: 0, total: 1 };
    return (
      <button key={c.id} type="button" onClick={() => setSelecionadoId(c.id)}
        className="k-ev" data-tipo={c.tipo} data-encerrado={encerrado} data-cancelado={c.situacao === 'cancelado'} data-sel={selecionadoId === c.id}
        style={{ top: ((ini - faixa.de * 60) / 60) * HORA_PX + 7, height: HORA_PX - 9, left: `calc(${(p.raia / p.total) * 100}% + 3px)`, width: `calc(${100 / p.total}% - 6px)` }}>
        <span className="k-ev-topo">
          <span className="tabular-nums">{horaCurta(c.inicio)}</span>
          <IconeModalidade m={c.modalidade} className="w-3 h-3 shrink-0" />
          {c.situacao === 'confirmado' && <span className="k-ev-ok" title="Cliente confirmou" />}
          {c.situacao === 'remarcar' && <span className="k-ev-alerta" title="Pediu remarcação" />}
        </span>
        <b>{c.titulo || ROTULO_TIPO[c.tipo]}</b>
        {c.cliente_nome && <small>{c.cliente_nome}</small>}
      </button>
    );
  }

  return (
    <div className="space-y-4">
      {aviso && <AlertaSucesso texto={aviso} onFechar={() => setAviso(null)} />}
      {erro && <AlertaErro texto={erro} onFechar={() => setErro(null)} />}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        <section className="xl:col-span-9 k-grupo k-pasta min-w-0">
          <div className="k-agenda-barra">
            {visao === 'semana' ? (
              <div className="flex items-center gap-1.5">
                <button type="button" className="sl-icone-btn k-icone-borda" onClick={() => setSemana((s) => s - 1)} aria-label="Semana anterior"><ChevronLeft className="w-4 h-4" /></button>
                <button type="button" className="k-botao" data-ativo={semana === 0} onClick={() => setSemana(0)}>Hoje</button>
                <button type="button" className="sl-icone-btn k-icone-borda" onClick={() => setSemana((s) => s + 1)} aria-label="Próxima semana"><ChevronRight className="w-4 h-4" /></button>
                <h2 className="k-agenda-titulo">
                  {formatarDataDiaMes(inicioSemana)} – {formatarDataDiaMes(somarDiasIso(inicioSemana, 6))} <span className="k-suave">{inicioSemana.slice(0, 4)}</span>
                </h2>
              </div>
            ) : <h2 className="k-agenda-titulo">Próximos 60 dias</h2>}
            <div className="flex flex-wrap items-center gap-2 ml-auto">
              <nav className="k-abas" aria-label="Como ver">
                <button type="button" data-ativo={visao === 'semana'} onClick={() => setVisao('semana')}>Semana</button>
                <button type="button" data-ativo={visao === 'lista'} onClick={() => setVisao('lista')}>Lista</button>
              </nav>
              <button type="button" onClick={abrirNovo} className="k-botao k-botao-escuro"><Plus className="w-4 h-4" /> Novo compromisso</button>
            </div>
          </div>

          <div className="k-agenda-opcoes">
            <div className="k-agenda-resumo">
              <span><b>{metricas.total}</b> {visao === 'semana' ? 'na semana' : 'no período'}</span>
              <span><b>{metricas.audiencias}</b> audiências e perícias</span>
              {metricas.confirmados > 0 && <span className="k-texto-ok"><b>{metricas.confirmados}</b> confirmados</span>}
              {metricas.remarcar > 0 && <span className="k-texto-urgente"><b>{metricas.remarcar}</b> pediram remarcação</span>}
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={mostrarEncerrados} onChange={(e) => setMostrarEncerrados(e.target.checked)} className="accent-[var(--sl-tinta)]" />
                Cancelados e realizados
              </label>
              <SeletorCliente clientes={listaClientes} valor={filtroCliente} onChange={setFiltroCliente} />
            </div>
          </div>

          {visao === 'semana' && (
            <div className="k-agenda">
              <div className="k-agenda-cab">
                <span />
                {dias.map((d) => (
                  <span key={d.iso} className="k-agenda-dia" data-hoje={d.ehHoje}>
                    <small>{d.rotulo}</small><b>{d.dia}</b>
                  </span>
                ))}
              </div>
              <div className="k-agenda-corpo" style={{ height: horas.length * HORA_PX }}>
                <div className="k-agenda-horas">
                  {horas.map((h) => <span key={h} style={{ top: (h - faixa.de) * HORA_PX }}>{String(h).padStart(2, '0')}:00</span>)}
                </div>
                {dias.map((d) => {
                  const pos = raias(d.itens);
                  return (
                    <div key={d.iso} className="k-agenda-col" data-hoje={d.ehHoje}>
                      {horas.map((h) => (
                        <button key={h} type="button" className="k-agenda-vaga" style={{ top: (h - faixa.de) * HORA_PX, height: HORA_PX }}
                          onClick={() => novoEm(d.iso, h)} aria-label={`Novo compromisso ${d.rotulo} ${d.dia} às ${h}h`}><Plus className="w-3.5 h-3.5" /></button>
                      ))}
                      {d.itens.map((c) => evento(c, pos.get(c.id)))}
                    </div>
                  );
                })}
                {dias.some((d) => d.ehHoje) && agoraMin >= faixa.de * 60 && agoraMin <= faixa.ate * 60 && (
                  <div className="k-agenda-agora" style={{ top: ((agoraMin - faixa.de * 60) / 60) * HORA_PX }}>
                    <span>{String(Math.floor(agoraMin / 60)).padStart(2, '0')}:{String(agoraMin % 60).padStart(2, '0')}</span>
                  </div>
                )}
              </div>
              {carregando && lista.length === 0 && <div className="k-agenda-carregando">Carregando a agenda…</div>}
            </div>
          )}
          {visao === 'semana' && <div className="k-agenda-legenda"><i data-tipo="atendimento" />Atendimento<i data-tipo="audiencia" />Audiência<i data-tipo="pericia" />Perícia<i data-tipo="outro" />Outro</div>}

          {visao === 'lista' && (
            <div className="space-y-2">
              {!carregando && filtrados.length === 0 && (
                <div className="py-10 text-center text-sm text-neutral-500">Nenhum compromisso neste período.</div>
              )}
              {filtrados.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setSelecionadoId(c.id)}
                  className={`w-full text-left rounded-2xl border p-3.5 flex items-center justify-between gap-3 transition cursor-pointer ${
                    selecionadoId === c.id ? 'bg-[#faf9f7] border-[#1c2026]' : 'bg-white border-black/[0.06] hover:bg-[#faf9f7]'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span
                      className={`w-10 h-10 rounded-xl border flex flex-col items-center justify-center shrink-0 ${ESTILO_TIPO[c.tipo]}`}
                    >
                      <span className="text-[10px] leading-none">{formatarDataDiaMes(isoLocal(new Date(c.inicio))).split(' ')[1]}</span>
                      <span className="text-sm font-semibold leading-none tabular-nums">
                        {isoLocal(new Date(c.inicio)).slice(8, 10)}
                      </span>
                    </span>
                    <div className="min-w-0">
                      <div
                        className={`font-medium text-sm text-[#1c2026] truncate ${
                          c.situacao === 'cancelado' ? 'line-through text-neutral-400' : ''
                        }`}
                      >
                        {ROTULO_TIPO[c.tipo]}
                        {c.titulo ? ` · ${c.titulo}` : ''} — {c.cliente_nome}
                      </div>
                      <div className="text-xs text-neutral-500 mt-0.5 truncate">
                        {[
                          c.quando,
                          ROTULO_MODALIDADE[c.modalidade] + (c.local && c.modalidade === 'presencial' ? `: ${c.local}` : ''),
                          c.numero_cnj,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </div>
                    </div>
                  </div>
                  <div className="text-right shrink-0 space-y-1">
                    <span className={`inline-block rounded-full px-2.5 py-0.5 text-[11px] font-medium ${ESTILO_SITUACAO[c.situacao]}`}>
                      {ROTULO_SITUACAO[c.situacao]}
                    </span>
                    {c.lembrete && (
                      <div className="text-[10px] text-neutral-400">{ROTULO_FILA[c.lembrete] ?? c.lembrete}</div>
                    )}
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>

        {/* Detalhe */}
        <aside className="xl:col-span-3 k-cartao space-y-4 xl:sticky xl:top-4 xl:mt-[18px]">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-[#1c2026]">Detalhes do compromisso</h3>
            {sel && (
              <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${ESTILO_SITUACAO[sel.situacao]}`}>
                {ROTULO_SITUACAO[sel.situacao]}
              </span>
            )}
          </div>

          {!sel ? (
            <div className="py-12 text-center text-xs text-neutral-400">
              <CalendarClock className="w-6 h-6 mx-auto mb-2 opacity-50" />
              {carregandoDetalhe ? 'Carregando...' : 'Clique em um compromisso para ver detalhes, lembrete e ações.'}
            </div>
          ) : (
            <>
              <div>
                <h4 className="text-base font-semibold text-[#1c2026] leading-snug">
                  {ROTULO_TIPO[sel.tipo]}
                  {sel.titulo ? ` · ${sel.titulo}` : ''}
                </h4>
                <p className="text-xs k-suave font-medium mt-0.5">{sel.quando}</p>
                <div className="mt-3 space-y-1.5 text-xs text-neutral-600">
                  <Linha rotulo="Data e hora">
                    <span className="tabular-nums">
                      {formatarDataCurta(isoLocal(new Date(sel.inicio)))} às {horaCurta(sel.inicio)}
                    </span>
                  </Linha>
                  <Linha rotulo="Cliente">{sel.cliente_nome ?? '—'}</Linha>
                  {numeroProcesso(sel) && (
                    <Linha rotulo="Processo">
                      <span className="font-mono text-[11px]">{numeroProcesso(sel)}</span>
                    </Linha>
                  )}
                  <Linha rotulo="Modalidade">
                    <span className="inline-flex items-center gap-1">
                      <IconeModalidade m={sel.modalidade} className="w-3 h-3" />
                      {ROTULO_MODALIDADE[sel.modalidade]}
                    </span>
                  </Linha>
                  {sel.local && (
                    <Linha rotulo={sel.modalidade === 'online' ? 'Link' : 'Local'}>
                      {sel.modalidade === 'online' && /^https?:\/\//.test(sel.local) ? (
                        <a href={sel.local} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-full bg-[#16181d] text-white px-3 py-1 font-medium hover:opacity-90">
                          <Video className="w-3 h-3" /> Entrar na reunião
                        </a>
                      ) : sel.local}
                    </Linha>
                  )}
                  {nomeResponsavel(sel.responsavel_id) && (
                    <Linha rotulo="Responsável">
                      <span className="inline-flex items-center gap-1.5">
                        <span
                          className={`w-5 h-5 rounded-full text-[10px] font-semibold flex items-center justify-center ${tomAvatar(
                            nomeResponsavel(sel.responsavel_id) ?? '',
                          )}`}
                        >
                          {iniciais(nomeResponsavel(sel.responsavel_id))}
                        </span>
                        {nomeResponsavel(sel.responsavel_id)}
                      </span>
                    </Linha>
                  )}
                  {sel.instrucoes && <Linha rotulo="Orientação extra">{sel.instrucoes}</Linha>}
                  {sel.observacoes && (
                    <div className="rounded-xl bg-[#faf9f7] p-2.5 mt-2">
                      <div className="text-[10px] uppercase tracking-wider text-neutral-400 mb-0.5">Observação interna</div>
                      <div className="whitespace-pre-wrap text-[#1c2026]">{sel.observacoes}</div>
                    </div>
                  )}
                </div>
              </div>

              {/* Ações */}
              <div className="pt-3 border-t border-black/[0.06] space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  {(sel.situacao === 'agendado' || sel.situacao === 'remarcar') && (
                    <button type="button" disabled={ocupado} onClick={() => void executar(sel.id, 'confirmar')} className={CLS_BTN_PRIMARIO}>
                      <Check className="w-3.5 h-3.5" />
                      Confirmar
                    </button>
                  )}
                  {sel.situacao !== 'cancelado' && sel.situacao !== 'realizado' && (
                    <button type="button" disabled={ocupado} onClick={() => void executar(sel.id, 'realizado')} className={CLS_BTN_SECUNDARIO}>
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Realizado
                    </button>
                  )}
                  {sel.situacao !== 'cancelado' && sel.situacao !== 'realizado' && (
                    <button type="button" disabled={ocupado} onClick={() => void executar(sel.id, 'cancelar')} className={CLS_BTN_SECUNDARIO}>
                      <XCircle className="w-3.5 h-3.5" />
                      Cancelar
                    </button>
                  )}
                  {sel.situacao !== 'agendado' && (
                    <button type="button" disabled={ocupado} onClick={() => void executar(sel.id, 'reabrir')} className={CLS_BTN_SECUNDARIO}>
                      <RotateCcw className="w-3.5 h-3.5" />
                      Reabrir
                    </button>
                  )}
                  <button type="button" disabled={ocupado} onClick={() => abrirEdicao(sel)} className={CLS_BTN_SECUNDARIO}>
                    <Pencil className="w-3.5 h-3.5" />
                    Editar
                  </button>
                </div>
              </div>

              {/* Lembrete pelo WhatsApp */}
              <div className="pt-3 border-t border-black/[0.06] space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-neutral-400">
                    <MessageCircle className="w-3.5 h-3.5" />
                    Lembrete pelo WhatsApp
                  </div>
                  {sel.situacao === 'agendado' && sel.whatsapp_autorizado && (
                    <button
                      type="button"
                      disabled={ocupado}
                      onClick={() => void enviarLembrete(sel.id)}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[#1c2026] hover:underline cursor-pointer disabled:opacity-60"
                    >
                      <Send className="w-3.5 h-3.5" />
                      Enviar lembrete agora
                    </button>
                  )}
                </div>
                {!sel.whatsapp_autorizado ? (
                  <p className="text-xs text-amber-800 bg-amber-50 rounded-xl px-3 py-2">
                    O cliente não autorizou receber mensagens pelo WhatsApp: nenhum lembrete será enviado.
                  </p>
                ) : sel.situacao !== 'agendado' ? (
                  <p className="text-xs text-neutral-500">Só compromisso agendado (ainda sem resposta) recebe lembrete.</p>
                ) : null}
                {detalhe && (
                  <div className="rounded-2xl bg-[#dff2ea]/60 border border-[#bde3d3] p-3 text-xs text-[#174f3d] whitespace-pre-wrap break-words leading-relaxed">
                    {detalhe.previa_lembrete}
                  </div>
                )}
                {detalhe && detalhe.fila.length > 0 && (
                  <ul className="space-y-1">
                    {detalhe.fila.map((f) => (
                      <li key={f.id} className="flex items-start justify-between gap-2 text-[11px] text-neutral-500">
                        <span>
                          {ROTULO_FILA[f.situacao] ?? f.situacao}
                          {f.erro ? ` — ${f.erro}` : ''}
                        </span>
                        <span className="tabular-nums shrink-0">
                          {formatarDataCurta(isoLocal(new Date(f.enviada_em ?? f.criado_em)))}{' '}
                          {horaCurta(f.enviada_em ?? f.criado_em)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </>
          )}
        </aside>
      </div>

      {modal && (
        <Modal titulo={modal.modo === 'novo' ? 'Novo compromisso' : 'Editar compromisso'} onFechar={() => setModal(null)}>
          <form onSubmit={salvar} className="space-y-3.5">
            {erroModal && <AlertaErro texto={erroModal} />}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Campo rotulo="Tipo">
                <select
                  value={form.tipo}
                  onChange={(e) => setForm((f) => ({ ...f, tipo: e.target.value as TipoCompromisso }))}
                  className={CLS_INPUT}
                >
                  {(Object.keys(ROTULO_TIPO) as TipoCompromisso[]).map((t) => (
                    <option key={t} value={t}>
                      {ROTULO_TIPO[t]}
                    </option>
                  ))}
                </select>
              </Campo>
              <Campo rotulo="Data e hora">
                <input
                  type="datetime-local"
                  required
                  value={form.inicio}
                  onChange={(e) => setForm((f) => ({ ...f, inicio: e.target.value }))}
                  className={CLS_INPUT}
                />
              </Campo>
            </div>
            {modal.modo === 'editar' && (
              <p
                className={`text-xs rounded-xl px-3 py-2 ${
                  inicioMudou ? 'bg-amber-50 text-amber-800 border border-amber-200' : 'text-neutral-500'
                }`}
              >
                Mudar a data ou a hora cancela o lembrete já programado e volta o compromisso para “agendado”; um novo
                lembrete sai na nova antecedência.
              </p>
            )}
            <div className="block">
              <span className="block text-xs font-medium text-neutral-600 mb-1.5">Cliente</span>
              <SeletorCliente largo obrigatorio clientes={clientes.map((c) => ({ id: c.id, nome: c.nome, documento: c.whatsapp_autorizado === false ? 'sem WhatsApp autorizado' : c.cpf_cnpj }))} valor={form.cliente_id}
                onChange={(id) => setForm((f) => ({ ...f, cliente_id: id }))} />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Campo rotulo="Processo (opcional)">
                <select
                  value={form.processo_id}
                  onChange={(e) => setForm((f) => ({ ...f, processo_id: e.target.value }))}
                  className={CLS_INPUT}
                >
                  <option value="">Sem processo</option>
                  {processos.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.numero_cnj}
                    </option>
                  ))}
                </select>
              </Campo>
              <Campo rotulo="Responsável (opcional)">
                <select
                  value={form.responsavel_id}
                  onChange={(e) => setForm((f) => ({ ...f, responsavel_id: e.target.value }))}
                  className={CLS_INPUT}
                >
                  <option value="">Ninguém</option>
                  {equipe.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.nome}
                    </option>
                  ))}
                </select>
              </Campo>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Campo rotulo="Modalidade">
                <select
                  value={form.modalidade}
                  onChange={(e) => setForm((f) => ({ ...f, modalidade: e.target.value as ModalidadeCompromisso }))}
                  className={CLS_INPUT}
                >
                  {(Object.keys(ROTULO_MODALIDADE) as ModalidadeCompromisso[]).map((m) => (
                    <option key={m} value={m}>
                      {ROTULO_MODALIDADE[m]}
                    </option>
                  ))}
                </select>
              </Campo>
              <div className="sm:col-span-2">
                <Campo rotulo={form.modalidade === 'online' ? 'Link da reunião' : form.modalidade === 'telefone' ? 'Telefone (opcional)' : 'Endereço'}>
                  <input
                    value={form.local}
                    maxLength={500}
                    onChange={(e) => setForm((f) => ({ ...f, local: e.target.value }))}
                    placeholder={form.modalidade === 'online' ? 'https://meet.google.com/...' : form.modalidade === 'presencial' ? 'Ex.: Fórum Central, sala 12' : ''}
                    className={CLS_INPUT}
                  />
                </Campo>
                {form.modalidade === 'online' && (
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-[12px]">
                    <a
                      href="https://meet.google.com/new"
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-full bg-[#16181d] text-white px-3 py-1.5 font-medium hover:opacity-90"
                    >
                      <Video className="w-3.5 h-3.5" /> Criar reunião no Google Meet
                    </a>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.readText().then((t) => {
                          const link = (t || '').trim().match(/https?:\/\/\S+/)?.[0];
                          if (link) setForm((f) => ({ ...f, local: link }));
                        }).catch(() => {});
                      }}
                      className="inline-flex items-center gap-1.5 rounded-full border border-black/[0.1] px-3 py-1.5 font-medium hover:bg-black/[0.03]"
                    >
                      Colar link copiado
                    </button>
                    <span className="text-neutral-500">
                      O Meet abre numa aba nova com a sua conta Google; copie o link da sala e cole aqui. Ele vai no lembrete do cliente.
                    </span>
                  </div>
                )}
              </div>
            </div>
            <Campo rotulo="Título (opcional)">
              <input
                value={form.titulo}
                maxLength={200}
                onChange={(e) => setForm((f) => ({ ...f, titulo: e.target.value }))}
                placeholder="Ex.: Audiência de instrução"
                className={CLS_INPUT}
              />
            </Campo>
            <Campo rotulo="Orientação extra ao cliente (vai no lembrete)">
              <input
                value={form.instrucoes}
                maxLength={1000}
                onChange={(e) => setForm((f) => ({ ...f, instrucoes: e.target.value }))}
                placeholder="Ex.: Leve a carteira de trabalho"
                className={CLS_INPUT}
              />
            </Campo>
            <Campo rotulo="Observação interna (não vai para o cliente)">
              <textarea
                value={form.observacoes}
                maxLength={5000}
                rows={2}
                onChange={(e) => setForm((f) => ({ ...f, observacoes: e.target.value }))}
                className={CLS_INPUT}
              />
            </Campo>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setModal(null)} className={CLS_BTN_SECUNDARIO}>
                Cancelar
              </button>
              <button type="submit" disabled={salvando} className={CLS_BTN_PRIMARIO}>
                {salvando ? 'Salvando...' : modal.modo === 'novo' ? 'Marcar compromisso' : 'Salvar alterações'}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}

// ================================================================ TAREFAS
interface FormTarefa {
  titulo: string;
  descricao: string;
  vencimento: string;
  responsavel_id: string;
  cliente_id: string;
  processo_id: string;
}

function AbaTarefas({ sessao, buscaGlobal, clientes, processos, equipe }: PropsAba) {
  const juridico = sessao.permissoes.juridico;
  const meuId = sessao.usuario.id;
  const [situacao, setSituacao] = useState<SituacaoTarefa | 'todas'>('aberta');
  const [soMinhas, setSoMinhas] = useState(false);
  const [tarefas, setTarefas] = useState<Tarefa[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [ocupadoId, setOcupadoId] = useState<number | null>(null);

  const [modal, setModal] = useState<null | { modo: 'novo' } | { modo: 'editar'; tarefa: Tarefa }>(null);
  const [form, setForm] = useState<FormTarefa>({
    titulo: '',
    descricao: '',
    vencimento: '',
    responsavel_id: String(meuId),
    cliente_id: '',
    processo_id: '',
  });
  const [salvando, setSalvando] = useState(false);
  const [erroModal, setErroModal] = useState<string | null>(null);

  async function carregar() {
    setCarregando(true);
    setErro(null);
    try {
      const r = await tarefasApi.listar(situacao, juridico && soMinhas);
      setTarefas(r.tarefas);
    } catch (err) {
      setErro(erroTexto(err, 'Erro ao carregar tarefas.'));
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => {
    void carregar();
  }, [situacao, soMinhas]);

  const filtradas = useMemo(() => {
    const q = buscaGlobal.trim().toLowerCase();
    if (!q) return tarefas;
    return tarefas.filter((t) =>
      [t.titulo, t.descricao, t.cliente_nome, t.numero_cnj, t.responsavel_nome]
        .filter(Boolean)
        .some((s) => String(s).toLowerCase().includes(q)),
    );
  }, [tarefas, buscaGlobal]);

  // a API só deixa quem não é do jurídico mexer nas suas tarefas e nas sem responsável
  const podeMexer = (t: Tarefa) => juridico || !t.responsavel_id || t.responsavel_id === meuId;

  function abrirNovo() {
    setForm({ titulo: '', descricao: '', vencimento: '', responsavel_id: String(meuId), cliente_id: '', processo_id: '' });
    setErroModal(null);
    setModal({ modo: 'novo' });
  }
  function abrirEdicao(t: Tarefa) {
    setForm({
      titulo: t.titulo,
      descricao: t.descricao ?? '',
      vencimento: t.vencimento ? t.vencimento.slice(0, 10) : '',
      responsavel_id: t.responsavel_id ? String(t.responsavel_id) : '',
      cliente_id: t.cliente_id ? String(t.cliente_id) : '',
      processo_id: t.processo_id ? String(t.processo_id) : '',
    });
    setErroModal(null);
    setModal({ modo: 'editar', tarefa: t });
  }

  async function salvar(e: FormEvent) {
    e.preventDefault();
    if (!modal || !form.titulo.trim()) return;
    const dados = {
      titulo: form.titulo.trim(),
      descricao: form.descricao.trim() || null,
      vencimento: form.vencimento || null,
      responsavel_id: form.responsavel_id ? Number(form.responsavel_id) : null,
      cliente_id: form.cliente_id ? Number(form.cliente_id) : null,
      processo_id: form.processo_id ? Number(form.processo_id) : null,
    };
    setSalvando(true);
    setErroModal(null);
    try {
      if (modal.modo === 'novo') {
        await tarefasApi.criar(dados);
        setAviso('Tarefa criada.');
      } else {
        await tarefasApi.atualizar(modal.tarefa.id, dados);
        setAviso('Tarefa atualizada.');
      }
      setModal(null);
      await carregar();
    } catch (err) {
      setErroModal(erroTexto(err, 'Erro ao salvar a tarefa.'));
    } finally {
      setSalvando(false);
    }
  }

  async function executar(t: Tarefa, acao: AcaoTarefa) {
    setOcupadoId(t.id);
    setErro(null);
    try {
      await tarefasApi.acao(t.id, acao);
      setAviso(
        acao === 'concluir' ? `“${t.titulo}” concluída.` : acao === 'cancelar' ? `“${t.titulo}” cancelada.` : `“${t.titulo}” reaberta.`,
      );
      await carregar();
    } catch (err) {
      setErro(erroTexto(err, 'Erro ao atualizar a tarefa.'));
    } finally {
      setOcupadoId(null);
    }
  }

  const atrasadas = tarefas.filter((t) => t.situacao === 'aberta' && t.vencimento && diffDiasIso(t.vencimento) < 0).length;

  return (
    <div className="space-y-5">
      {aviso && <AlertaSucesso texto={aviso} onFechar={() => setAviso(null)} />}
      {erro && <AlertaErro texto={erro} onFechar={() => setErro(null)} />}

      <section className="card-superficie rounded-[26px] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-[#1c2026]">Tarefas</h2>
            <p className="text-xs text-neutral-500">
              {juridico
                ? 'Tarefas de toda a equipe.'
                : 'Você vê as tarefas que são suas e as que ainda não têm responsável.'}
              {atrasadas > 0 && <span className="text-red-600 font-medium"> · {atrasadas} atrasada(s)</span>}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {juridico && (
              <label className="flex items-center gap-2 text-xs text-neutral-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={soMinhas}
                  onChange={(e) => setSoMinhas(e.target.checked)}
                  className="accent-[#1c2026]"
                />
                Só as minhas
              </label>
            )}
            <div className="inline-flex rounded-full bg-[#f3f1ec] p-1 text-xs font-medium">
              {(['aberta', 'concluida', 'cancelada', 'todas'] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setSituacao(s)}
                  className={`px-3 py-1 rounded-full transition cursor-pointer ${
                    situacao === s ? 'bg-[#1c2026] text-white' : 'text-neutral-600 hover:text-[#1c2026]'
                  }`}
                >
                  {s === 'aberta' ? 'Abertas' : s === 'concluida' ? 'Concluídas' : s === 'cancelada' ? 'Canceladas' : 'Todas'}
                </button>
              ))}
            </div>
            <button type="button" onClick={abrirNovo} className={CLS_BTN_PRIMARIO}>
              <Plus className="w-3.5 h-3.5" />
              Nova tarefa
            </button>
          </div>
        </div>

        <div className="space-y-2">
          {carregando && tarefas.length === 0 && (
            <div className="py-10 text-center text-sm text-neutral-500">Carregando tarefas...</div>
          )}
          {!carregando && filtradas.length === 0 && (
            <div className="py-10 text-center text-sm text-neutral-500">Nenhuma tarefa encontrada.</div>
          )}
          {filtradas.map((t) => {
            const rel = t.vencimento && t.situacao === 'aberta' ? formatarRelativoPrazo(t.vencimento) : null;
            const tom =
              rel?.tom === 'critico'
                ? 'bg-[var(--sl-acento)]/15 text-[var(--sl-acento)]'
                : rel?.tom === 'alerta'
                  ? 'bg-amber-600/15 text-amber-800'
                  : 'bg-blue-600/10 text-blue-800';
            const mexe = podeMexer(t);
            const ocupado = ocupadoId === t.id;
            return (
              <div
                key={t.id}
                className="rounded-2xl border border-black/[0.06] bg-white p-3.5 flex flex-wrap items-center justify-between gap-3"
              >
                <div className="flex items-start gap-3 min-w-0 flex-1">
                  {t.situacao === 'aberta' && mexe ? (
                    <button
                      type="button"
                      disabled={ocupado}
                      onClick={() => void executar(t, 'concluir')}
                      title="Concluir"
                      className="mt-0.5 w-5 h-5 rounded-full border-2 border-black/20 hover:border-[#1c2026] hover:bg-black/5 shrink-0 cursor-pointer"
                    />
                  ) : (
                    <span
                      className={`mt-0.5 w-5 h-5 rounded-full shrink-0 flex items-center justify-center ${
                        t.situacao === 'concluida'
                          ? 'bg-emerald-600 text-white'
                          : t.situacao === 'cancelada'
                            ? 'bg-neutral-300 text-white'
                            : 'border-2 border-black/10'
                      }`}
                    >
                      {t.situacao === 'concluida' && <Check className="w-3 h-3" />}
                      {t.situacao === 'cancelada' && <X className="w-3 h-3" />}
                    </span>
                  )}
                  <div className="min-w-0">
                    <div
                      className={`font-medium text-sm ${
                        t.situacao !== 'aberta' ? 'line-through text-neutral-400' : 'text-[#1c2026]'
                      }`}
                    >
                      {t.titulo}
                    </div>
                    {t.descricao && <div className="text-xs text-neutral-600 mt-0.5 whitespace-pre-wrap">{t.descricao}</div>}
                    <div className="text-xs text-neutral-500 mt-0.5 truncate">
                      {[t.cliente_nome, t.numero_cnj, t.responsavel_nome ? `Resp.: ${t.responsavel_nome}` : 'Sem responsável']
                        .filter(Boolean)
                        .join(' · ')}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <div className="text-right">
                    {rel ? (
                      <span className={`inline-block rounded-full px-2.5 py-0.5 text-[11px] font-medium ${tom}`}>{rel.texto}</span>
                    ) : t.situacao !== 'aberta' ? (
                      <span className="inline-block rounded-full px-2.5 py-0.5 text-[11px] font-medium bg-neutral-500/10 text-neutral-600">
                        {ROTULO_SITUACAO_TAREFA[t.situacao]}
                      </span>
                    ) : null}
                    {t.vencimento && (
                      <div className="text-[11px] text-neutral-400 mt-0.5 tabular-nums">{formatarDataCurta(t.vencimento)}</div>
                    )}
                  </div>
                  {mexe && (
                    <div className="flex items-center gap-1">
                      {t.situacao === 'aberta' ? (
                        <>
                          <button
                            type="button"
                            disabled={ocupado}
                            onClick={() => abrirEdicao(t)}
                            title="Editar"
                            className="p-1.5 rounded-full border border-black/[0.08] bg-white hover:border-[#1c2026] cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={ocupado}
                            onClick={() => void executar(t, 'cancelar')}
                            title="Cancelar tarefa"
                            className="p-1.5 rounded-full border border-black/[0.08] bg-white hover:border-[#1c2026] cursor-pointer"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          disabled={ocupado}
                          onClick={() => void executar(t, 'reabrir')}
                          className={CLS_BTN_SECUNDARIO}
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          Reabrir
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {modal && (
        <Modal titulo={modal.modo === 'novo' ? 'Nova tarefa' : 'Editar tarefa'} onFechar={() => setModal(null)}>
          <form onSubmit={salvar} className="space-y-3.5">
            {erroModal && <AlertaErro texto={erroModal} />}
            <Campo rotulo="Título">
              <input
                required
                maxLength={200}
                value={form.titulo}
                onChange={(e) => setForm((f) => ({ ...f, titulo: e.target.value }))}
                placeholder="Ex.: Ligar para o cliente sobre a perícia"
                className={CLS_INPUT}
              />
            </Campo>
            <Campo rotulo="Descrição (opcional)">
              <textarea
                rows={2}
                maxLength={5000}
                value={form.descricao}
                onChange={(e) => setForm((f) => ({ ...f, descricao: e.target.value }))}
                className={CLS_INPUT}
              />
            </Campo>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Campo rotulo="Vencimento (opcional)">
                <input
                  type="date"
                  value={form.vencimento}
                  onChange={(e) => setForm((f) => ({ ...f, vencimento: e.target.value }))}
                  className={CLS_INPUT}
                />
              </Campo>
              <Campo rotulo="Responsável">
                <select
                  value={form.responsavel_id}
                  onChange={(e) => setForm((f) => ({ ...f, responsavel_id: e.target.value }))}
                  className={CLS_INPUT}
                >
                  <option value="">Sem responsável</option>
                  {equipe.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.nome}
                      {m.id === meuId ? ' (você)' : ''}
                    </option>
                  ))}
                  {equipe.length === 0 && <option value={meuId}>{sessao.usuario.nome} (você)</option>}
                </select>
              </Campo>
              <Campo rotulo="Cliente (opcional)">
                <select
                  value={form.cliente_id}
                  onChange={(e) => setForm((f) => ({ ...f, cliente_id: e.target.value }))}
                  className={CLS_INPUT}
                >
                  <option value="">Sem cliente</option>
                  {clientes.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.nome}
                    </option>
                  ))}
                </select>
              </Campo>
              <Campo rotulo="Processo (opcional)">
                <select
                  value={form.processo_id}
                  onChange={(e) => setForm((f) => ({ ...f, processo_id: e.target.value }))}
                  className={CLS_INPUT}
                >
                  <option value="">Sem processo</option>
                  {processos.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.numero_cnj}
                    </option>
                  ))}
                </select>
              </Campo>
            </div>
            {!juridico && form.responsavel_id && Number(form.responsavel_id) !== meuId && (
              <p className="text-xs text-amber-800 bg-amber-50 rounded-xl px-3 py-2">
                Tarefa de outra pessoa sai da sua lista e você não poderá mais alterá-la.
              </p>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setModal(null)} className={CLS_BTN_SECUNDARIO}>
                Cancelar
              </button>
              <button type="submit" disabled={salvando} className={CLS_BTN_PRIMARIO}>
                {salvando ? 'Salvando...' : modal.modo === 'novo' ? 'Criar tarefa' : 'Salvar alterações'}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}

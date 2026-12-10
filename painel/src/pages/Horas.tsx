// Horas (Issue #58): visões Dia / Semana / Mês (calendário) e Lista, com lançamento em janela (cliente → caso → processo).
// A unidade mínima do escritório (1, 5, 10 ou 15 min) arredonda para cima: a prévia mostra o que vai ser gravado.
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { AlertTriangle, ChevronLeft, ChevronRight, Clock, Copy, Pause, Pencil, Play, Plus, Square, Timer, Trash2, X } from 'lucide-react';
import { ErroApi, type SessaoRito } from '../lib/api';
import {
  arredondarMinutos,
  formatarDuracao,
  horasApi,
  lerDuracao,
  podeRevisar,
  temPermissao,
  tiposAtividadeApi,
  type Apontamento,
  type CasoParaLancar,
  type SituacaoApontamento,
  type TipoAtividade,
} from '../lib/api-faturamento';
import { CamposCaso } from '../components/CamposCaso';
import { formatarDataCurta, hojeIso, somarDiasIso } from '../lib/format';
import { formatarRelogio, minutosDoCronometro, useCronometro } from '../lib/cronometro';

const ULTIMO_CASO = 'rito.horas.ultimoCaso';
const VISAO_SALVA = 'rito.horas.visao';
const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const DIAS_CURTOS = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];
const DESTAQUE_MS = 8000;

type Visao = 'dia' | 'semana' | 'mes' | 'lista';
const VISOES: Array<[Visao, string]> = [['dia', 'Dia'], ['semana', 'Semana'], ['mes', 'Mês'], ['lista', 'Lista']];

const CHIP: Record<SituacaoApontamento, { rotulo: string; cls: string }> = {
  aberto: { rotulo: 'Em aberto', cls: 'bg-[#f3f1ec] text-neutral-600' },
  aprovado: { rotulo: 'Aprovado', cls: 'bg-[#dff2ea] text-[#174f3d]' },
  glosado: { rotulo: 'Glosado', cls: 'bg-red-50 text-red-700' },
  faturado: { rotulo: 'Faturado', cls: 'bg-[var(--r-sup-3)] text-[var(--r-tinta)]' },
};

// ---------------------------------------------------------------- datas (sempre ISO yyyy-mm-dd, em UTC)
function partes(iso: string): [number, number, number] {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return [y, m, d];
}
function diaSemanaUtc(iso: string): number {
  const [y, m, d] = partes(iso);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}
/** segunda-feira da semana de `iso` */
function inicioSemana(iso: string): string {
  const dia = diaSemanaUtc(iso);
  return somarDiasIso(iso, dia === 0 ? -6 : 1 - dia);
}
const inicioMes = (iso: string) => `${iso.slice(0, 7)}-01`;
function fimMes(iso: string): string {
  const [y, m] = partes(iso);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}
function somarMeses(iso: string, n: number): string {
  const [y, m] = partes(iso);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 10);
}
const diaDaSemana = (iso: string) => DIAS[diaSemanaUtc(iso)];
function nomeMes(iso: string): string {
  const [y, m] = partes(iso);
  return new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, 1)));
}

/** período carregado para cada visão */
function periodo(visao: Visao, ref: string): [string, string] {
  if (visao === 'dia') return [ref, ref];
  if (visao === 'semana') {
    const ini = inicioSemana(ref);
    return [ini, somarDiasIso(ini, 6)];
  }
  return [inicioMes(ref), fimMes(ref)];
}
function andar(visao: Visao, ref: string, passo: 1 | -1): string {
  if (visao === 'dia') return somarDiasIso(ref, passo);
  if (visao === 'semana') return somarDiasIso(ref, 7 * passo);
  return somarMeses(ref, passo);
}
function titulo(visao: Visao, de: string, ate: string): string {
  if (visao === 'dia') return `${diaDaSemana(de)}, ${formatarDataCurta(de)}`;
  if (visao === 'semana') return `${formatarDataCurta(de)} a ${formatarDataCurta(ate)}`;
  return nomeMes(de);
}

interface Props {
  sessao: SessaoRito;
  /** atalho vindo do processo/caso: já abre o lançamento com o caso (e o processo) escolhidos */
  casoInicial?: number | null;
  processoInicial?: number | null;
}

export function PaginaHoras({ sessao, casoInicial, processoInicial }: Props) {
  const revisor = podeRevisar(sessao) || temPermissao(sessao, 'faturar');
  const hoje = hojeIso();
  const [unidade, setUnidade] = useState(1);
  const [casos, setCasos] = useState<CasoParaLancar[]>([]);
  const [tipos, setTipos] = useState<TipoAtividade[]>([]);
  const [visao, setVisao] = useState<Visao>(() => {
    const v = localStorage.getItem(VISAO_SALVA);
    return v === 'dia' || v === 'semana' || v === 'mes' || v === 'lista' ? v : 'mes';
  });
  const [ref, setRef] = useState(hoje);
  const [deQuem, setDeQuem] = useState<'eu' | 'todos'>('eu');
  const [filtroCliente, setFiltroCliente] = useState('');
  const [filtroCaso, setFiltroCaso] = useState('');
  const [filtroSit, setFiltroSit] = useState<SituacaoApontamento | 'todos'>('todos');
  const [lista, setLista] = useState<Apontamento[]>([]);
  const [totais, setTotais] = useState<{ minutos: number; minutos_faturaveis: number; valor_centavos?: number }>({ minutos: 0, minutos_faturaveis: 0 });
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [editando, setEditando] = useState<Apontamento | null>(null);
  // janela de lançamento: aberta direto quando vem de um atalho (processo/caso)
  // `minutos` vem do cronômetro: ao lançar com sucesso, o cronômetro zera
  const [lancar, setLancar] = useState<{ data: string; copia?: Apontamento; minutos?: number } | null>(casoInicial ? { data: hoje } : null);
  const [destaque, setDestaque] = useState<number | null>(null);
  const crono = useCronometro(sessao.usuario.id);

  function pararELancar() {
    crono.pausar();
    setLancar({ data: hoje, minutos: minutosDoCronometro(crono.ms) });
  }

  useEffect(() => {
    horasApi.config().then((r) => setUnidade(r.config.unidade_minutos)).catch(() => {});
    tiposAtividadeApi.listar().then((r) => setTipos(r.tipos)).catch(() => {});
    horasApi.casos().then((r) => setCasos(r.casos)).catch((e) => setErro(e instanceof ErroApi ? e.message : 'Erro ao carregar os casos.'));
  }, []);
  useEffect(() => localStorage.setItem(VISAO_SALVA, visao), [visao]);
  useEffect(() => {
    if (destaque === null) return;
    const t = setTimeout(() => setDestaque(null), DESTAQUE_MS);
    return () => clearTimeout(t);
  }, [destaque]);

  const [de, ate] = periodo(visao, ref);
  async function carregar() {
    setCarregando(true);
    try {
      const r = await horasApi.listar({
        de,
        ate,
        usuario: deQuem === 'eu' ? sessao.usuario.id : undefined,
        cliente: filtroCliente ? Number(filtroCliente) : undefined,
        caso: filtroCaso ? Number(filtroCaso) : undefined,
        situacao: filtroSit,
      });
      setLista(r.apontamentos);
      setTotais(r.totais);
      setErro(null);
    } catch (e) {
      setErro(e instanceof ErroApi ? e.message : 'Erro ao carregar as horas.');
    } finally {
      setCarregando(false);
    }
  }
  useEffect(() => {
    void carregar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [de, ate, deQuem, filtroCliente, filtroCaso, filtroSit]);

  const porDia = useMemo(() => {
    const m = new Map<string, Apontamento[]>();
    for (const a of lista) {
      const d = a.data.slice(0, 10);
      m.set(d, [...(m.get(d) || []), a]);
    }
    return m;
  }, [lista]);

  const clientes = useMemo(() => {
    const m = new Map<number, string>();
    for (const c of casos) m.set(c.cliente_id, c.cliente_nome);
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1], 'pt-BR'));
  }, [casos]);
  const casosDoFiltro = filtroCliente ? casos.filter((c) => String(c.cliente_id) === filtroCliente) : casos;

  async function excluir(a: Apontamento) {
    if (!window.confirm(`Excluir o lançamento de ${formatarDuracao(a.minutos)} em ${a.caso_titulo}?`)) return;
    try {
      await horasApi.excluir(a.id);
      setAviso('Lançamento excluído.');
      await carregar();
    } catch (e) {
      setErro(e instanceof ErroApi ? e.message : 'Erro ao excluir.');
    }
  }

  function abrirDia(d: string) {
    setRef(d);
    setVisao('dia');
  }
  const podeAvancar = ate < hoje;
  const contemHoje = de <= hoje && hoje <= ate;

  const linha = (a: Apontamento) => (
    <LinhaApontamento
      key={a.id}
      a={a}
      destaque={a.id === destaque}
      mostrarQuem={deQuem === 'todos'}
      podeEditar={a.situacao === 'aberto' && (a.usuario_id === sessao.usuario.id || temPermissao(sessao, 'aprovar_horas_todos'))}
      onEditar={() => setEditando(a)}
      onExcluir={() => void excluir(a)}
      onDuplicar={a.usuario_id === sessao.usuario.id ? () => setLancar({ data: hoje, copia: a }) : undefined}
    />
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#1c2026]">Horas</h1>
          <p className="text-xs text-neutral-500 mt-0.5">
            O tempo de cada atividade, por cliente e caso.
            {unidade > 1 && ` O escritório cobra em blocos de ${unidade} min, arredondando para cima.`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {crono.ativo ? (
            <div className="inline-flex items-center gap-1 rounded-full bg-white border border-black/[0.08] pl-4 pr-1 py-1 shadow-xs">
              <Timer className={`w-4 h-4 ${crono.rodando ? 'text-[#e07a5f] animate-pulse' : 'text-neutral-400'}`} />
              <span className="tabular-nums text-sm font-semibold text-[#1c2026] w-[4.5rem] text-center" aria-live="off">{formatarRelogio(crono.ms)}</span>
              {crono.rodando ? (
                <button type="button" onClick={crono.pausar} title="Pausar" aria-label="Pausar cronômetro" className="p-2 rounded-full hover:bg-[#f6f5f2] cursor-pointer"><Pause className="w-3.5 h-3.5" /></button>
              ) : (
                <button type="button" onClick={crono.retomar} title="Continuar" aria-label="Continuar cronômetro" className="p-2 rounded-full hover:bg-[#f6f5f2] cursor-pointer"><Play className="w-3.5 h-3.5" /></button>
              )}
              <button type="button" onClick={pararELancar} title="Parar e lançar" className="inline-flex items-center gap-1 rounded-full bg-[#1c2026] text-white px-3 py-1.5 text-xs font-medium cursor-pointer"><Square className="w-3 h-3" /> Parar e lançar</button>
              <button
                type="button"
                onClick={() => { if (window.confirm('Descartar o tempo do cronômetro?')) crono.zerar(); }}
                title="Descartar"
                aria-label="Descartar cronômetro"
                className="p-2 rounded-full text-neutral-400 hover:text-red-700 hover:bg-red-50 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={crono.iniciar}
              className="inline-flex items-center gap-1.5 rounded-full bg-white border border-black/[0.08] hover:border-[#e07a5f] px-4 py-2.5 text-sm font-medium text-neutral-700 cursor-pointer"
            >
              <Timer className="w-4 h-4" /> Iniciar cronômetro
            </button>
          )}
          <button
            type="button"
            onClick={() => setLancar({ data: visao === 'dia' && ref <= hoje ? ref : hoje })}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#e07a5f] hover:bg-[#c46247] text-white px-5 py-2.5 text-sm font-medium cursor-pointer shadow-xs"
          >
            <Plus className="w-4 h-4" /> Lançar horas
          </button>
        </div>
      </div>

      {aviso && (
        <div className="flex items-center justify-between rounded-2xl bg-[#dff2ea] border border-[#bde3d3] px-4 py-3 text-xs font-medium text-[#174f3d]">
          <span>{aviso}</span>
          <button type="button" onClick={() => setAviso(null)} className="cursor-pointer" aria-label="Fechar aviso">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
      {erro && (
        <div className="flex items-start justify-between gap-2.5 rounded-2xl bg-red-50 border border-red-200 p-3.5 text-sm text-red-800">
          <span className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
            {erro}
          </span>
          <button type="button" onClick={() => setErro(null)} className="cursor-pointer" aria-label="Fechar erro">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <div className="rounded-[26px] border border-black/[0.06] bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => setRef(andar(visao, ref, -1))} className="p-2 rounded-full hover:bg-[#f6f5f2] cursor-pointer" aria-label="Anterior">
              <ChevronLeft className="w-4 h-4" />
            </button>
            <div className="text-sm font-semibold text-[#1c2026] tabular-nums first-letter:uppercase min-w-[9rem] text-center">{titulo(visao, de, ate)}</div>
            <button type="button" onClick={() => setRef(andar(visao, ref, 1))} disabled={!podeAvancar} className="p-2 rounded-full hover:bg-[#f6f5f2] cursor-pointer disabled:opacity-30 disabled:cursor-default" aria-label="Próximo">
              <ChevronRight className="w-4 h-4" />
            </button>
            {!contemHoje && (
              <button type="button" onClick={() => setRef(hoje)} className="text-xs text-[#c46247] hover:underline cursor-pointer">
                hoje
              </button>
            )}
          </div>
          <div className="flex rounded-full bg-[#f6f5f2] p-1">
            {VISOES.map(([id, rotulo]) => (
              <button
                key={id}
                type="button"
                onClick={() => setVisao(id)}
                className={`rounded-full px-3.5 py-1.5 text-xs font-medium cursor-pointer ${visao === id ? 'bg-[#e07a5f] text-white shadow-xs' : 'text-neutral-600 hover:text-[#1c2026]'}`}
              >
                {rotulo}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {revisor && (
            <select value={deQuem} onChange={(e) => setDeQuem(e.target.value as 'eu' | 'todos')} className={SELECT}>
              <option value="eu">Minhas horas</option>
              <option value="todos">Todas que eu acompanho</option>
            </select>
          )}
          <select value={filtroCliente} onChange={(e) => { setFiltroCliente(e.target.value); setFiltroCaso(''); }} className={SELECT} aria-label="Cliente">
            <option value="">Todos os clientes</option>
            {clientes.map(([id, nome]) => (
              <option key={id} value={id}>{nome}</option>
            ))}
          </select>
          <select value={filtroCaso} onChange={(e) => setFiltroCaso(e.target.value)} className={SELECT} aria-label="Caso">
            <option value="">Todos os casos</option>
            {casosDoFiltro.map((c) => (
              <option key={c.id} value={c.id}>{filtroCliente ? '' : `${c.cliente_nome} · `}{c.codigo ? `${c.codigo} ` : ''}{c.titulo}</option>
            ))}
          </select>
          <select value={filtroSit} onChange={(e) => setFiltroSit(e.target.value as SituacaoApontamento | 'todos')} className={SELECT} aria-label="Situação">
            <option value="todos">Qualquer situação</option>
            {Object.entries(CHIP).map(([k, v]) => (
              <option key={k} value={k}>{v.rotulo}</option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap gap-6 rounded-2xl bg-[#f6f5f2] px-4 py-3 text-xs">
          <div><span className="text-neutral-500">Total</span> <strong className="tabular-nums">{formatarDuracao(totais.minutos)}</strong></div>
          <div><span className="text-neutral-500">Faturável</span> <strong className="tabular-nums">{formatarDuracao(totais.minutos_faturaveis)}</strong></div>
          <div><span className="text-neutral-500">Lançamentos</span> <strong className="tabular-nums">{lista.length}</strong></div>
        </div>

        {carregando && lista.length === 0 ? (
          <div className="text-xs text-neutral-400 py-6 text-center">Carregando...</div>
        ) : visao === 'mes' ? (
          <VisaoMes de={de} hoje={hoje} porDia={porDia} destaque={destaque} onAbrirDia={abrirDia} onLancar={(d) => setLancar({ data: d })} />
        ) : visao === 'semana' ? (
          <VisaoSemana de={de} hoje={hoje} porDia={porDia} destaque={destaque} onAbrirDia={abrirDia} onLancar={(d) => setLancar({ data: d })} />
        ) : visao === 'dia' ? (
          (porDia.get(de) || []).length === 0 ? (
            <Vazio texto="Nenhuma hora lançada neste dia." onLancar={de <= hoje ? () => setLancar({ data: de }) : undefined} />
          ) : (
            <div className="divide-y divide-black/[0.05] rounded-2xl border border-black/[0.06]">{(porDia.get(de) || []).map(linha)}</div>
          )
        ) : lista.length === 0 ? (
          <Vazio texto="Nenhuma hora lançada neste mês." />
        ) : (
          <div className="space-y-4">
            {[...porDia.entries()]
              .sort((a, b) => b[0].localeCompare(a[0]))
              .map(([dia, itens]) => (
                <div key={dia}>
                  <div className="flex items-center justify-between px-1 pb-1.5 text-[11px] font-medium text-neutral-500">
                    <button type="button" onClick={() => abrirDia(dia)} className="capitalize hover:text-[#c46247] cursor-pointer">{diaDaSemana(dia)}, {formatarDataCurta(dia)}</button>
                    <span className="tabular-nums">{formatarDuracao(itens.reduce((s, a) => s + a.minutos, 0))}</span>
                  </div>
                  <div className="divide-y divide-black/[0.05] rounded-2xl border border-black/[0.06]">{itens.map(linha)}</div>
                </div>
              ))}
          </div>
        )}
      </div>

      {lancar && (
        <ModalLancar
          sessao={sessao}
          casos={casos}
          tipos={tipos}
          unidade={unidade}
          dataInicial={lancar.data}
          copia={lancar.copia}
          minutosIniciais={lancar.minutos}
          casoInicial={lancar.copia ? lancar.copia.caso_id : casoInicial}
          processoInicial={lancar.copia ? lancar.copia.processo_id : processoInicial}
          onFechar={() => setLancar(null)}
          onLancado={(a, continuar) => {
            if (lancar.minutos !== undefined) {
              crono.zerar();
              // "lançar e continuar" depois do cronômetro segue como lançamento comum
              if (continuar) setLancar({ data: lancar.data });
            }
            const d = a.data.slice(0, 10);
            setAviso(`Lançado: ${formatarDuracao(a.minutos)} em ${a.cliente_nome} · ${a.caso_titulo}, ${formatarDataCurta(d)}.`);
            setDestaque(a.id);
            if (!continuar) setLancar(null);
            const [pde, pate] = periodo(visao, ref);
            if (d < pde || d > pate) setRef(d);
            else void carregar();
          }}
        />
      )}

      {editando && (
        <ModalEditar
          a={editando}
          tipos={tipos}
          unidade={unidade}
          onFechar={() => setEditando(null)}
          onSalvo={() => {
            setEditando(null);
            setAviso('Lançamento atualizado.');
            void carregar();
          }}
        />
      )}
    </div>
  );
}

const SELECT = 'rounded-full border border-black/[0.08] bg-white px-3 py-1.5 text-xs focus:outline-none focus:border-[#e07a5f] max-w-[16rem]';
const INPUT = 'w-full rounded-xl border border-black/[0.08] bg-white px-3 py-2 text-sm focus:outline-none focus:border-[#e07a5f] disabled:bg-[#f6f5f2] disabled:text-neutral-400';
const ROTULO = 'block space-y-1 text-[11px] font-medium text-neutral-600';

function Vazio({ texto, onLancar }: { texto: string; onLancar?: () => void }) {
  return (
    <div className="py-10 text-center space-y-3">
      <div className="text-xs text-neutral-400">{texto}</div>
      {onLancar && (
        <button type="button" onClick={onLancar} className="inline-flex items-center gap-1.5 rounded-full border border-[#e07a5f] text-[#c46247] px-4 py-2 text-xs font-medium hover:bg-[#fff6f2] cursor-pointer">
          <Plus className="w-3.5 h-3.5" /> Lançar horas neste dia
        </button>
      )}
    </div>
  );
}

/** cor do dia conforme as horas lançadas (mais horas, mais forte) */
function corDoDia(min: number): string | undefined {
  if (!min) return undefined;
  const a = Math.min(0.08 + (min / 480) * 0.3, 0.42);
  return `rgba(110, 114, 126, ${(a * 0.6).toFixed(2)})`;
}

interface PropsCalendario {
  de: string;
  hoje: string;
  porDia: Map<string, Apontamento[]>;
  destaque: number | null;
  onAbrirDia: (d: string) => void;
  onLancar: (d: string) => void;
}

function VisaoMes({ de, hoje, porDia, destaque, onAbrirDia, onLancar }: PropsCalendario) {
  const fim = fimMes(de);
  const vazios = (diaSemanaUtc(de) + 6) % 7; // semana começa na segunda
  const dias: string[] = [];
  for (let d = de; d <= fim; d = somarDiasIso(d, 1)) dias.push(d);
  return (
    <div className="space-y-1.5">
      <div className="grid grid-cols-7 gap-1.5 text-center text-[10px] font-medium uppercase tracking-wide text-neutral-400">
        {DIAS_CURTOS.map((d) => <div key={d}>{d}</div>)}
      </div>
      <div className="grid grid-cols-7 gap-1.5">
        {Array.from({ length: vazios }, (_, i) => <div key={`v${i}`} />)}
        {dias.map((d) => {
          const itens = porDia.get(d) || [];
          const min = itens.reduce((s, a) => s + a.minutos, 0);
          const futuro = d > hoje;
          const temDestaque = itens.some((a) => a.id === destaque);
          const fimDeSemana = [0, 6].includes(diaSemanaUtc(d));
          return (
            <div
              key={d}
              role="button"
              tabIndex={0}
              onClick={() => onAbrirDia(d)}
              onKeyDown={(e) => e.key === 'Enter' && onAbrirDia(d)}
              style={{ backgroundColor: corDoDia(min) }}
              className={`group relative min-h-[76px] rounded-2xl border p-2 text-left cursor-pointer transition hover:border-[#e07a5f] ${
                d === hoje ? 'border-[#e07a5f]' : 'border-black/[0.06]'
              } ${temDestaque ? 'ring-2 ring-[#e07a5f] ring-offset-1' : ''} ${futuro ? 'opacity-40' : ''} ${!min && fimDeSemana ? 'bg-[#faf9f7]' : ''}`}
            >
              <div className={`text-xs tabular-nums ${d === hoje ? 'font-semibold text-[#c46247]' : 'text-neutral-500'}`}>{Number(d.slice(8))}</div>
              {min > 0 && (
                <div className="mt-1.5">
                  <div className="text-sm font-semibold tabular-nums text-[#1c2026]">{formatarDuracao(min)}</div>
                  <div className="text-[10px] text-neutral-600">{itens.length} {itens.length === 1 ? 'lançamento' : 'lançamentos'}</div>
                </div>
              )}
              {!futuro && (
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); onLancar(d); }}
                  className="absolute top-1.5 right-1.5 p-1 rounded-full bg-white/90 text-[#c46247] opacity-0 group-hover:opacity-100 focus:opacity-100 hover:bg-white cursor-pointer shadow-xs"
                  aria-label={`Lançar horas em ${formatarDataCurta(d)}`}
                >
                  <Plus className="w-3 h-3" />
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function VisaoSemana({ de, hoje, porDia, destaque, onAbrirDia, onLancar }: PropsCalendario) {
  const dias = Array.from({ length: 7 }, (_, i) => somarDiasIso(de, i));
  return (
    <div className="grid grid-cols-1 md:grid-cols-7 gap-2">
      {dias.map((d, i) => {
        const itens = porDia.get(d) || [];
        const min = itens.reduce((s, a) => s + a.minutos, 0);
        const futuro = d > hoje;
        return (
          <div key={d} className={`rounded-2xl border p-2 flex flex-col gap-1.5 min-h-[180px] ${d === hoje ? 'border-[#e07a5f] bg-[#fff6f2]' : 'border-black/[0.06]'} ${futuro ? 'opacity-40' : ''}`}>
            <button type="button" onClick={() => onAbrirDia(d)} className="text-center cursor-pointer hover:text-[#c46247]">
              <div className="text-[10px] uppercase tracking-wide text-neutral-500">{DIAS_CURTOS[i]}</div>
              <div className={`text-base tabular-nums ${d === hoje ? 'font-semibold text-[#c46247]' : 'text-[#1c2026]'}`}>{d.slice(8)}</div>
              <div className="text-[11px] font-semibold tabular-nums text-neutral-600 h-4">{min ? formatarDuracao(min) : ''}</div>
            </button>
            {itens.map((a) => (
              <button
                key={a.id}
                type="button"
                onClick={() => onAbrirDia(d)}
                title={`${a.cliente_nome} · ${a.caso_titulo}\n${a.descricao}`}
                className={`rounded-xl px-2 py-1.5 text-left text-[11px] cursor-pointer border ${
                  a.id === destaque ? 'border-[#e07a5f] bg-[#fff6f2]' : 'border-transparent bg-[#f6f5f2] hover:border-black/[0.08]'
                }`}
              >
                <div className="font-semibold tabular-nums text-[#1c2026]">{formatarDuracao(a.minutos)}</div>
                <div className="truncate text-neutral-600">{a.cliente_nome}</div>
                <div className="line-clamp-2 text-neutral-500">{a.descricao}</div>
              </button>
            ))}
            {!futuro && (
              <button type="button" onClick={() => onLancar(d)} className="mt-auto rounded-xl border border-dashed border-black/[0.12] py-1 text-[11px] text-neutral-500 hover:border-[#e07a5f] hover:text-[#c46247] cursor-pointer">
                + lançar
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}

function PreviaDuracao({ texto, unidade }: { texto: string; unidade: number }) {
  if (!texto.trim()) return null;
  const min = lerDuracao(texto);
  if (min === null || min <= 0) return <span className="text-[11px] text-red-600">Use h:mm, ex.: 1:20</span>;
  if (min > 1440) return <span className="text-[11px] text-red-600">No máximo 24h por lançamento</span>;
  const final = arredondarMinutos(min, unidade);
  return (
    <span className="text-[11px] text-neutral-500 tabular-nums">
      {final === min ? formatarDuracao(min) : <>{formatarDuracao(min)} → <strong className="text-[#1c2026]">{formatarDuracao(final)}</strong> (blocos de {unidade} min)</>}
    </span>
  );
}

function ModalLancar({
  sessao,
  casos,
  tipos,
  unidade,
  dataInicial,
  copia,
  minutosIniciais,
  casoInicial,
  processoInicial,
  onFechar,
  onLancado,
}: {
  sessao: SessaoRito;
  casos: CasoParaLancar[];
  tipos: TipoAtividade[];
  unidade: number;
  dataInicial: string;
  /** duplicar: tudo igual ao lançamento copiado, só a data muda */
  copia?: Apontamento;
  /** duração vinda do cronômetro */
  minutosIniciais?: number;
  casoInicial?: number | null;
  processoInicial?: number | null;
  onFechar: () => void;
  onLancado: (a: Apontamento, continuar: boolean) => void;
}) {
  const [casoId, setCasoId] = useState<string>(() => String(casoInicial || localStorage.getItem(ULTIMO_CASO) || ''));
  const [processoId, setProcessoId] = useState<string>(processoInicial ? String(processoInicial) : '');
  // na cópia, o tipo só vem junto se ainda estiver ativo
  const [tipoId, setTipoId] = useState<string>(() => (copia?.tipo_atividade_id && tipos.some((t) => t.id === copia.tipo_atividade_id) ? String(copia.tipo_atividade_id) : ''));
  const refDescricao = useRef<HTMLTextAreaElement>(null);
  const [dataLanc, setDataLanc] = useState(dataInicial);
  const [duracao, setDuracao] = useState(() => {
    const m = copia ? copia.minutos : minutosIniciais;
    return m ? `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}` : '';
  });
  const [descricao, setDescricao] = useState(copia?.descricao ?? '');
  const [faturavel, setFaturavel] = useState<'padrao' | 'sim' | 'nao'>(copia ? (copia.faturavel ? 'sim' : 'nao') : 'padrao');
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const refDuracao = useRef<HTMLInputElement>(null);
  const continuar = useRef(false);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onFechar();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onFechar]);

  // tipo com texto modelo: preenche a descrição vazia; com texto já escrito, pergunta antes de trocar
  function escolherTipo(id: string) {
    setTipoId(id);
    const modelo = tipos.find((t) => String(t.id) === id)?.modelo;
    if (!modelo || descricao === modelo) return;
    if (descricao.trim() && !window.confirm('Trocar o texto já escrito pelo modelo deste tipo de atividade?')) return;
    setDescricao(modelo);
    requestAnimationFrame(() => {
      const el = refDescricao.current;
      if (el) { el.focus(); el.setSelectionRange(modelo.length, modelo.length); }
    });
  }

  const minutos = lerDuracao(duracao);
  const valido = !!casoId && minutos !== null && minutos > 0 && minutos <= 1440 && descricao.trim().length > 0;
  const atalhos = [Math.max(15, unidade), 30, 60, 120].filter((v, i, arr) => arr.indexOf(v) === i);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (!valido || minutos === null) return;
    setSalvando(true);
    setErro(null);
    try {
      const r = await horasApi.criar({
        caso_id: Number(casoId),
        processo_id: processoId ? Number(processoId) : null,
        data: dataLanc,
        minutos,
        descricao: descricao.trim(),
        faturavel: faturavel === 'padrao' ? undefined : faturavel === 'sim',
        tipo_atividade_id: tipoId ? Number(tipoId) : null,
      });
      localStorage.setItem(ULTIMO_CASO, casoId);
      setDuracao('');
      setDescricao('');
      setTipoId('');
      setFaturavel('padrao');
      onLancado(r.apontamento, continuar.current);
      refDuracao.current?.focus();
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao lançar as horas.');
    } finally {
      setSalvando(false);
      continuar.current = false;
    }
  }

  return (
    <div className="fixed inset-0 z-40 bg-black/30 flex items-start md:items-center justify-center p-4 overflow-y-auto" onClick={onFechar}>
      <form onSubmit={enviar} onClick={(e) => e.stopPropagation()} className="w-full max-w-2xl rounded-[26px] bg-white p-6 space-y-4 shadow-xl">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-base font-semibold text-[#1c2026]">
            {copia ? <Copy className="w-4 h-4 text-[#e07a5f]" /> : <Clock className="w-4 h-4 text-[#e07a5f]" />}
            {copia ? 'Duplicar lançamento' : 'Lançar horas'}
            <span className="text-[11px] font-normal text-neutral-400">como {sessao.usuario.nome}</span>
          </div>
          <button type="button" onClick={onFechar} className="cursor-pointer" aria-label="Fechar"><X className="w-4 h-4" /></button>
        </div>
        {erro && <div className="rounded-xl bg-red-50 border border-red-200 p-2.5 text-xs text-red-800">{erro}</div>}
        {copia && (
          <div className="rounded-xl bg-[#fff6f2] px-3 py-2 text-xs text-[#8a3f2c]">
            Cópia do lançamento de {formatarDataCurta(copia.data)}. Escolha a nova data e ajuste o que precisar.
          </div>
        )}

        <CamposCaso casos={casos} casoId={casoId} processoId={processoId} onCaso={setCasoId} onProcesso={setProcessoId} autoFocus={!casoId} />

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <label className={ROTULO}>
            <span>Data</span>
            <input type="date" value={dataLanc} max={hojeIso()} onChange={(e) => setDataLanc(e.target.value)} className={`${INPUT} ${copia ? 'border-[#e07a5f]' : ''}`} required autoFocus={!!copia} />
          </label>
          <label className={`${ROTULO} md:col-span-2`}>
            <span>Tempo (h:mm)</span>
            <div className="flex flex-wrap items-center gap-2">
              <input ref={refDuracao} value={duracao} onChange={(e) => setDuracao(e.target.value)} placeholder="1:20" inputMode="numeric" className={`${INPUT} w-28!`} autoFocus={!!casoId && !copia} />
              {atalhos.map((m) => (
                <button key={m} type="button" onClick={() => setDuracao(`${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`)} className="rounded-full border border-black/[0.08] bg-white px-2.5 py-1 text-[11px] text-neutral-600 hover:border-[#e07a5f] cursor-pointer tabular-nums">
                  {formatarDuracao(m)}
                </button>
              ))}
            </div>
            <PreviaDuracao texto={duracao} unidade={unidade} />
          </label>
        </div>

        <label className={ROTULO}>
          <span>Tipo de atividade (opcional)</span>
          <select value={tipoId} onChange={(e) => escolherTipo(e.target.value)} className={INPUT}>
            <option value="">Sem tipo</option>
            {tipos.map((t) => (
              <option key={t.id} value={t.id}>{t.nome}</option>
            ))}
          </select>
        </label>

        <label className={ROTULO}>
          <span className="flex justify-between">
            <span>O que foi feito</span>
            <span className="font-normal text-neutral-400 tabular-nums">{descricao.length}/2000</span>
          </span>
          <textarea
            ref={refDescricao}
            value={descricao}
            onChange={(e) => setDescricao(e.target.value)}
            rows={5}
            maxLength={2000}
            placeholder="Ex.: reunião com o cliente sobre a proposta de acordo; análise dos documentos enviados; minuta da contraproposta."
            className={`${INPUT} resize-y min-h-[110px] leading-relaxed`}
          />
        </label>

        <div className="flex flex-col-reverse md:flex-row md:items-center justify-between gap-3">
          <select value={faturavel} onChange={(e) => setFaturavel(e.target.value as 'padrao' | 'sim' | 'nao')} className={`${INPUT} md:w-auto!`} aria-label="Faturável">
            <option value="padrao">Faturável: conforme o caso</option>
            <option value="sim">Faturável</option>
            <option value="nao">Não faturável</option>
          </select>
          <div className="flex gap-2 justify-end">
            <button type="button" onClick={(e) => { continuar.current = true; e.currentTarget.form?.requestSubmit(); }} disabled={!valido || salvando} className="rounded-full border border-black/[0.1] px-4 py-2 text-xs font-medium text-neutral-700 hover:bg-[#f6f5f2] disabled:opacity-40 cursor-pointer">
              Lançar e continuar
            </button>
            <button type="submit" disabled={!valido || salvando} className="inline-flex items-center gap-1.5 rounded-full bg-[#e07a5f] hover:bg-[#c46247] disabled:opacity-40 text-white px-5 py-2 text-xs font-medium cursor-pointer shadow-xs">
              <Plus className="w-3.5 h-3.5" /> {salvando ? 'Lançando…' : 'Lançar'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}

function LinhaApontamento({
  a,
  destaque,
  mostrarQuem,
  podeEditar,
  onEditar,
  onExcluir,
  onDuplicar,
}: {
  a: Apontamento;
  destaque: boolean;
  mostrarQuem: boolean;
  podeEditar: boolean;
  onEditar: () => void;
  onExcluir: () => void;
  onDuplicar?: () => void;
}) {
  const ajustado = a.situacao === 'aprovado' && a.minutos_cobrados !== a.minutos;
  const chip = ajustado ? { rotulo: 'Ajustado', cls: 'bg-[#fef3d6] text-[#8a5a00]' } : CHIP[a.situacao];
  return (
    <div className={`flex flex-wrap md:flex-nowrap items-start gap-3 px-4 py-3 transition-colors ${destaque ? 'bg-[#fff6f2]' : ''}`}>
      <div className="w-16 shrink-0 text-sm font-semibold tabular-nums text-[#1c2026]">
        {formatarDuracao(a.minutos)}
        {(ajustado || a.situacao === 'glosado') && (
          <div className="text-[10px] font-normal text-neutral-500">cobra {formatarDuracao(a.minutos_cobrados)}</div>
        )}
      </div>
      <div className="flex-1 min-w-0">
        <div className="text-xs text-neutral-500 truncate">
          {a.cliente_nome} · {a.caso_titulo}
          {a.numero_cnj && ` · ${a.numero_cnj}`}
          {mostrarQuem && ` · ${a.usuario_nome}`}
        </div>
        <div className="text-sm text-[#1c2026] break-words whitespace-pre-line">
          {a.tipo_atividade_nome && <span className="mr-1.5 inline-block rounded-md bg-[#f6f5f2] px-1.5 py-0.5 text-[10px] font-medium text-neutral-600 align-middle">{a.tipo_atividade_nome}</span>}
          {a.descricao}
        </div>
        {a.revisao_motivo && <div className="text-[11px] text-neutral-500 mt-0.5">Motivo da revisão: {a.revisao_motivo}</div>}
      </div>
      <div className="flex items-center gap-2 shrink-0">
        {destaque && <span className="rounded-full bg-[#e07a5f] px-2 py-0.5 text-[10px] font-medium text-white">novo</span>}
        {!a.faturavel && <span className="rounded-full bg-[#f3f1ec] px-2 py-0.5 text-[10px] text-neutral-500">não faturável</span>}
        <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${chip.cls}`}>{chip.rotulo}</span>
        {onDuplicar && (
          <button type="button" onClick={onDuplicar} className="p-1.5 rounded-full hover:bg-[#f6f5f2] text-neutral-500 hover:text-[#c46247] cursor-pointer" aria-label="Duplicar lançamento" title="Duplicar (mesmo cliente, caso, processo, tempo e texto, em outra data)">
            <Copy className="w-3.5 h-3.5" />
          </button>
        )}
        {podeEditar && (
          <>
            <button type="button" onClick={onEditar} className="p-1.5 rounded-full hover:bg-[#f6f5f2] text-neutral-500 cursor-pointer" aria-label="Editar lançamento">
              <Pencil className="w-3.5 h-3.5" />
            </button>
            <button type="button" onClick={onExcluir} className="p-1.5 rounded-full hover:bg-red-50 text-neutral-500 hover:text-red-700 cursor-pointer" aria-label="Excluir lançamento">
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </>
        )}
      </div>
    </div>
  );
}

function ModalEditar({ a, tipos, unidade, onFechar, onSalvo }: { a: Apontamento; tipos: TipoAtividade[]; unidade: number; onFechar: () => void; onSalvo: () => void }) {
  const [tipoId, setTipoId] = useState(a.tipo_atividade_id ? String(a.tipo_atividade_id) : '');
  // tipo desativado depois do lançamento continua aparecendo neste lançamento
  const opcoesTipo = a.tipo_atividade_id && !tipos.some((t) => t.id === a.tipo_atividade_id)
    ? [...tipos, { id: a.tipo_atividade_id, nome: `${a.tipo_atividade_nome} (desativado)` }]
    : tipos;
  const [duracao, setDuracao] = useState(`${Math.floor(a.minutos / 60)}:${String(a.minutos % 60).padStart(2, '0')}`);
  const [descricao, setDescricao] = useState(a.descricao);
  const [dataLanc, setDataLanc] = useState(a.data.slice(0, 10));
  const [faturavel, setFaturavel] = useState(a.faturavel);
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const minutos = lerDuracao(duracao);

  async function salvar(e: FormEvent) {
    e.preventDefault();
    if (minutos === null || minutos <= 0 || !descricao.trim()) return;
    setSalvando(true);
    try {
      await horasApi.editar(a.id, { minutos, descricao: descricao.trim(), data: dataLanc, faturavel, tipo_atividade_id: tipoId ? Number(tipoId) : null });
      onSalvo();
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao salvar.');
    } finally {
      setSalvando(false);
    }
  }

  return (
    <div className="fixed inset-0 z-40 bg-black/30 flex items-center justify-center p-4" onClick={onFechar}>
      <form onSubmit={salvar} onClick={(e) => e.stopPropagation()} className="w-full max-w-2xl rounded-[26px] bg-white p-6 space-y-3 shadow-xl">
        <div className="flex items-center justify-between">
          <div className="text-sm font-semibold">Editar lançamento</div>
          <button type="button" onClick={onFechar} className="cursor-pointer" aria-label="Fechar"><X className="w-4 h-4" /></button>
        </div>
        <div className="text-xs text-neutral-500">{a.cliente_nome} · {a.caso_titulo}{a.numero_cnj ? ` · ${a.numero_cnj}` : ''}</div>
        {erro && <div className="rounded-xl bg-red-50 border border-red-200 p-2.5 text-xs text-red-800">{erro}</div>}
        <div className="grid grid-cols-2 gap-2.5">
          <label className={ROTULO}>
            <span>Data</span>
            <input type="date" value={dataLanc} max={hojeIso()} onChange={(e) => setDataLanc(e.target.value)} className={INPUT} />
          </label>
          <label className={ROTULO}>
            <span>Tempo (h:mm)</span>
            <input value={duracao} onChange={(e) => setDuracao(e.target.value)} className={INPUT} />
          </label>
        </div>
        <PreviaDuracao texto={duracao} unidade={unidade} />
        <label className={ROTULO}>
          <span>Tipo de atividade</span>
          <select value={tipoId} onChange={(e) => setTipoId(e.target.value)} className={INPUT}>
            <option value="">Sem tipo</option>
            {opcoesTipo.map((t) => (
              <option key={t.id} value={t.id}>{t.nome}</option>
            ))}
          </select>
        </label>
        <label className={ROTULO}>
          <span>O que foi feito</span>
          <textarea value={descricao} onChange={(e) => setDescricao(e.target.value)} rows={6} maxLength={2000} className={`${INPUT} resize-y min-h-[120px] leading-relaxed`} />
        </label>
        <label className="flex items-center gap-2 text-xs text-neutral-600">
          <input type="checkbox" checked={faturavel} onChange={(e) => setFaturavel(e.target.checked)} /> Faturável
        </label>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onFechar} className="rounded-full px-4 py-2 text-xs text-neutral-600 hover:bg-[#f6f5f2] cursor-pointer">Cancelar</button>
          <button type="submit" disabled={salvando || minutos === null || minutos <= 0 || !descricao.trim()} className="rounded-full bg-[#1c2026] text-white px-4 py-2 text-xs font-medium disabled:opacity-40 cursor-pointer">
            {salvando ? 'Salvando…' : 'Salvar'}
          </button>
        </div>
      </form>
    </div>
  );
}

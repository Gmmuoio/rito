// Despesas (Issue #58): custas, cópias, deslocamento etc. lançadas no caso do cliente.
// Reembolsável = cobrar do cliente na fatura (depois de aprovada na revisão). Quem pagou do próprio bolso
// fica "a reembolsar" até quem fatura marcar como pago. Comprovante (PDF/foto) é opcional.
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { AlertTriangle, ChevronLeft, ChevronRight, Copy, Paperclip, Pencil, Plus, Receipt, Trash2, Undo2, Wallet, X } from 'lucide-react';
import { ErroApi, arquivosApi, type SessaoRito } from '../lib/api';
import {
  despesasApi,
  formatarReais,
  horasApi,
  lerReais,
  podeFaturar,
  podeRevisar,
  reaisParaCampo,
  temPermissao,
  tiposDespesaApi,
  type CasoParaLancar,
  type Despesa,
  type SituacaoApontamento,
  type TipoDespesa,
} from '../lib/api-faturamento';
import { formatarDataCurta, hojeIso, somarDiasIso } from '../lib/format';
import { CamposCaso } from '../components/CamposCaso';

import { Paginado } from '../ui/kit';
const ULTIMO_CASO = 'rito.despesas.ultimoCaso';
const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const LIMITE_BYTES = 5 * 1024 * 1024;
const SELECT = 'rounded-full border border-black/[0.08] bg-white px-3 py-1.5 text-xs focus:outline-none focus:border-[#e07a5f] max-w-[16rem]';
const INPUT = 'w-full rounded-xl border border-black/[0.08] bg-white px-3 py-2 text-sm focus:outline-none focus:border-[#e07a5f]';
const ROTULO = 'block space-y-1 text-[11px] font-medium text-neutral-600';

const CHIP: Record<SituacaoApontamento, { rotulo: string; cls: string }> = {
  aberto: { rotulo: 'Em aberto', cls: 'bg-[#f3f1ec] text-neutral-600' },
  aprovado: { rotulo: 'Aprovada', cls: 'bg-[#dff2ea] text-[#174f3d]' },
  glosado: { rotulo: 'Glosada', cls: 'bg-red-50 text-red-700' },
  faturado: { rotulo: 'Faturada', cls: 'bg-[var(--r-sup-3)] text-[var(--r-tinta)]' },
};

const inicioMes = (iso: string) => `${iso.slice(0, 7)}-01`;
function fimMes(iso: string): string {
  const [y, m] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}
function somarMeses(iso: string, n: number): string {
  const [y, m] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 10);
}
function nomeMes(iso: string): string {
  const [y, m] = iso.split('-').map(Number);
  return new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, 1)));
}
function diaDaSemana(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return DIAS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
}

/** envia o arquivo para o cofre de documentos do cliente e devolve o id (vira o comprovante da despesa) */
async function enviarComprovante(arquivo: File, clienteId: number): Promise<number> {
  if (arquivo.size > LIMITE_BYTES) throw new ErroApi('Comprovante acima de 5 MB.', 413);
  const base64 = await new Promise<string>((ok, falhou) => {
    const leitor = new FileReader();
    leitor.onload = () => ok(String(leitor.result));
    leitor.onerror = () => falhou(new ErroApi('Não foi possível ler o arquivo.', 400));
    leitor.readAsDataURL(arquivo);
  });
  const r = await arquivosApi.enviar({ cliente_id: clienteId, titulo: `Comprovante de despesa — ${arquivo.name}`, nome_arquivo: arquivo.name, conteudo_base64: base64 });
  return r.documento.id;
}

export function PaginaDespesas({ sessao }: { sessao: SessaoRito }) {
  const revisor = podeRevisar(sessao) || temPermissao(sessao, 'faturar');
  const fatura = podeFaturar(sessao);
  const hoje = hojeIso();
  const [mes, setMes] = useState(inicioMes(hoje));
  const [modo, setModo] = useState<'mes' | 'reembolsar'>('mes');
  const [deQuem, setDeQuem] = useState<'eu' | 'todos'>('eu');
  const [filtroCliente, setFiltroCliente] = useState('');
  const [filtroSit, setFiltroSit] = useState<SituacaoApontamento | 'todos'>('todos');
  const [casos, setCasos] = useState<CasoParaLancar[]>([]);
  const [tipos, setTipos] = useState<TipoDespesa[]>([]);
  const [lista, setLista] = useState<Despesa[] | null>(null);
  const [totais, setTotais] = useState({ valor_centavos: 0, reembolsavel_centavos: 0, a_reembolsar_centavos: 0 });
  const [aviso, setAviso] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [modal, setModal] = useState<{ modo: 'nova' | 'editar' | 'duplicar'; d?: Despesa } | null>(null);
  const [destaque, setDestaque] = useState<number | null>(null);
  const falhar = (e: unknown, padrao: string) => setErro(e instanceof ErroApi ? e.message : padrao);

  useEffect(() => {
    horasApi.casos().then((r) => setCasos(r.casos)).catch((e) => falhar(e, 'Erro ao carregar os casos.'));
    tiposDespesaApi.listar().then((r) => setTipos(r.tipos)).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (destaque === null) return;
    const t = setTimeout(() => setDestaque(null), 8000);
    return () => clearTimeout(t);
  }, [destaque]);

  async function carregar() {
    try {
      const r = await despesasApi.listar(
        modo === 'reembolsar'
          ? { reembolso: 'pendente' }
          : {
              de: mes,
              ate: fimMes(mes),
              usuario: deQuem === 'eu' ? sessao.usuario.id : undefined,
              cliente: filtroCliente ? Number(filtroCliente) : undefined,
              situacao: filtroSit,
            },
      );
      setLista(r.despesas);
      setTotais(r.totais);
    } catch (e) {
      setLista([]);
      falhar(e, 'Erro ao carregar as despesas.');
    }
  }
  useEffect(() => {
    void carregar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mes, modo, deQuem, filtroCliente, filtroSit]);

  const clientes = useMemo(() => {
    const m = new Map<number, string>();
    for (const c of casos) m.set(c.cliente_id, c.cliente_nome);
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1], 'pt-BR'));
  }, [casos]);
  const porDia = useMemo(() => {
    const m = new Map<string, Despesa[]>();
    for (const d of lista || []) m.set(d.data.slice(0, 10), [...(m.get(d.data.slice(0, 10)) || []), d]);
    return [...m.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }, [lista]);

  async function executar(fn: () => Promise<unknown>, msg: string) {
    try {
      await fn();
      setErro(null);
      setAviso(msg);
      await carregar();
    } catch (e) {
      falhar(e, 'Não foi possível concluir.');
    }
  }
  const podeMexer = (d: Despesa) => d.usuario_id === sessao.usuario.id || temPermissao(sessao, 'aprovar_horas_todos');

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#1c2026]">Despesas</h1>
          <p className="text-xs text-neutral-500 mt-0.5">Gastos do caso: o que for reembolsável vai para a fatura do cliente depois de aprovado.</p>
        </div>
        <button type="button" onClick={() => setModal({ modo: 'nova' })} className="inline-flex items-center gap-1.5 rounded-full bg-[#e07a5f] hover:bg-[#c46247] text-white px-5 py-2.5 text-sm font-medium cursor-pointer shadow-xs">
          <Plus className="w-4 h-4" /> Nova despesa
        </button>
      </div>

      {aviso && (
        <div className="flex items-center justify-between rounded-2xl bg-[#dff2ea] border border-[#bde3d3] px-4 py-3 text-xs font-medium text-[#174f3d]">
          <span>{aviso}</span>
          <button type="button" onClick={() => setAviso(null)} className="cursor-pointer" aria-label="Fechar aviso"><X className="w-3.5 h-3.5" /></button>
        </div>
      )}
      {erro && (
        <div className="flex items-start justify-between gap-2.5 rounded-2xl bg-red-50 border border-red-200 p-3.5 text-sm text-red-800">
          <span className="flex items-start gap-2.5"><AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />{erro}</span>
          <button type="button" onClick={() => setErro(null)} className="cursor-pointer" aria-label="Fechar erro"><X className="w-3.5 h-3.5" /></button>
        </div>
      )}

      <div className="rounded-[26px] border border-black/[0.06] bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {modo === 'mes' ? (
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => setMes(somarMeses(mes, -1))} className="p-2 rounded-full hover:bg-[#f6f5f2] cursor-pointer" aria-label="Mês anterior"><ChevronLeft className="w-4 h-4" /></button>
              <div className="text-sm font-semibold text-[#1c2026] first-letter:uppercase min-w-[9rem] text-center">{nomeMes(mes)}</div>
              <button type="button" onClick={() => setMes(somarMeses(mes, 1))} disabled={fimMes(mes) >= hoje} className="p-2 rounded-full hover:bg-[#f6f5f2] cursor-pointer disabled:opacity-30 disabled:cursor-default" aria-label="Próximo mês"><ChevronRight className="w-4 h-4" /></button>
              {mes !== inicioMes(hoje) && <button type="button" onClick={() => setMes(inicioMes(hoje))} className="text-xs text-[#c46247] hover:underline cursor-pointer">este mês</button>}
            </div>
          ) : (
            <div className="text-sm font-semibold text-[#1c2026]">Reembolsos pendentes aos profissionais</div>
          )}
          {fatura && (
            <div className="flex rounded-full bg-[#f6f5f2] p-1">
              {([['mes', 'Por mês'], ['reembolsar', 'A reembolsar']] as const).map(([id, rotulo]) => (
                <button key={id} type="button" onClick={() => setModo(id)} className={`rounded-full px-3.5 py-1.5 text-xs font-medium cursor-pointer ${modo === id ? 'bg-[#e07a5f] text-white shadow-xs' : 'text-neutral-600 hover:text-[#1c2026]'}`}>{rotulo}</button>
              ))}
            </div>
          )}
        </div>

        {modo === 'mes' && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            {revisor && (
              <select value={deQuem} onChange={(e) => setDeQuem(e.target.value as 'eu' | 'todos')} className={SELECT}>
                <option value="eu">Minhas despesas</option>
                <option value="todos">Todas que eu acompanho</option>
              </select>
            )}
            <select value={filtroCliente} onChange={(e) => setFiltroCliente(e.target.value)} className={SELECT} aria-label="Cliente">
              <option value="">Todos os clientes</option>
              {clientes.map(([id, nome]) => <option key={id} value={id}>{nome}</option>)}
            </select>
            <select value={filtroSit} onChange={(e) => setFiltroSit(e.target.value as SituacaoApontamento | 'todos')} className={SELECT} aria-label="Situação">
              <option value="todos">Qualquer situação</option>
              {Object.entries(CHIP).map(([k, v]) => <option key={k} value={k}>{v.rotulo}</option>)}
            </select>
          </div>
        )}

        <div className="flex flex-wrap gap-6 rounded-2xl bg-[#f6f5f2] px-4 py-3 text-xs">
          <div><span className="text-neutral-500">Total</span> <strong className="tabular-nums">{formatarReais(totais.valor_centavos)}</strong></div>
          <div><span className="text-neutral-500">Cobrar do cliente</span> <strong className="tabular-nums">{formatarReais(totais.reembolsavel_centavos)}</strong></div>
          <div><span className="text-neutral-500">A reembolsar ao profissional</span> <strong className="tabular-nums">{formatarReais(totais.a_reembolsar_centavos)}</strong></div>
        </div>

        {lista === null ? (
          <div className="text-xs text-neutral-400 py-6 text-center">Carregando...</div>
        ) : lista.length === 0 ? (
          <div className="text-xs text-neutral-400 py-10 text-center">{modo === 'mes' ? 'Nenhuma despesa neste mês.' : 'Nenhum reembolso pendente.'}</div>
        ) : (
          <div className="space-y-4">
            <Paginado itens={porDia} rotulo="dias">{(visPorDia) => visPorDia.map(([dia, itens]) => (
              <div key={dia}>
                <div className="flex items-center justify-between px-1 pb-1.5 text-[11px] font-medium text-neutral-500">
                  <span className="capitalize">{diaDaSemana(dia)}, {formatarDataCurta(dia)}</span>
                  <span className="tabular-nums">{formatarReais(itens.reduce((s, d) => s + d.valor_centavos, 0))}</span>
                </div>
                <div className="divide-y divide-black/[0.05] rounded-2xl border border-black/[0.06]">
                  {itens.map((d) => (
                    <LinhaDespesa
                      key={d.id}
                      d={d}
                      destaque={d.id === destaque}
                      mostrarQuem={deQuem === 'todos' || modo === 'reembolsar'}
                      podeEditar={d.situacao === 'aberto' && podeMexer(d)}
                      onDuplicar={d.usuario_id === sessao.usuario.id ? () => setModal({ modo: 'duplicar', d }) : undefined}
                      onEditar={() => setModal({ modo: 'editar', d })}
                      onExcluir={() => {
                        if (window.confirm(`Excluir a despesa de ${formatarReais(d.valor_centavos)}?`)) void executar(() => despesasApi.excluir(d.id), 'Despesa excluída.');
                      }}
                      onAnexar={podeMexer(d) ? async (arquivo) => {
                        await executar(async () => despesasApi.editar(d.id, { comprovante_id: await enviarComprovante(arquivo, d.cliente_id) }), 'Comprovante anexado.');
                      } : undefined}
                      onReembolso={fatura && d.pago_por === 'profissional' && ['aprovado', 'faturado'].includes(d.situacao)
                        ? (pago) => void executar(() => despesasApi.reembolso(d.id, pago), pago ? 'Reembolso marcado como pago.' : 'Reembolso voltou para pendente.')
                        : undefined}
                    />
                  ))}
                </div>
              </div>
            ))}</Paginado>
          </div>
        )}
      </div>

      {modal && (
        <ModalDespesa
          sessao={sessao}
          casos={casos}
          tipos={tipos}
          modo={modal.modo}
          base={modal.d}
          onFechar={() => setModal(null)}
          onSalvo={(d, msg, continuar) => {
            setErro(null);
            setAviso(msg);
            setDestaque(d.id);
            if (!continuar) setModal(null);
            if (modo === 'mes' && (d.data < mes || d.data > fimMes(mes))) setMes(inicioMes(d.data));
            else void carregar();
          }}
        />
      )}
    </div>
  );
}

function LinhaDespesa({
  d,
  destaque,
  mostrarQuem,
  podeEditar,
  onDuplicar,
  onEditar,
  onExcluir,
  onAnexar,
  onReembolso,
}: {
  d: Despesa;
  destaque: boolean;
  mostrarQuem: boolean;
  podeEditar: boolean;
  onDuplicar?: () => void;
  onEditar: () => void;
  onExcluir: () => void;
  onAnexar?: (arquivo: File) => Promise<void>;
  onReembolso?: (pago: boolean) => void;
}) {
  const refArquivo = useRef<HTMLInputElement>(null);
  const chip = CHIP[d.situacao];
  return (
    <div className={`flex flex-wrap md:flex-nowrap items-start gap-3 px-4 py-3 ${destaque ? 'bg-[#fff6f2]' : ''}`}>
      <div className="w-24 shrink-0 text-sm font-semibold tabular-nums text-[#1c2026]">{formatarReais(d.valor_centavos)}</div>
      <div className="flex-1 min-w-0">
        <div className="text-xs text-neutral-500 truncate">
          {d.cliente_nome} · {d.caso_titulo}{d.numero_cnj && ` · ${d.numero_cnj}`}{mostrarQuem && ` · ${d.usuario_nome}`}
          {mostrarQuem && ` · ${formatarDataCurta(d.data)}`}
        </div>
        <div className="text-sm text-[#1c2026] break-words whitespace-pre-line">
          {d.tipo_despesa_nome && <span className="mr-1.5 inline-block rounded-md bg-[#f6f5f2] px-1.5 py-0.5 text-[10px] font-medium text-neutral-600 align-middle">{d.tipo_despesa_nome}</span>}
          {d.descricao}
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px]">
          <span className={`rounded-full px-2 py-0.5 ${d.reembolsavel ? 'bg-[var(--r-sup-3)] text-[var(--r-tinta)]' : 'bg-[#f3f1ec] text-neutral-500'}`}>{d.reembolsavel ? 'cobrar do cliente' : 'não cobra do cliente'}</span>
          {d.pago_por === 'profissional' && (
            <span className={`rounded-full px-2 py-0.5 ${d.reembolso_situacao === 'pago' ? 'bg-[#dff2ea] text-[#174f3d]' : 'bg-[#fef3d6] text-[#8a5a00]'}`}>
              {d.reembolso_situacao === 'pago' ? `reembolsado${d.reembolsado_em ? ` em ${formatarDataCurta(d.reembolsado_em)}` : ''}` : 'pago pelo profissional · reembolso pendente'}
            </span>
          )}
          {d.comprovante_id ? (
            <a href={arquivosApi.urlDownload(d.comprovante_id)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-full bg-[#f6f5f2] px-2 py-0.5 text-neutral-600 hover:text-[#c46247]">
              <Paperclip className="w-3 h-3" /> {d.comprovante_nome || 'comprovante'}
            </a>
          ) : onAnexar && (
            <>
              <button type="button" onClick={() => refArquivo.current?.click()} className="inline-flex items-center gap-1 rounded-full border border-dashed border-black/[0.15] px-2 py-0.5 text-neutral-500 hover:text-[#c46247] cursor-pointer">
                <Paperclip className="w-3 h-3" /> anexar comprovante
              </button>
              <input ref={refArquivo} type="file" accept=".pdf,.png,.jpg,.jpeg,.webp" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void onAnexar(f); }} />
            </>
          )}
        </div>
        {d.revisao_motivo && <div className="text-[11px] text-neutral-500 mt-0.5">Motivo da revisão: {d.revisao_motivo}</div>}
      </div>
      <div className="flex items-center gap-2 shrink-0">
        <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${chip.cls}`}>{chip.rotulo}</span>
        {onReembolso && (
          d.reembolso_situacao === 'pago' ? (
            <button type="button" onClick={() => onReembolso(false)} className="inline-flex items-center gap-1 rounded-full border border-black/[0.08] px-2.5 py-1 text-[11px] text-neutral-600 cursor-pointer" title="Desfazer reembolso"><Undo2 className="w-3 h-3" /> Desfazer</button>
          ) : (
            <button type="button" onClick={() => onReembolso(true)} className="inline-flex items-center gap-1 rounded-full bg-[#dff2ea] text-[#174f3d] px-2.5 py-1 text-[11px] font-medium cursor-pointer"><Wallet className="w-3 h-3" /> Marcar reembolsado</button>
          )
        )}
        {onDuplicar && (
          <button type="button" onClick={onDuplicar} className="p-1.5 rounded-full hover:bg-[#f6f5f2] text-neutral-500 hover:text-[#c46247] cursor-pointer" aria-label="Duplicar despesa" title="Duplicar em outra data"><Copy className="w-3.5 h-3.5" /></button>
        )}
        {podeEditar && (
          <>
            <button type="button" onClick={onEditar} className="p-1.5 rounded-full hover:bg-[#f6f5f2] text-neutral-500 cursor-pointer" aria-label="Editar despesa"><Pencil className="w-3.5 h-3.5" /></button>
            <button type="button" onClick={onExcluir} className="p-1.5 rounded-full hover:bg-red-50 text-neutral-500 hover:text-red-700 cursor-pointer" aria-label="Excluir despesa"><Trash2 className="w-3.5 h-3.5" /></button>
          </>
        )}
      </div>
    </div>
  );
}

function ModalDespesa({
  sessao,
  casos,
  tipos,
  modo,
  base,
  onFechar,
  onSalvo,
}: {
  sessao: SessaoRito;
  casos: CasoParaLancar[];
  tipos: TipoDespesa[];
  modo: 'nova' | 'editar' | 'duplicar';
  base?: Despesa;
  onFechar: () => void;
  onSalvo: (d: Despesa, msg: string, continuar: boolean) => void;
}) {
  const editar = modo === 'editar';
  const [casoId, setCasoId] = useState(() => String(base?.caso_id || localStorage.getItem(ULTIMO_CASO) || ''));
  const [processoId, setProcessoId] = useState(base?.processo_id ? String(base.processo_id) : '');
  const [dataDesp, setDataDesp] = useState(editar && base ? base.data.slice(0, 10) : hojeIso());
  // editar mantém o tipo mesmo desativado; na cópia só vem se ainda estiver ativo
  const [tipoId, setTipoId] = useState(() =>
    base?.tipo_despesa_id && (editar || tipos.some((t) => t.id === base.tipo_despesa_id)) ? String(base.tipo_despesa_id) : '',
  );
  const [valor, setValor] = useState(base ? reaisParaCampo(base.valor_centavos) : '');
  const [descricao, setDescricao] = useState(base?.descricao ?? '');
  const [reembolsavel, setReembolsavel] = useState(base ? base.reembolsavel : true);
  const [pagoPor, setPagoPor] = useState<'escritorio' | 'profissional'>(base?.pago_por ?? 'escritorio');
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const continuar = useRef(false);
  const opcoesTipo = editar && base?.tipo_despesa_id && !tipos.some((t) => t.id === base.tipo_despesa_id)
    ? [...tipos, { id: base.tipo_despesa_id, nome: `${base.tipo_despesa_nome} (desativado)` }]
    : tipos;

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onFechar();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onFechar]);

  const centavos = lerReais(valor);
  const valido = !!casoId && centavos !== null && centavos > 0 && descricao.trim().length > 0 && !!dataDesp;

  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (!valido || centavos === null) return;
    setSalvando(true);
    setErro(null);
    try {
      const clienteId = editar && base ? base.cliente_id : casos.find((c) => String(c.id) === casoId)?.cliente_id;
      const comprovanteId = arquivo && clienteId ? await enviarComprovante(arquivo, clienteId) : undefined;
      const dados = {
        processo_id: processoId ? Number(processoId) : null,
        data: dataDesp,
        tipo_despesa_id: tipoId ? Number(tipoId) : null,
        descricao: descricao.trim(),
        valor_centavos: centavos,
        reembolsavel,
        pago_por: pagoPor,
        ...(comprovanteId ? { comprovante_id: comprovanteId } : {}),
      };
      const r = editar && base ? await despesasApi.editar(base.id, dados) : await despesasApi.criar({ caso_id: Number(casoId), ...dados });
      if (!editar) localStorage.setItem(ULTIMO_CASO, casoId);
      const msg = editar ? 'Despesa atualizada.' : `Despesa lançada: ${formatarReais(r.despesa.valor_centavos)} em ${r.despesa.cliente_nome} · ${r.despesa.caso_titulo}.`;
      if (continuar.current) {
        setValor('');
        setDescricao('');
        setArquivo(null);
      }
      onSalvo(r.despesa, msg, continuar.current && !editar);
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao salvar a despesa.');
    } finally {
      setSalvando(false);
      continuar.current = false;
    }
  }

  const titulo = { nova: 'Nova despesa', editar: 'Editar despesa', duplicar: 'Duplicar despesa' }[modo];
  return (
    <div className="fixed inset-0 z-40 bg-black/30 flex items-start md:items-center justify-center p-4 overflow-y-auto" onClick={onFechar}>
      <form onSubmit={enviar} onClick={(e) => e.stopPropagation()} className="w-full max-w-2xl rounded-[26px] bg-white p-6 space-y-4 shadow-xl">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-base font-semibold text-[#1c2026]">
            {modo === 'duplicar' ? <Copy className="w-4 h-4 text-[#e07a5f]" /> : <Receipt className="w-4 h-4 text-[#e07a5f]" />} {titulo}
            <span className="text-[11px] font-normal text-neutral-400">{editar && base ? `de ${base.usuario_nome}` : `como ${sessao.usuario.nome}`}</span>
          </div>
          <button type="button" onClick={onFechar} className="cursor-pointer" aria-label="Fechar"><X className="w-4 h-4" /></button>
        </div>
        {erro && <div className="rounded-xl bg-red-50 border border-red-200 p-2.5 text-xs text-red-800">{erro}</div>}
        {modo === 'duplicar' && base && (
          <div className="rounded-xl bg-[#fff6f2] px-3 py-2 text-xs text-[#8a3f2c]">Cópia da despesa de {formatarDataCurta(base.data)}. Escolha a nova data e ajuste o que precisar.</div>
        )}

        {editar && base ? (
          <div className="text-xs text-neutral-500">{base.cliente_nome} · {base.caso_titulo}{base.numero_cnj ? ` · ${base.numero_cnj}` : ''}</div>
        ) : (
          <CamposCaso casos={casos} casoId={casoId} processoId={processoId} onCaso={setCasoId} onProcesso={setProcessoId} autoFocus={!casoId} />
        )}

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <label className={ROTULO}>
            <span>Data</span>
            <input type="date" value={dataDesp} max={hojeIso()} min={somarDiasIso(hojeIso(), -3650)} onChange={(e) => setDataDesp(e.target.value)} className={`${INPUT} ${modo === 'duplicar' ? 'border-[#e07a5f]' : ''}`} required autoFocus={modo === 'duplicar'} />
          </label>
          <label className={ROTULO}>
            <span>Tipo</span>
            <select value={tipoId} onChange={(e) => setTipoId(e.target.value)} className={INPUT}>
              <option value="">Sem tipo</option>
              {opcoesTipo.map((t) => <option key={t.id} value={t.id}>{t.nome}</option>)}
            </select>
          </label>
          <label className={ROTULO}>
            <span>Valor (R$)</span>
            <input value={valor} onChange={(e) => setValor(e.target.value)} inputMode="decimal" placeholder="0,00" className={`${INPUT} tabular-nums`} autoFocus={!!casoId && modo === 'nova'} />
          </label>
        </div>

        <label className={ROTULO}>
          <span>Descrição</span>
          <textarea value={descricao} onChange={(e) => setDescricao(e.target.value)} rows={3} maxLength={2000} placeholder="Ex.: custas de distribuição da ação; táxi até o fórum de Pinheiros." className={`${INPUT} resize-y leading-relaxed`} />
        </label>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="rounded-2xl border border-black/[0.06] p-3 space-y-1.5">
            <div className="text-[11px] font-medium text-neutral-600">Cobrar do cliente?</div>
            <label className="flex items-center gap-2 text-xs cursor-pointer"><input type="radio" checked={reembolsavel} onChange={() => setReembolsavel(true)} /> Sim, reembolsável (entra na fatura)</label>
            <label className="flex items-center gap-2 text-xs cursor-pointer"><input type="radio" checked={!reembolsavel} onChange={() => setReembolsavel(false)} /> Não, custo do escritório</label>
          </div>
          <div className="rounded-2xl border border-black/[0.06] p-3 space-y-1.5">
            <div className="text-[11px] font-medium text-neutral-600">Quem pagou?</div>
            <label className="flex items-center gap-2 text-xs cursor-pointer"><input type="radio" checked={pagoPor === 'escritorio'} onChange={() => setPagoPor('escritorio')} /> O escritório</label>
            <label className="flex items-center gap-2 text-xs cursor-pointer"><input type="radio" checked={pagoPor === 'profissional'} onChange={() => setPagoPor('profissional')} /> {editar && base && base.usuario_id !== sessao.usuario.id ? base.usuario_nome : 'Eu'}, do próprio bolso (pedir reembolso)</label>
          </div>
        </div>

        <label className={ROTULO}>
          <span>Comprovante (opcional, PDF ou foto até 5 MB)</span>
          {editar && base?.comprovante_id && !arquivo && <span className="block font-normal text-neutral-500">Já anexado: {base.comprovante_nome}. Escolha outro arquivo para trocar.</span>}
          <input type="file" accept=".pdf,.png,.jpg,.jpeg,.webp" onChange={(e) => setArquivo(e.target.files?.[0] ?? null)} className="block w-full text-xs text-neutral-600 file:mr-3 file:rounded-full file:border-0 file:bg-[#f6f5f2] file:px-3 file:py-1.5 file:text-xs file:text-[#1c2026]" />
        </label>

        <div className="flex justify-end gap-2">
          {!editar && (
            <button type="button" onClick={(e) => { continuar.current = true; e.currentTarget.form?.requestSubmit(); }} disabled={!valido || salvando} className="rounded-full border border-black/[0.1] px-4 py-2 text-xs font-medium text-neutral-700 hover:bg-[#f6f5f2] disabled:opacity-40 cursor-pointer">
              Lançar e continuar
            </button>
          )}
          <button type="submit" disabled={!valido || salvando} className="inline-flex items-center gap-1.5 rounded-full bg-[#e07a5f] hover:bg-[#c46247] disabled:opacity-40 text-white px-5 py-2 text-xs font-medium cursor-pointer shadow-xs">
            {editar ? (salvando ? 'Salvando…' : 'Salvar') : <><Plus className="w-3.5 h-3.5" /> {salvando ? 'Lançando…' : 'Lançar'}</>}
          </button>
        </div>
      </form>
    </div>
  );
}

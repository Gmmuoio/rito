// Faturamento → Faturas (faturar), #58: nova fatura com pré-fatura (memória de cálculo e pendências), lista e
// fatura aberta com horas e processos cobrados; cancelar com motivo (bloqueado se já houver pagamento).
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { AlertTriangle, Calculator, FileText, Plus, X } from 'lucide-react';
import { ErroApi } from '../lib/api';
import {
  casosApi,
  faturasApi,
  formatarDuracao,
  formatarReais,
  type Caso,
  type Fatura,
  type PreFatura,
} from '../lib/api-faturamento';
import { formatarDataCurta, hojeIso } from '../lib/format';

const CARTAO = 'rounded-[26px] border border-black/[0.06] bg-white p-5 space-y-4';
const INPUT = 'w-full rounded-xl border border-black/[0.08] bg-white px-3 py-2 text-sm focus:outline-none focus:border-[#e07a5f]';
const ROTULO = 'block text-xs text-neutral-600 space-y-1';
const n = (v: number | string | null | undefined) => Number(v || 0);
const REGIME: Record<string, string> = { por_hora: 'Por hora', fixo: 'Fixo', por_processo: 'Por processo' };
const TIPO_ITEM: Record<string, string> = { hora: 'hora', glosado: 'glosado', coberto: 'não faturável', franquia: 'na franquia', excedente: 'excedente' };

/** mês anterior inteiro: [primeiro dia, último dia] */
function mesAnterior(): [string, string] {
  const [y, m] = hojeIso().split('-').map(Number);
  const ini = new Date(Date.UTC(y, m - 2, 1));
  const fim = new Date(Date.UTC(y, m - 1, 0));
  return [ini.toISOString().slice(0, 10), fim.toISOString().slice(0, 10)];
}

interface Props {
  onAbrirCaso: (id: number) => void;
  onIrRevisao: (oque?: 'horas' | 'despesas') => void;
  onAviso: (m: string) => void;
  onErro: (m: string) => void;
}

export function FaturamentoFaturas({ onAbrirCaso, onIrRevisao, onAviso, onErro }: Props) {
  const [faturas, setFaturas] = useState<Fatura[] | null>(null);
  const [nova, setNova] = useState(false);
  const [aberta, setAberta] = useState<number | null>(null);
  const [filtro, setFiltro] = useState<'emitida' | 'cancelada' | 'todas'>('emitida');
  const erro = (e: unknown, padrao: string) => onErro(e instanceof ErroApi ? e.message : padrao);

  async function carregar() {
    try {
      const r = await faturasApi.listar({ situacao: filtro });
      setFaturas(r.faturas);
    } catch (e) {
      setFaturas([]);
      erro(e, 'Erro ao carregar as faturas.');
    }
  }
  useEffect(() => {
    void carregar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtro]);

  return (
    <div className="space-y-5">
      {nova ? (
        <NovaFatura
          onFechar={() => setNova(false)}
          onAbrirCaso={onAbrirCaso}
          onIrRevisao={onIrRevisao}
          onEmitida={(f) => {
            setNova(false);
            onAviso(`Fatura nº ${f.numero} emitida: ${formatarReais(n(f.valor_total_centavos))}. A conta a receber já está em Honorários.`);
            void carregar();
            setAberta(f.id);
          }}
          onErro={(e) => erro(e, 'Erro na pré-fatura.')}
        />
      ) : (
        <div className="flex justify-end">
          <button type="button" onClick={() => setNova(true)} className="inline-flex items-center gap-1.5 rounded-full bg-[#e07a5f] hover:bg-[#c46247] text-white px-4 py-2 text-xs font-medium cursor-pointer shadow-xs">
            <Plus className="w-3.5 h-3.5" /> Nova fatura
          </button>
        </div>
      )}

      <div className={CARTAO}>
        <div className="flex items-center justify-between gap-3">
          <div className="text-sm font-semibold text-[#1c2026]">Faturas</div>
          <select value={filtro} onChange={(e) => setFiltro(e.target.value as typeof filtro)} className="rounded-full border border-black/[0.08] bg-white px-3 py-1.5 text-xs" aria-label="Situação">
            <option value="emitida">Emitidas</option>
            <option value="cancelada">Canceladas</option>
            <option value="todas">Todas</option>
          </select>
        </div>
        {faturas === null ? (
          <div className="text-xs text-neutral-400 py-6 text-center">Carregando…</div>
        ) : faturas.length === 0 ? (
          <div className="text-xs text-neutral-400 py-8 text-center">Nenhuma fatura.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-[10px] text-neutral-500">
                  <th className="py-2 pr-3 font-medium">Nº</th>
                  <th className="py-2 pr-3 font-medium">Cliente · caso</th>
                  <th className="py-2 pr-3 font-medium">Período</th>
                  <th className="py-2 pr-3 font-medium">Vencimento</th>
                  <th className="py-2 pr-3 font-medium text-right">Total</th>
                  <th className="py-2 font-medium">Situação</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.05]">
                {faturas.map((f) => (
                  <tr key={f.id} onClick={() => setAberta(f.id)} className="cursor-pointer hover:bg-[#faf9f7]">
                    <td className="py-2.5 pr-3 font-semibold tabular-nums">{f.numero}</td>
                    <td className="py-2.5 pr-3">{f.cliente_nome}<span className="text-neutral-500"> · {f.caso_titulo}</span></td>
                    <td className="py-2.5 pr-3 tabular-nums">{formatarDataCurta(f.periodo_de)} a {formatarDataCurta(f.periodo_ate)}</td>
                    <td className="py-2.5 pr-3 tabular-nums">{formatarDataCurta(f.vencimento)}</td>
                    <td className="py-2.5 pr-3 text-right font-medium tabular-nums">{formatarReais(n(f.valor_total_centavos))}</td>
                    <td className="py-2.5">
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${f.situacao === 'emitida' ? 'bg-[var(--r-sup-3)] text-[var(--r-tinta)]' : 'bg-[#f3f1ec] text-neutral-500'}`}>{f.situacao === 'emitida' ? 'Emitida' : 'Cancelada'}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {aberta !== null && (
        <FaturaAberta
          id={aberta}
          onFechar={() => setAberta(null)}
          onCancelada={(f) => {
            setAberta(null);
            onAviso(`Fatura nº ${f.numero} cancelada. As horas voltaram para aprovadas e a conta em Honorários foi cancelada.`);
            void carregar();
          }}
          onErro={(e) => erro(e, 'Erro na fatura.')}
        />
      )}
    </div>
  );
}

function NovaFatura({
  onFechar,
  onAbrirCaso,
  onIrRevisao,
  onEmitida,
  onErro,
}: {
  onFechar: () => void;
  onAbrirCaso: (id: number) => void;
  onIrRevisao: (oque?: 'horas' | 'despesas') => void;
  onEmitida: (f: Fatura) => void;
  onErro: (e: unknown) => void;
}) {
  const [casos, setCasos] = useState<Caso[]>([]);
  const [casoId, setCasoId] = useState('');
  const [[de, ate], setPeriodo] = useState<[string, string]>(mesAnterior);
  const [pre, setPre] = useState<PreFatura | null>(null);
  const [calculando, setCalculando] = useState(false);
  const [vencimento, setVencimento] = useState('');
  const [obs, setObs] = useState('');
  const [emitindo, setEmitindo] = useState(false);

  useEffect(() => {
    casosApi.listar({ situacao: 'todos' }).then((r) => setCasos(r.casos)).catch(onErro);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => setPre(null), [casoId, de, ate]);

  async function calcular(e: FormEvent) {
    e.preventDefault();
    if (!casoId) return;
    setCalculando(true);
    try {
      const r = await faturasApi.preFatura(Number(casoId), de, ate);
      setPre(r.pre_fatura);
    } catch (err) {
      onErro(err);
    } finally {
      setCalculando(false);
    }
  }
  async function emitir() {
    if (!pre) return;
    setEmitindo(true);
    try {
      const r = await faturasApi.emitir({ caso_id: pre.caso.id, de, ate, vencimento: vencimento || null, observacoes: obs.trim() || null });
      onEmitida(r.fatura);
    } catch (err) {
      onErro(err);
    } finally {
      setEmitindo(false);
    }
  }

  return (
    <div className={CARTAO}>
      <div className="flex items-center justify-between">
        <div className="text-sm font-semibold text-[#1c2026]">Nova fatura</div>
        <button type="button" onClick={onFechar} className="cursor-pointer" aria-label="Fechar"><X className="w-4 h-4" /></button>
      </div>
      <form onSubmit={calcular} className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end">
        <label className={`${ROTULO} md:col-span-6`}>
          <span>Caso</span>
          <select value={casoId} onChange={(e) => setCasoId(e.target.value)} className={INPUT} required>
            <option value="">Escolha o caso…</option>
            {casos.map((k) => <option key={k.id} value={k.id}>{k.cliente_nome} · {k.codigo ? `${k.codigo} ` : ''}{k.titulo}{k.situacao === 'encerrado' ? ' (encerrado)' : ''}</option>)}
          </select>
        </label>
        <label className={`${ROTULO} md:col-span-2`}>
          <span>De</span>
          <input type="date" value={de} onChange={(e) => setPeriodo([e.target.value, ate])} className={INPUT} required />
        </label>
        <label className={`${ROTULO} md:col-span-2`}>
          <span>Até</span>
          <input type="date" value={ate} min={de} onChange={(e) => setPeriodo([de, e.target.value])} className={INPUT} required />
        </label>
        <button type="submit" disabled={!casoId || calculando} className="md:col-span-2 inline-flex items-center justify-center gap-1.5 rounded-full bg-[#1c2026] text-white px-4 py-2.5 text-xs font-medium disabled:opacity-40 cursor-pointer">
          <Calculator className="w-3.5 h-3.5" /> {calculando ? 'Calculando…' : 'Ver pré-fatura'}
        </button>
      </form>

      {pre && <Memoria pre={pre} />}

      {pre && (pre.pendencias.sem_valor.length > 0 || pre.pendencias.em_aberto > 0 || pre.pendencias.despesas_em_aberto > 0) && (
        <div className="space-y-2">
          {pre.pendencias.sem_valor.length > 0 && (
            <div className="flex items-start gap-2 rounded-2xl bg-red-50 border border-red-200 p-3 text-xs text-red-800">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>
                {pre.pendencias.sem_valor.length} lançamento(s) faturável(is) sem valor da hora: a fatura não sai assim. Defina a categoria da pessoa e a tabela
                (ou o valor no caso) e reabra/aprove de novo esses lançamentos.{' '}
                <button type="button" onClick={() => onAbrirCaso(pre.caso.id)} className="underline cursor-pointer">Abrir cobrança do caso</button>
              </span>
            </div>
          )}
          {pre.pendencias.em_aberto > 0 && (
            <div className="flex items-start gap-2 rounded-2xl bg-[#fef3d6] p-3 text-xs text-[#8a5a00]">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>
                {pre.pendencias.em_aberto} lançamento(s) do período ainda em aberto ficam fora desta fatura.{' '}
                <button type="button" onClick={() => onIrRevisao('horas')} className="underline cursor-pointer">Ir para a revisão</button>
              </span>
            </div>
          )}
          {pre.pendencias.despesas_em_aberto > 0 && (
            <div className="flex items-start gap-2 rounded-2xl bg-[#fef3d6] p-3 text-xs text-[#8a5a00]">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>
                {pre.pendencias.despesas_em_aberto} despesa(s) reembolsável(is) do período ainda em aberto ficam fora desta fatura.{' '}
                <button type="button" onClick={() => onIrRevisao('despesas')} className="underline cursor-pointer">Revisar despesas</button>
              </span>
            </div>
          )}
        </div>
      )}

      {pre && pre.pode_emitir && (
        <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end border-t border-black/[0.06] pt-4">
          <label className={`${ROTULO} md:col-span-3`}>
            <span>Vencimento</span>
            <input type="date" value={vencimento} min={hojeIso()} onChange={(e) => setVencimento(e.target.value)} className={INPUT} />
          </label>
          <label className={`${ROTULO} md:col-span-6`}>
            <span>Observações (opcional)</span>
            <input value={obs} onChange={(e) => setObs(e.target.value)} maxLength={2000} className={INPUT} />
          </label>
          <button type="button" onClick={() => void emitir()} disabled={emitindo} className="md:col-span-3 inline-flex items-center justify-center gap-1.5 rounded-full bg-[#e07a5f] hover:bg-[#c46247] text-white px-4 py-2.5 text-xs font-medium disabled:opacity-40 cursor-pointer">
            <FileText className="w-3.5 h-3.5" /> {emitindo ? 'Emitindo…' : `Emitir ${formatarReais(pre.valores.total_centavos)}`}
          </button>
        </div>
      )}
      {pre && !pre.pode_emitir && pre.pendencias.sem_valor.length === 0 && <p className="text-xs text-neutral-500">Nada a faturar neste período.</p>}
    </div>
  );
}

function Memoria({ pre }: { pre: PreFatura }) {
  const v = pre.valores;
  const horas = pre.itens.filter((i) => i.tipo === 'hora' || i.tipo === 'excedente');
  const outras = pre.itens.filter((i) => i.tipo !== 'hora' && i.tipo !== 'excedente');
  const linhas: Array<[string, number, boolean?]> = [
    ['Horas', v.horas_centavos + v.desconto_teto_centavos],
    ...(v.desconto_teto_centavos ? ([['Corte pelo teto', -v.desconto_teto_centavos, true]] as Array<[string, number, boolean]>) : []),
    ...(v.fixo_centavos ? ([['Valor fixo', v.fixo_centavos]] as Array<[string, number]>) : []),
    ...(v.excedente_centavos ? ([['Excedente da franquia', v.excedente_centavos]] as Array<[string, number]>) : []),
    ...(v.processos_centavos ? ([['Por processo', v.processos_centavos]] as Array<[string, number]>) : []),
    ...(v.despesas_centavos ? ([['Despesas reembolsáveis', v.despesas_centavos]] as Array<[string, number]>) : []),
  ];
  const [verItens, setVerItens] = useState(false);
  const minutos = useMemo(() => horas.reduce((s, i) => s + (i.minutos_excedentes ?? i.minutos_cobrados), 0), [horas]);

  return (
    <div className="rounded-2xl bg-[#faf9f7] p-4 space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="text-xs text-neutral-500">{pre.caso.cliente_nome} · {pre.caso.titulo} · {REGIME[pre.regime] || pre.regime}</div>
        <div className="text-xl font-semibold tabular-nums text-[#1c2026]">{formatarReais(v.total_centavos)}</div>
      </div>
      <div className="space-y-1 text-xs">
        {linhas.filter(([, valor]) => valor !== 0).map(([rotulo, valor, desconto]) => (
          <div key={rotulo} className="flex justify-between">
            <span className="text-neutral-600">{rotulo}</span>
            <span className={`tabular-nums ${desconto ? 'text-red-700' : ''}`}>{formatarReais(valor)}</span>
          </div>
        ))}
      </div>
      {pre.processos.length > 0 && (
        <div className="text-[11px] text-neutral-500">
          {pre.processos.length} cobrança(s) por processo: {pre.processos.slice(0, 6).map((p) => `${p.numero_cnj}${p.competencia ? ` (${p.competencia.slice(5, 7)}/${p.competencia.slice(0, 4)})` : ''}`).join(', ')}{pre.processos.length > 6 ? '…' : ''}
        </div>
      )}
      {pre.despesas.length > 0 && (
        <ul className="divide-y divide-black/[0.05] rounded-xl border border-black/[0.06] bg-white">
          {pre.despesas.map((d) => (
            <li key={d.despesa_id} className="flex items-center gap-3 px-3 py-2 text-[11px]">
              <span className="w-20 shrink-0 tabular-nums">{formatarDataCurta(d.data)}</span>
              <span className="w-28 shrink-0 truncate text-neutral-500">{d.tipo_despesa_nome || 'Despesa'}</span>
              <span className="flex-1 min-w-0 truncate">{d.descricao}</span>
              <span className="w-24 shrink-0 tabular-nums text-right">{formatarReais(n(d.valor_centavos))}</span>
            </li>
          ))}
        </ul>
      )}
      <button type="button" onClick={() => setVerItens(!verItens)} className="text-[11px] text-[#c46247] hover:underline cursor-pointer">
        {verItens ? 'Esconder' : 'Ver'} as {pre.itens.length} horas revisadas do período ({formatarDuracao(minutos)} cobradas por hora{outras.length ? `, ${outras.length} sem cobrança por hora` : ''})
      </button>
      {verItens && (
        <ul className="divide-y divide-black/[0.05] rounded-xl border border-black/[0.06] bg-white">
          {pre.itens.map((i) => (
            <li key={i.apontamento_id} className="flex items-center gap-3 px-3 py-2 text-[11px]">
              <span className="w-20 shrink-0 tabular-nums">{formatarDataCurta(i.data)}</span>
              <span className="flex-1 min-w-0 truncate">{i.usuario_nome}</span>
              <span className="w-24 shrink-0 tabular-nums text-right">{formatarDuracao(i.minutos_excedentes ?? i.minutos_cobrados)}{i.minutos_cobrados !== i.minutos ? ` de ${formatarDuracao(i.minutos)}` : ''}</span>
              <span className="w-24 shrink-0 text-neutral-500">{TIPO_ITEM[i.tipo]}</span>
              <span className="w-24 shrink-0 tabular-nums text-right">{i.valor_hora_centavos == null && (i.tipo === 'hora' || i.tipo === 'excedente') ? <span className="text-red-700">sem valor</span> : formatarReais(i.valor_centavos)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function FaturaAberta({ id, onFechar, onCancelada, onErro }: { id: number; onFechar: () => void; onCancelada: (f: Fatura) => void; onErro: (e: unknown) => void }) {
  const [dados, setDados] = useState<Awaited<ReturnType<typeof faturasApi.ver>> | null>(null);
  const [cancelando, setCancelando] = useState(false);
  const [motivo, setMotivo] = useState('');

  useEffect(() => {
    faturasApi.ver(id).then(setDados).catch((e) => { onErro(e); onFechar(); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  async function cancelar(e: FormEvent) {
    e.preventDefault();
    if (!motivo.trim()) return;
    try {
      const r = await faturasApi.cancelar(id, motivo.trim());
      onCancelada(r.fatura);
    } catch (err) {
      onErro(err);
    }
  }

  const f = dados?.fatura;
  return (
    <div className="fixed inset-0 z-40 bg-black/30 flex justify-end" onClick={onFechar}>
      <div onClick={(e) => e.stopPropagation()} className="w-full max-w-xl h-full overflow-y-auto bg-white p-6 space-y-4 shadow-xl">
        <div className="flex items-center justify-between">
          <div className="text-sm font-semibold">{f ? `Fatura nº ${f.numero}` : 'Carregando…'}</div>
          <button type="button" onClick={onFechar} className="cursor-pointer" aria-label="Fechar"><X className="w-4 h-4" /></button>
        </div>
        {f && dados && (
          <>
            <div className="text-xs text-neutral-500 space-y-0.5">
              <div>{f.cliente_nome} · {f.caso_titulo} · {REGIME[f.regime] || f.regime}</div>
              <div>Período {formatarDataCurta(f.periodo_de)} a {formatarDataCurta(f.periodo_ate)} · vencimento {formatarDataCurta(f.vencimento)}</div>
              {f.situacao === 'cancelada' && <div className="text-red-700">Cancelada em {formatarDataCurta(f.cancelada_em)}: {f.motivo_cancelamento}</div>}
            </div>
            <div className="rounded-2xl bg-[#faf9f7] p-4 space-y-1 text-xs">
              {([
                ['Horas', n(f.valor_horas_centavos) + n(f.desconto_teto_centavos)],
                ['Corte pelo teto', -n(f.desconto_teto_centavos)],
                ['Valor fixo', n(f.valor_fixo_centavos)],
                ['Excedente da franquia', n(f.valor_excedente_centavos)],
                ['Por processo', n(f.valor_processos_centavos)],
                ['Despesas reembolsáveis', n(f.valor_despesas_centavos)],
              ] as Array<[string, number]>)
                .filter(([, v]) => v !== 0)
                .map(([r, v]) => (
                  <div key={r} className="flex justify-between"><span className="text-neutral-600">{r}</span><span className={`tabular-nums ${v < 0 ? 'text-red-700' : ''}`}>{formatarReais(v)}</span></div>
                ))}
              <div className="flex justify-between border-t border-black/[0.06] pt-1.5 font-semibold"><span>Total</span><span className="tabular-nums">{formatarReais(n(f.valor_total_centavos))}</span></div>
            </div>
            {f.observacoes && <p className="text-xs text-neutral-600">{f.observacoes}</p>}
            {dados.apontamentos.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-xs font-semibold">Horas ({dados.apontamentos.length})</div>
                <ul className="divide-y divide-black/[0.05] rounded-xl border border-black/[0.06]">
                  {dados.apontamentos.map((a) => (
                    <li key={a.id} className="px-3 py-2 text-[11px]">
                      <div className="flex justify-between gap-2">
                        <span>{formatarDataCurta(a.data)} · {a.usuario_nome}</span>
                        <span className="tabular-nums">{a.situacao === 'glosado' ? 'glosado' : formatarDuracao(a.minutos_faturados ?? a.minutos)}{a.faturavel ? '' : ' · não faturável'}</span>
                      </div>
                      <div className="text-neutral-500 break-words">{a.descricao}</div>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {dados.processos.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-xs font-semibold">Processos cobrados ({dados.processos.length})</div>
                <ul className="text-[11px] space-y-1">
                  {dados.processos.map((p) => (
                    <li key={`${p.processo_id}-${p.competencia}`} className="flex justify-between"><span className="font-mono">{p.numero_cnj}{p.competencia ? ` · ${p.competencia.slice(5, 7)}/${p.competencia.slice(0, 4)}` : ''}</span><span className="tabular-nums">{formatarReais(n(p.valor_centavos))}</span></li>
                  ))}
                </ul>
              </div>
            )}
            {dados.despesas.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-xs font-semibold">Despesas ({dados.despesas.length})</div>
                <ul className="divide-y divide-black/[0.05] rounded-xl border border-black/[0.06]">
                  {dados.despesas.map((d) => (
                    <li key={d.id} className="px-3 py-2 text-[11px]">
                      <div className="flex justify-between gap-2">
                        <span>{formatarDataCurta(d.data)} · {d.usuario_nome}{d.tipo_despesa_nome ? ` · ${d.tipo_despesa_nome}` : ''}</span>
                        <span className="tabular-nums">{formatarReais(n(d.valor_centavos))}</span>
                      </div>
                      <div className="text-neutral-500 break-words">{d.descricao}</div>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {f.situacao === 'emitida' && (
              cancelando ? (
                <form onSubmit={cancelar} className="rounded-2xl border border-red-200 p-3 space-y-2">
                  <div className="text-xs text-red-800">Cancelar devolve as horas e despesas para “aprovado” e cancela a conta em Honorários. Se já houver pagamento, estorne antes em Honorários.</div>
                  <input value={motivo} onChange={(e) => setMotivo(e.target.value)} maxLength={500} placeholder="Motivo do cancelamento" className={INPUT} autoFocus />
                  <div className="flex justify-end gap-2">
                    <button type="button" onClick={() => setCancelando(false)} className="rounded-full px-4 py-2 text-xs text-neutral-600 hover:bg-[#f6f5f2] cursor-pointer">Voltar</button>
                    <button type="submit" disabled={!motivo.trim()} className="rounded-full bg-red-700 text-white px-4 py-2 text-xs font-medium disabled:opacity-40 cursor-pointer">Cancelar fatura</button>
                  </div>
                </form>
              ) : (
                <button type="button" onClick={() => setCancelando(true)} className="rounded-full border border-red-200 text-red-700 px-4 py-2 text-xs cursor-pointer">Cancelar fatura…</button>
              )
            )}
          </>
        )}
      </div>
    </div>
  );
}

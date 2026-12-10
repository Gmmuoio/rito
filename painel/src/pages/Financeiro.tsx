// Financeiro: UMA tela. Contratos, recebimentos, despesas, horas e faturas na mesma lista,
// e tudo se faz aqui (novo contrato, receber, lançar despesa ou horas, aprovar, glosar, emitir fatura).
import { VerContrato } from '../components/VerContrato';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle, ArrowDownLeft, ArrowUpRight, Check, ChevronDown, Clock, Download, Eye, FileText, Plus, Receipt, TrendingUp, Wallet, X,
} from 'lucide-react';
import { clientesApi, ErroApi, honorariosApi, type Cliente, type Honorario, type SessaoRito } from '../lib/api';
import {
  despesasApi, faturasApi, formatarDuracao, horasApi, lerDuracao, lerReais, podeFaturar, podeRevisar, tiposDespesaApi,
  type Apontamento, type CasoParaLancar, type Despesa, type Fatura, type PreFatura, type TipoDespesa,
} from '../lib/api-faturamento';
import { relatoriosApi, type ResumoFinanceiro } from '../lib/api-relatorios';
import { hojeIso } from '../lib/format';
import {
  Avatar, baixarCsv, Busca, Campo, Chips, dataBr, GraficoHastes, Grupo, horasMin, Kpi, Legenda, Modal, Pagina, Pilula, reais,
  Ranking, rotuloMes, Tabela, Topo, Vazio, type Coluna,
} from '../ui/kit';

export type FiltroFin = 'tudo' | 'pendente' | 'receber' | 'recebido' | 'contratos' | 'despesa' | 'horas' | 'fatura';

// submódulos: cada um é um recorte da mesma lista
const SUB: Partial<Record<FiltroFin, { titulo: string; sub: string }>> = {
  contratos: { titulo: 'Contratos e recebimentos', sub: 'Honorários combinados, parcelas a receber e o que já entrou.' },
  horas: { titulo: 'Horas', sub: 'Horas lançadas pela equipe, para aprovar e faturar.' },
  despesa: { titulo: 'Despesas', sub: 'Custas, deslocamentos e gastos lançados nos casos.' },
  fatura: { titulo: 'Faturas', sub: 'Faturas emitidas para os clientes.' },
};
export type AcaoFin = { acao: 'horas' | 'despesa' | 'contrato' | 'recebimento' | 'fatura'; caso?: number; processo?: number | null };

type Periodo = '1' | '3' | '6' | '12';
const inicio = (meses: number) => {
  const d = new Date(`${hojeIso().slice(0, 7)}-01T12:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - (meses - 1));
  return d.toISOString().slice(0, 10);
};
const erroMsg = (e: unknown, p: string) => (e instanceof ErroApi ? e.message : p);
const FORMA: Record<string, string> = { pix: 'Pix', boleto: 'Boleto', transferencia: 'Transferência', dinheiro: 'Dinheiro', cartao: 'Cartão', outro: 'Outro' };
const MODALIDADE: Record<string, string> = { fixo: 'Fixo', parcelado: 'Parcelado', exito: 'Êxito', fatura: 'Fatura' };

type Tipo = 'contrato' | 'recebimento' | 'despesa' | 'horas' | 'fatura';
interface Mov {
  chave: string;
  tipo: Tipo;
  id: number;
  data: string;
  titulo: string;
  sub: string;
  cliente_nome: string | null;
  cliente_id: number | null;
  valor: number | null;
  sinal: 1 | -1 | 0;
  situacao: { rotulo: string; tom?: 'ok' | 'urgente' | 'alerta' | 'suave' };
  pendente: boolean;
  bruto: Honorario | Despesa | Apontamento | Fatura | null;
}
const TIPO: Record<Tipo, { rotulo: string; icone: typeof Wallet }> = {
  contrato: { rotulo: 'Contrato', icone: Receipt },
  recebimento: { rotulo: 'Recebimento', icone: ArrowDownLeft },
  despesa: { rotulo: 'Despesa', icone: ArrowUpRight },
  horas: { rotulo: 'Horas', icone: Clock },
  fatura: { rotulo: 'Fatura', icone: FileText },
};
const situacaoRevisao = (s: string): Mov['situacao'] =>
  s === 'aberto' ? { rotulo: 'A aprovar', tom: 'alerta' } : s === 'aprovado' ? { rotulo: 'Aprovada', tom: 'ok' }
    : s === 'glosado' ? { rotulo: 'Glosada', tom: 'suave' } : { rotulo: 'Faturada' };

export function PaginaFinanceiro({ sessao, onAbrirCliente, filtroInicial = 'tudo', acaoInicial }: {
  sessao: SessaoRito; onAbrirCliente: (id: number) => void; filtroInicial?: FiltroFin; acaoInicial?: (AcaoFin & { n: number }) | null;
}) {
  const fatura = sessao.permissoes.admin || podeFaturar(sessao);
  const revisa = sessao.permissoes.admin || podeRevisar(sessao);
  const [periodo, setPeriodo] = useState<Periodo>('3');
  const [resumo, setResumo] = useState<ResumoFinanceiro | null>(null);
  const [contratos, setContratos] = useState<Honorario[]>([]);
  const [despesas, setDespesas] = useState<Despesa[]>([]);
  const [horas, setHoras] = useState<Apontamento[]>([]);
  const [faturas, setFaturas] = useState<Fatura[]>([]);
  const [carregado, setCarregado] = useState(false);
  const [filtro, setFiltro] = useState<FiltroFin>(filtroInicial);
  const sub = SUB[filtroInicial];
  const [busca, setBusca] = useState('');
  const [contratoAberto, setContratoAberto] = useState<Honorario | null>(null);
  const [modal, setModal] = useState<AcaoFin | { acao: 'glosar'; mov: Mov } | null>(acaoInicial ?? null);
  const [menuNovo, setMenuNovo] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => { setFiltro(filtroInicial); }, [filtroInicial]);
  useEffect(() => { if (acaoInicial) setModal(acaoInicial); }, [acaoInicial]);

  const carregar = useCallback(async () => {
    const de = inicio(Number(periodo));
    const [r, c, d, h, f] = await Promise.all([
      fatura ? relatoriosApi.financeiro(de).catch(() => null) : Promise.resolve(null),
      fatura ? honorariosApi.listar().then((x) => x.honorarios).catch(() => []) : Promise.resolve([]),
      despesasApi.listar({ de, situacao: 'todos' }).then((x) => x.despesas).catch(() => []),
      horasApi.listar({ de, situacao: 'todos' }).then((x) => x.apontamentos).catch(() => []),
      fatura ? faturasApi.listar({ situacao: 'todas' }).then((x) => x.faturas).catch(() => []) : Promise.resolve([]),
    ]);
    setResumo(r); setContratos(c); setDespesas(d); setHoras(h); setFaturas(f); setCarregado(true);
  }, [periodo, fatura]);
  useEffect(() => { void carregar(); }, [carregar]);

  const feito = async (msg: string) => { setModal(null); setErro(null); setAviso(msg); await carregar(); };
  const falhou = (e: unknown, p: string) => { setAviso(null); setErro(erroMsg(e, p)); };

  const movs = useMemo<Mov[]>(() => {
    const de = inicio(Number(periodo));
    const out: Mov[] = [];
    for (const h of contratos) {
      if (h.situacao === 'cancelado') continue;
      out.push({
        chave: `contrato-${h.id}`, tipo: 'contrato', id: h.id, data: (h.vencimento || h.criado_em || '').slice(0, 10),
        titulo: h.descricao, sub: `${MODALIDADE[h.modalidade] || h.modalidade}${h.parcelas > 1 ? ` em ${h.parcelas}x` : ''} · combinado ${reais(h.valor_total_centavos)}`,
        cliente_nome: h.cliente_nome, cliente_id: h.cliente_id, valor: h.situacao === 'quitado' ? h.valor_total_centavos : h.em_aberto_centavos, sinal: 0,
        situacao: h.situacao === 'quitado' ? { rotulo: 'Quitado', tom: 'ok' } : h.atrasado ? { rotulo: 'Atrasado', tom: 'urgente' } : { rotulo: 'A receber' },
        pendente: h.situacao === 'aberto' && h.atrasado, bruto: h,
      });
    }
    for (const l of resumo?.lancamentos || []) {
      if (l.tipo !== 'entrada') continue;
      out.push({
        chave: `rec-${l.id}`, tipo: 'recebimento', id: l.id, data: l.data, titulo: l.descricao, sub: l.detalhe ? FORMA[l.detalhe] || l.detalhe : 'Recebimento',
        cliente_nome: l.cliente_nome, cliente_id: l.cliente_id, valor: l.valor, sinal: 1, situacao: { rotulo: 'Recebido', tom: 'ok' }, pendente: false, bruto: null,
      });
    }
    for (const d of despesas) {
      out.push({
        chave: `desp-${d.id}`, tipo: 'despesa', id: d.id, data: d.data, titulo: d.descricao,
        sub: [d.tipo_despesa_nome, d.caso_titulo, d.usuario_nome, d.reembolsavel ? 'cobrar do cliente' : null].filter(Boolean).join(' · '),
        cliente_nome: d.cliente_nome, cliente_id: d.cliente_id, valor: d.valor_centavos, sinal: -1, situacao: situacaoRevisao(d.situacao),
        pendente: d.situacao === 'aberto', bruto: d,
      });
    }
    for (const a of horas) {
      out.push({
        chave: `horas-${a.id}`, tipo: 'horas', id: a.id, data: a.data, titulo: a.descricao,
        sub: [formatarDuracao(a.minutos), a.usuario_nome, a.caso_titulo, a.faturavel ? null : 'não faturável'].filter(Boolean).join(' · '),
        cliente_nome: a.cliente_nome, cliente_id: a.cliente_id, valor: a.valor_centavos ?? null, sinal: 0, situacao: situacaoRevisao(a.situacao),
        pendente: a.situacao === 'aberto', bruto: a,
      });
    }
    for (const f of faturas) {
      const dt = (f.criado_em || f.periodo_ate || '').slice(0, 10);
      if (dt && dt < de) continue;
      out.push({
        chave: `fat-${f.id}`, tipo: 'fatura', id: f.id, data: dt, titulo: `Fatura nº ${f.numero}`,
        sub: `${f.caso_titulo} · ${dataBr(f.periodo_de)} a ${dataBr(f.periodo_ate)}${f.vencimento ? ` · vence ${dataBr(f.vencimento)}` : ''}`,
        cliente_nome: f.cliente_nome, cliente_id: f.cliente_id, valor: Number(f.valor_total_centavos), sinal: 0,
        situacao: f.situacao === 'cancelada' ? { rotulo: 'Cancelada', tom: 'suave' } : { rotulo: 'Emitida' }, pendente: false, bruto: f,
      });
    }
    return out.sort((a, b) => (b.data || '').localeCompare(a.data || '') || a.chave.localeCompare(b.chave));
  }, [contratos, resumo, despesas, horas, faturas, periodo]);

  const conta = (f: FiltroFin) => movs.filter((m) => passa(m, f)).length;
  const visiveis = useMemo(() => {
    const t = busca.trim().toLowerCase();
    return movs.filter((m) => passa(m, filtro) && (!t || `${m.titulo} ${m.sub} ${m.cliente_nome || ''}`.toLowerCase().includes(t)));
  }, [movs, filtro, busca]);

  async function aprovar(m: Mov) {
    try {
      if (m.tipo === 'despesa') await despesasApi.aprovar(m.id); else await horasApi.aprovar(m.id);
      await feito(m.tipo === 'despesa' ? 'Despesa aprovada.' : 'Horas aprovadas.');
    } catch (e) { falhou(e, 'Não foi possível aprovar.'); }
  }
  async function aprovarTudo() {
    const hs = visiveis.filter((m) => m.tipo === 'horas' && m.pendente).map((m) => m.id);
    const ds = visiveis.filter((m) => m.tipo === 'despesa' && m.pendente).map((m) => m.id);
    try {
      if (hs.length) await horasApi.aprovarLote(hs);
      if (ds.length) await despesasApi.aprovarLote(ds);
      await feito(`${hs.length + ds.length} lançamento(s) aprovado(s).`);
    } catch (e) { falhou(e, 'Não foi possível aprovar em lote.'); }
  }

  const graf = useMemo(() => {
    const soma = <T,>(lista: T[], chave: (x: T) => string, valor: (x: T) => number, nota?: (k: string, n: number) => string) => {
      const m = new Map<string, { v: number; n: number }>();
      for (const x of lista) { const k = chave(x); const a = m.get(k) || { v: 0, n: 0 }; a.v += valor(x); a.n += 1; m.set(k, a); }
      return [...m.entries()].filter(([, a]) => a.v > 0).sort((x, y) => y[1].v - x[1].v).slice(0, 6)
        .map(([nome, a]) => ({ nome, valor: a.v, nota: nota?.(nome, a.n) }));
    };
    const meses = new Map<string, number>();
    for (const a of horas) meses.set(a.data.slice(0, 7), (meses.get(a.data.slice(0, 7)) || 0) + a.minutos);
    const listaMeses: Array<{ mes: string; valor: number }> = [];
    const d = new Date(`${inicio(Number(periodo)).slice(0, 7)}-01T12:00:00Z`);
    while (d.toISOString().slice(0, 7) <= hojeIso().slice(0, 7)) { const k = d.toISOString().slice(0, 7); listaMeses.push({ mes: k, valor: meses.get(k) || 0 }); d.setUTCMonth(d.getUTCMonth() + 1); }
    return {
      recebidoCliente: soma((resumo?.lancamentos || []).filter((l) => l.tipo === 'entrada'), (l) => l.cliente_nome || 'Sem cliente', (l) => l.valor),
      receberCliente: soma(contratos.filter((c) => c.situacao === 'aberto'), (c) => c.cliente_nome || 'Sem cliente', (c) => c.em_aberto_centavos,
        (_, n) => `${n} contrato${n > 1 ? 's' : ''}`),
      despesaTipo: soma(despesas.filter((x) => x.situacao !== 'glosado'), (x) => x.tipo_despesa_nome || 'Sem tipo', (x) => x.valor_centavos,
        (_, n) => `${n} lançamento${n > 1 ? 's' : ''}`),
      horasPessoa: soma(horas.filter((a) => a.situacao !== 'glosado'), (a) => a.usuario_nome, (a) => a.minutos),
      horasMes: listaMeses,
    };
  }, [resumo, contratos, despesas, horas, periodo]);

  const t = resumo?.totais;
  const pendentes = movs.filter((m) => m.pendente);
  const aprovaveis = visiveis.filter((m) => m.pendente && (m.tipo === 'horas' || m.tipo === 'despesa')).length;
  const minutosPeriodo = horas.reduce((s, a) => s + a.minutos, 0);
  const despesasPeriodo = despesas.filter((d) => d.situacao !== 'glosado').reduce((s, d) => s + d.valor_centavos, 0);

  const colunas: Coluna<Mov>[] = [
    { id: 'data', titulo: 'Data', largura: 84, celula: (m) => <span className="tabular-nums k-suave">{dataBr(m.data)}</span> },
    { id: 'mov', titulo: 'Lançamento', celula: (m) => {
      const I = TIPO[m.tipo].icone;
      return (
        <div className="k-celula-nome">
          <span className="sl-mini-icone"><I className={`w-[15px] h-[15px] ${m.sinal === 1 ? 'k-texto-ok' : ''}`} strokeWidth={1.7} /></span>
          <div className="min-w-0 max-w-[220px]"><b>{m.titulo}</b><small title={m.sub}>{TIPO[m.tipo].rotulo} · {m.sub}</small></div>
        </div>
      );
    } },
    { id: 'cli', titulo: 'Cliente', celula: (m) => (m.cliente_nome
      ? <button type="button" className="k-celula-nome text-left" onClick={() => m.cliente_id && onAbrirCliente(m.cliente_id)}><Avatar nome={m.cliente_nome} tamanho={28} /><span className="truncate max-w-[140px]">{m.cliente_nome}</span></button>
      : <span className="k-suave">—</span>) },
    { id: 'sit', titulo: 'Situação', celula: (m) => <Pilula tom={m.situacao.tom}>{m.situacao.rotulo}</Pilula> },
    { id: 'valor', titulo: 'Valor', classe: 'k-num', celula: (m) => (m.valor == null ? <span className="k-suave">—</span>
      : <span className={m.sinal === 1 ? 'k-texto-ok' : ''}>{m.sinal === 1 ? '+ ' : m.sinal === -1 ? '− ' : ''}{reais(m.valor)}</span>) },
    { id: 'acao', titulo: '', classe: 'k-acao', celula: (m) => {
      if (m.tipo === 'contrato') {
        const h = m.bruto as Honorario;
        return (
          <div className="flex gap-1.5 justify-end">
            <button type="button" className="sl-icone-btn k-icone-borda" title="Ver contrato" aria-label="Ver contrato" onClick={() => setContratoAberto(h)}><Eye className="w-3.5 h-3.5" /></button>
            {h.situacao === 'aberto' && fatura && <button type="button" className="sl-btn-escuro sl-btn-mini" onClick={() => setModal({ acao: 'recebimento', caso: m.id })}><Plus className="w-3.5 h-3.5" /> Receber</button>}
          </div>
        );
      }
      if ((m.tipo === 'despesa' || m.tipo === 'horas') && m.pendente && revisa) {
        return (
          <div className="flex gap-1.5 justify-end">
            <button type="button" className="sl-btn-escuro sl-btn-mini" onClick={() => void aprovar(m)}><Check className="w-3.5 h-3.5" /> Aprovar</button>
            <button type="button" className="sl-icone-btn border border-[var(--sl-linha)]" title="Glosar (não cobrar)" aria-label="Glosar" onClick={() => setModal({ acao: 'glosar', mov: m })}><X className="w-3.5 h-3.5" /></button>
          </div>
        );
      }
      return null;
    } },
  ];

  const opcoesNovo: Array<{ acao: AcaoFin['acao']; rotulo: string; sub: string; so?: boolean }> = [
    { acao: 'recebimento', rotulo: 'Recebimento', sub: 'o cliente pagou', so: true },
    { acao: 'contrato', rotulo: 'Contrato de honorários', sub: 'fixo, parcelado ou êxito', so: true },
    { acao: 'despesa', rotulo: 'Despesa', sub: 'custas, cartório, deslocamento' },
    { acao: 'horas', rotulo: 'Horas trabalhadas', sub: 'tempo num caso' },
    { acao: 'fatura', rotulo: 'Fatura de um caso', sub: 'horas + despesas do período', so: true },
  ];

  return (
    <Pagina>
      <Topo
        lado={<span className="k-suave text-[14px]">{dataBr(inicio(Number(periodo)))} a {dataBr(hojeIso())}</span>}
        titulo={sub ? sub.titulo : 'Financeiro'}
        sub={sub ? sub.sub : 'Contratos, recebimentos, despesas, horas e faturas: tudo aqui, numa lista só.'}
        acoes={<>
          <div className="sl-segmento">
            {(['1', '3', '6', '12'] as Periodo[]).map((p) => (
              <button key={p} type="button" data-ativo={periodo === p} onClick={() => setPeriodo(p)}>{p === '1' ? 'Este mês' : `${p} meses`}</button>
            ))}
          </div>
          <MenuNovo aberto={menuNovo} setAberto={setMenuNovo} opcoes={opcoesNovo.filter((o) => !o.so || fatura)} onEscolher={(a) => setModal({ acao: a })} />
        </>}
      />

      {aviso && <div className="k-aviso" data-tom="ok"><Check className="w-4 h-4 mt-0.5" />{aviso}</div>}
      {erro && <div className="k-aviso" data-tom="urgente"><AlertTriangle className="w-4 h-4 mt-0.5" />{erro}</div>}

      {!sub && (<>
      {fatura ? (
        <div className="k-grade k-g4">
          <Kpi escuro icone={TrendingUp} rotulo="Recebido no mês" valor={t ? reais(t.recebido_mes_centavos, true) : '—'}
            nota={t ? `despesas do mês ${reais(t.despesas_mes_centavos, true)}` : ' '} onClick={() => setFiltro('recebido')} />
          <Kpi icone={Receipt} rotulo="A receber" valor={t ? reais(t.a_receber_centavos, true) : '—'}
            nota={t ? `${contratos.filter((c) => c.situacao === 'aberto').length} contratos em aberto` : ' '} onClick={() => setFiltro('receber')} />
          <Kpi icone={AlertTriangle} rotulo="Em atraso" valor={t ? reais(t.atrasado_centavos, true) : '—'} tom={t?.atrasado_centavos ? 'urgente' : 'ok'}
            nota={t?.contratos_atrasados ? `${t.contratos_atrasados} contrato(s) vencido(s)` : 'nada vencido'} onClick={() => setFiltro('pendente')} />
          <Kpi icone={Clock} rotulo="Esperando aprovação" valor={pendentes.filter((m) => m.tipo !== 'contrato').length}
            nota={`${horasMin(horas.filter((a) => a.situacao === 'aberto').reduce((s, a) => s + a.minutos, 0))} em horas · ${despesas.filter((d) => d.situacao === 'aberto').length} despesas`}
            tom={pendentes.some((m) => m.tipo !== 'contrato') ? 'alerta' : 'ok'} onClick={() => setFiltro('pendente')} />
        </div>
      ) : (
        <div className="k-grade k-g3">
          <Kpi escuro icone={Clock} rotulo="Suas horas no período" valor={horasMin(minutosPeriodo)} nota={`${horas.length} lançamentos`} onClick={() => setFiltro('horas')} />
          <Kpi icone={ArrowUpRight} rotulo="Suas despesas no período" valor={reais(despesasPeriodo, true)} nota={`${despesas.length} lançamentos`} onClick={() => setFiltro('despesa')} />
          <Kpi icone={AlertTriangle} rotulo="Esperando aprovação" valor={pendentes.length} tom={pendentes.length ? 'alerta' : 'ok'} nota="horas e despesas suas em revisão" onClick={() => setFiltro('pendente')} />
        </div>
      )}


      <div className="k-grade k-g-2-1">
        {fatura && resumo ? (
          <Grupo cartao icone={TrendingUp} titulo="Entradas e saídas por mês" extra={<Legenda series={[{ nome: 'Recebido' }, { nome: 'Despesas', tom: '2' }]} />}>
            <GraficoHastes series={[{ nome: 'Recebido' }, { nome: 'Despesas', tom: '2' }]} atual={rotuloMes(hojeIso().slice(0, 7))} formatar={(n) => reais(n)}
              dados={resumo.serie.map((m) => ({ rotulo: rotuloMes(m.mes), valores: [m.entradas_centavos, m.saidas_centavos] }))} />
          </Grupo>
        ) : (
          <Grupo cartao icone={Clock} titulo="Suas horas por mês">
            <GraficoHastes series={[{ nome: 'Horas' }]} atual={rotuloMes(hojeIso().slice(0, 7))} formatar={horasMin}
              dados={graf.horasMes.map((m) => ({ rotulo: rotuloMes(m.mes), valores: [m.valor] }))} />
          </Grupo>
        )}
        {fatura ? (
          <Grupo cartao icone={Receipt} titulo="Recebido por cliente" extra={<span className="k-suave text-[13px]">no período</span>} destaque={((n) => reais(n, true))(graf.recebidoCliente.reduce((s, i) => s + i.valor, 0))}>
            <Ranking itens={graf.recebidoCliente} formatar={(n) => reais(n, true)} />
          </Grupo>
        ) : (
          <Grupo cartao icone={ArrowUpRight} titulo="Despesas por tipo" destaque={((n) => reais(n, true))(graf.despesaTipo.reduce((s, i) => s + i.valor, 0))}>
            <Ranking itens={graf.despesaTipo} formatar={(n) => reais(n, true)} />
          </Grupo>
        )}
      </div>

      {fatura && (
        <div className="k-grade k-g3">
          <Grupo cartao icone={AlertTriangle} titulo="A receber por cliente" destaque={((n) => reais(n, true))(graf.receberCliente.reduce((s, i) => s + i.valor, 0))}>
            <Ranking itens={graf.receberCliente} formatar={(n) => reais(n, true)} tom="urgente" />
          </Grupo>
          <Grupo cartao icone={ArrowUpRight} titulo="Despesas por tipo" destaque={((n) => reais(n, true))(graf.despesaTipo.reduce((s, i) => s + i.valor, 0))}>
            <Ranking itens={graf.despesaTipo} formatar={(n) => reais(n, true)} />
          </Grupo>
          <Grupo cartao icone={Clock} titulo="Horas por pessoa" destaque={(horasMin)(graf.horasPessoa.reduce((s, i) => s + i.valor, 0))}>
            <Ranking itens={graf.horasPessoa} formatar={horasMin} />
          </Grupo>
        </div>
      )}

      </>)}
      {filtroInicial === 'contratos' && fatura && (
        <div className="k-grade k-g2">
          <Grupo cartao icone={AlertTriangle} titulo="A receber por cliente" destaque={((n) => reais(n, true))(graf.receberCliente.reduce((s, i) => s + i.valor, 0))}>
            <Ranking itens={graf.receberCliente} formatar={(n) => reais(n, true)} tom="urgente" />
          </Grupo>
          <Grupo cartao icone={Receipt} titulo="Recebido por cliente" extra={<span className="k-suave text-[13px]">no período</span>} destaque={((n) => reais(n, true))(graf.recebidoCliente.reduce((s, i) => s + i.valor, 0))}>
            <Ranking itens={graf.recebidoCliente} formatar={(n) => reais(n, true)} />
          </Grupo>
        </div>
      )}
      {filtroInicial === 'horas' && (
        <div className="k-grade k-g-2-1">
          <Grupo cartao icone={Clock} titulo="Horas por mês">
            <GraficoHastes series={[{ nome: 'Horas' }]} atual={rotuloMes(hojeIso().slice(0, 7))} formatar={horasMin}
              dados={graf.horasMes.map((m) => ({ rotulo: rotuloMes(m.mes), valores: [m.valor] }))} />
          </Grupo>
          <Grupo cartao icone={Clock} titulo="Horas por pessoa" destaque={(horasMin)(graf.horasPessoa.reduce((s, i) => s + i.valor, 0))}>
            <Ranking itens={graf.horasPessoa} formatar={horasMin} />
          </Grupo>
        </div>
      )}
      {filtroInicial === 'despesa' && (
        <Grupo cartao icone={ArrowUpRight} titulo="Despesas por tipo" destaque={((n) => reais(n, true))(graf.despesaTipo.reduce((s, i) => s + i.valor, 0))}>
          <Ranking itens={graf.despesaTipo} formatar={(n) => reais(n, true)} />
        </Grupo>
      )}

      <Grupo pasta icone={Wallet} titulo={sub ? sub.titulo : 'Lançamentos'} extra={
        <button type="button" className="sl-btn-claro sl-btn-mini" onClick={() => baixarCsv(`financeiro-${hojeIso()}.csv`,
          ['Data', 'Tipo', 'Lançamento', 'Detalhe', 'Cliente', 'Situação', 'Valor (R$)'],
          visiveis.map((m) => [dataBr(m.data), TIPO[m.tipo].rotulo, m.titulo, m.sub, m.cliente_nome, m.situacao.rotulo, m.valor == null ? '' : ((m.sinal || 1) * m.valor / 100).toFixed(2).replace('.', ',')]))}>
          <Download className="w-3.5 h-3.5" /> Exportar
        </button>
      } meio={<Busca valor={busca} onChange={setBusca} placeholder="Descrição, caso ou cliente" />}>
        <div className="k-barra mb-2">
          {!sub && <Chips valor={filtro} onChange={setFiltro} opcoes={[
            { id: 'tudo', rotulo: 'Tudo', qtd: movs.length },
            { id: 'pendente', rotulo: 'Pendentes', qtd: conta('pendente') },
            ...(fatura ? [
              { id: 'receber' as FiltroFin, rotulo: 'A receber', qtd: conta('receber') },
              { id: 'recebido' as FiltroFin, rotulo: 'Recebido', qtd: conta('recebido') },
            ] : []),
            { id: 'despesa', rotulo: 'Despesas', qtd: conta('despesa') },
            { id: 'horas', rotulo: 'Horas', qtd: conta('horas') },
            ...(fatura ? [{ id: 'fatura' as FiltroFin, rotulo: 'Faturas', qtd: conta('fatura') }] : []),
          ]} />}
          {revisa && aprovaveis > 0 && (
            <div className="k-barra-fim">
              <button type="button" className="sl-btn-escuro sl-btn-mini" onClick={() => void aprovarTudo()}><Check className="w-3.5 h-3.5" /> Aprovar os {aprovaveis} da lista</button>
            </div>
          )}
        </div>
        {!carregado ? <div className="k-tabela-caixa"><div className="k-vazio">Carregando…</div></div> : (
          <Tabela colunas={colunas} linhas={visiveis} chave={(m) => m.chave} porPagina={20} reiniciarCom={`${filtro}|${busca}|${periodo}`} rotulo="lançamentos"
            vazio={<Vazio icone={Wallet} titulo="Nada aqui">Use “Novo” para lançar um recebimento, uma despesa ou horas.</Vazio>} />
        )}
      </Grupo>


      {modal?.acao === 'contrato' && <FormContrato onFechar={() => setModal(null)} onFeito={feito} />}
      {modal?.acao === 'recebimento' && (
        <FormRecebimento contratos={contratos.filter((c) => c.situacao === 'aberto')} contratoId={modal.caso} onFechar={() => setModal(null)} onFeito={feito} />
      )}
      {modal?.acao === 'despesa' && <FormDespesa casoId={modal.caso} processoId={modal.processo} onFechar={() => setModal(null)} onFeito={feito} />}
      {modal?.acao === 'horas' && <FormHoras casoId={modal.caso} processoId={modal.processo} onFechar={() => setModal(null)} onFeito={feito} />}
      {modal?.acao === 'fatura' && <FormFatura casoId={modal.caso} onFechar={() => setModal(null)} onFeito={feito} />}
      {modal?.acao === 'glosar' && <FormGlosa mov={modal.mov} onFechar={() => setModal(null)} onFeito={feito} />}
      {contratoAberto && <VerContrato contrato={contratoAberto} onFechar={() => setContratoAberto(null)} />}
    </Pagina>
  );
}

function passa(m: Mov, f: FiltroFin) {
  if (f === 'tudo') return true;
  if (f === 'pendente') return m.pendente;
  if (f === 'receber') return m.tipo === 'contrato' && (m.bruto as Honorario).situacao === 'aberto';
  if (f === 'recebido') return m.tipo === 'recebimento';
  if (f === 'contratos') return m.tipo === 'contrato' || m.tipo === 'recebimento';
  return m.tipo === f;
}

function MenuNovo({ aberto, setAberto, opcoes, onEscolher }: {
  aberto: boolean; setAberto: (v: boolean) => void; opcoes: Array<{ acao: AcaoFin['acao']; rotulo: string; sub: string }>; onEscolher: (a: AcaoFin['acao']) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!aberto) return;
    const fora = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setAberto(false); };
    window.addEventListener('mousedown', fora);
    return () => window.removeEventListener('mousedown', fora);
  }, [aberto, setAberto]);
  return (
    <div className="relative" ref={ref}>
      <button type="button" className="sl-btn-escuro" onClick={() => setAberto(!aberto)}><Plus className="w-4 h-4" /> Novo <ChevronDown className="w-3.5 h-3.5" /></button>
      {aberto && (
        <div className="k-menu" role="menu">
          {opcoes.map((o) => {
            const I = o.acao === 'recebimento' ? ArrowDownLeft : o.acao === 'contrato' ? Receipt : o.acao === 'despesa' ? ArrowUpRight : o.acao === 'horas' ? Clock : FileText;
            return (
              <button key={o.acao} type="button" role="menuitem" onClick={() => { setAberto(false); onEscolher(o.acao); }}>
                <span className="sl-mini-icone"><I className="w-[15px] h-[15px]" strokeWidth={1.7} /></span>
                <span className="k-linha-corpo"><b>{o.rotulo}</b><small>{o.sub}</small></span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ---------------- formulários (modais) ----------------
type Feito = (msg: string) => Promise<void>;

function Rodape({ salvando, rotulo, onFechar, desabilitado }: { salvando: boolean; rotulo: string; onFechar: () => void; desabilitado?: boolean }) {
  return (
    <div className="k-modal-rodape">
      <button type="button" className="sl-btn-claro border border-[var(--sl-linha)]" onClick={onFechar}>Cancelar</button>
      <button type="submit" className="sl-btn-escuro" disabled={salvando || desabilitado}>{salvando ? 'Salvando…' : rotulo}</button>
    </div>
  );
}
function useForm(onFeito: Feito) {
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const enviar = (fn: () => Promise<string>) => async (e: FormEvent) => {
    e.preventDefault();
    setErro(null); setSalvando(true);
    try { await onFeito(await fn()); } catch (err) { setErro(err instanceof Error ? err.message : 'Não foi possível salvar.'); } finally { setSalvando(false); }
  };
  return { salvando, erro, enviar, setErro };
}
const exigir = (cond: unknown, msg: string) => { if (!cond) throw new Error(msg); };
const ErroForm = ({ erro }: { erro: string | null }) => (erro ? <div className="k-modal-erro">{erro}</div> : null);

function useCasos() {
  const [casos, setCasos] = useState<CasoParaLancar[]>([]);
  useEffect(() => { horasApi.casos().then((r) => setCasos(r.casos)).catch(() => {}); }, []);
  return casos;
}
function SeletorCaso({ casos, valor, onChange }: { casos: CasoParaLancar[]; valor: string; onChange: (v: string) => void }) {
  return (
    <Campo rotulo="Caso">
      <select className="k-input" value={valor} onChange={(e) => onChange(e.target.value)}>
        <option value="">Escolha o caso…</option>
        {casos.map((c) => <option key={c.id} value={c.id}>{c.cliente_nome} — {c.titulo}{c.codigo ? ` (${c.codigo})` : ''}</option>)}
      </select>
    </Campo>
  );
}

function FormContrato({ onFechar, onFeito }: { onFechar: () => void; onFeito: Feito }) {
  const [clientes, setClientes] = useState<Cliente[]>([]);
  const [cliente, setCliente] = useState('');
  const [descricao, setDescricao] = useState('');
  const [modalidade, setModalidade] = useState<'fixo' | 'parcelado' | 'exito'>('fixo');
  const [valor, setValor] = useState('');
  const [parcelas, setParcelas] = useState('2');
  const [percentual, setPercentual] = useState('');
  const [vencimento, setVencimento] = useState('');
  const f = useForm(onFeito);
  useEffect(() => { clientesApi.listar('', 'ativos', 500).then((r) => setClientes(r.clientes)).catch(() => {}); }, []);
  return (
    <Modal titulo="Novo contrato de honorários" sub="O que foi combinado com o cliente." onFechar={onFechar} largura={600}>
      <form className="k-form" onSubmit={f.enviar(async () => {
        exigir(cliente, 'Escolha o cliente.');
        exigir(descricao.trim(), 'Descreva o contrato.');
        const v = lerReais(valor); exigir(v != null && v > 0, 'Informe o valor combinado.');
        await honorariosApi.criar({
          cliente_id: Number(cliente), descricao: descricao.trim(), modalidade, valor_total_centavos: v!,
          parcelas: modalidade === 'parcelado' ? Number(parcelas) || 2 : undefined,
          percentual_exito: modalidade === 'exito' && percentual ? Number(percentual.replace(',', '.')) : undefined,
          vencimento: vencimento || undefined,
        });
        return 'Contrato cadastrado.';
      })}>
        <Campo rotulo="Cliente">
          <select className="k-input" value={cliente} onChange={(e) => setCliente(e.target.value)}>
            <option value="">Escolha o cliente…</option>
            {clientes.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
          </select>
        </Campo>
        <Campo rotulo="Descrição"><input className="k-input" value={descricao} onChange={(e) => setDescricao(e.target.value)} placeholder="Ex.: Ação revisional — honorários iniciais" /></Campo>
        <Chips valor={modalidade} onChange={setModalidade} opcoes={[{ id: 'fixo', rotulo: 'Fixo' }, { id: 'parcelado', rotulo: 'Parcelado' }, { id: 'exito', rotulo: 'Êxito' }]} />
        <div className="k-form k-form-2">
          <Campo rotulo="Valor combinado (R$)"><input className="k-input" inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} placeholder="0,00" /></Campo>
          {modalidade === 'parcelado' && <Campo rotulo="Parcelas"><input className="k-input" inputMode="numeric" value={parcelas} onChange={(e) => setParcelas(e.target.value)} /></Campo>}
          {modalidade === 'exito' && <Campo rotulo="Percentual de êxito (%)"><input className="k-input" inputMode="decimal" value={percentual} onChange={(e) => setPercentual(e.target.value)} /></Campo>}
          <Campo rotulo={modalidade === 'parcelado' ? '1º vencimento' : 'Vencimento'}><input className="k-input" type="date" value={vencimento} onChange={(e) => setVencimento(e.target.value)} /></Campo>
        </div>
        <ErroForm erro={f.erro} />
        <Rodape salvando={f.salvando} rotulo="Cadastrar contrato" onFechar={onFechar} />
      </form>
    </Modal>
  );
}

function FormRecebimento({ contratos, contratoId, onFechar, onFeito }: { contratos: Honorario[]; contratoId?: number; onFechar: () => void; onFeito: Feito }) {
  const [id, setId] = useState(contratoId ? String(contratoId) : '');
  const sel = contratos.find((c) => String(c.id) === id);
  const [valor, setValor] = useState('');
  const [data, setData] = useState(hojeIso());
  const [forma, setForma] = useState<'pix' | 'transferencia' | 'boleto' | 'cartao' | 'dinheiro' | 'outro'>('pix');
  const f = useForm(onFeito);
  useEffect(() => {
    if (!sel) return;
    const sugestao = sel.parcelas > 1 ? Math.min(sel.em_aberto_centavos, Math.ceil(sel.valor_total_centavos / sel.parcelas)) : sel.em_aberto_centavos;
    setValor((sugestao / 100).toFixed(2).replace('.', ','));
  }, [sel]);
  return (
    <Modal titulo="Registrar recebimento" sub="Dinheiro que o cliente pagou." onFechar={onFechar}>
      {contratos.length === 0 ? <div className="k-vazio">Nenhum contrato em aberto. Cadastre um contrato primeiro.</div> : (
        <form className="k-form" onSubmit={f.enviar(async () => {
          exigir(sel, 'Escolha o contrato.');
          const v = lerReais(valor); exigir(v != null && v > 0, 'Informe o valor recebido.');
          await honorariosApi.registrarPagamento(sel!.id, { valor_centavos: v!, data_pagamento: data, forma });
          return `Recebimento de ${reais(v!)} registrado.`;
        })}>
          <Campo rotulo="Contrato">
            <select className="k-input" value={id} onChange={(e) => setId(e.target.value)}>
              <option value="">Escolha o contrato…</option>
              {contratos.map((c) => <option key={c.id} value={c.id}>{c.cliente_nome} — {c.descricao} (falta {reais(c.em_aberto_centavos)})</option>)}
            </select>
          </Campo>
          <div className="k-form k-form-2">
            <Campo rotulo="Valor (R$)"><input className="k-input" inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} /></Campo>
            <Campo rotulo="Data"><input className="k-input" type="date" value={data} onChange={(e) => setData(e.target.value)} /></Campo>
          </div>
          <Chips valor={forma} onChange={setForma} opcoes={(['pix', 'transferencia', 'boleto', 'cartao', 'dinheiro', 'outro'] as const).map((x) => ({ id: x, rotulo: FORMA[x] }))} />
          <ErroForm erro={f.erro} />
          <Rodape salvando={f.salvando} rotulo="Registrar" onFechar={onFechar} />
        </form>
      )}
    </Modal>
  );
}

function FormDespesa({ casoId, processoId, onFechar, onFeito }: { casoId?: number; processoId?: number | null; onFechar: () => void; onFeito: Feito }) {
  const casos = useCasos();
  const [tipos, setTipos] = useState<TipoDespesa[]>([]);
  const [caso, setCaso] = useState(casoId ? String(casoId) : '');
  const [tipo, setTipo] = useState('');
  const [descricao, setDescricao] = useState('');
  const [valor, setValor] = useState('');
  const [data, setData] = useState(hojeIso());
  const [reembolsavel, setReembolsavel] = useState(true);
  const [pagoPor, setPagoPor] = useState<'escritorio' | 'profissional'>('escritorio');
  const f = useForm(onFeito);
  useEffect(() => { tiposDespesaApi.listar().then((r) => setTipos(r.tipos.filter((x) => x.ativo))).catch(() => {}); }, []);
  return (
    <Modal titulo="Lançar despesa" sub="Custas, cartório, deslocamento… Vai para aprovação." onFechar={onFechar} largura={600}>
      <form className="k-form" onSubmit={f.enviar(async () => {
        exigir(caso, 'Escolha o caso.');
        exigir(descricao.trim(), 'Descreva a despesa.');
        const v = lerReais(valor); exigir(v != null && v > 0, 'Informe o valor.');
        await despesasApi.criar({ caso_id: Number(caso), processo_id: processoId ?? null, tipo_despesa_id: tipo ? Number(tipo) : null, descricao: descricao.trim(), valor_centavos: v!, data, reembolsavel, pago_por: pagoPor });
        return 'Despesa lançada.';
      })}>
        <SeletorCaso casos={casos} valor={caso} onChange={setCaso} />
        <div className="k-form k-form-2">
          <Campo rotulo="Tipo">
            <select className="k-input" value={tipo} onChange={(e) => setTipo(e.target.value)}>
              <option value="">Sem tipo</option>
              {tipos.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}
            </select>
          </Campo>
          <Campo rotulo="Data"><input className="k-input" type="date" value={data} onChange={(e) => setData(e.target.value)} /></Campo>
          <Campo rotulo="Descrição"><input className="k-input" value={descricao} onChange={(e) => setDescricao(e.target.value)} placeholder="Ex.: Guia de custas iniciais" /></Campo>
          <Campo rotulo="Valor (R$)"><input className="k-input" inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} placeholder="0,00" /></Campo>
        </div>
        <Chips valor={pagoPor} onChange={setPagoPor} opcoes={[{ id: 'escritorio', rotulo: 'Pago pelo escritório' }, { id: 'profissional', rotulo: 'Paguei do meu bolso' }]} />
        <label className="flex items-center gap-2 text-[13.5px]"><input type="checkbox" checked={reembolsavel} onChange={(e) => setReembolsavel(e.target.checked)} /> Cobrar do cliente na fatura</label>
        <ErroForm erro={f.erro} />
        <Rodape salvando={f.salvando} rotulo="Lançar despesa" onFechar={onFechar} />
      </form>
    </Modal>
  );
}

function FormHoras({ casoId, processoId, onFechar, onFeito }: { casoId?: number; processoId?: number | null; onFechar: () => void; onFeito: Feito }) {
  const casos = useCasos();
  const [caso, setCaso] = useState(casoId ? String(casoId) : '');
  const [data, setData] = useState(hojeIso());
  const [duracao, setDuracao] = useState('');
  const [descricao, setDescricao] = useState('');
  const [faturavel, setFaturavel] = useState(true);
  const f = useForm(onFeito);
  const min = lerDuracao(duracao);
  return (
    <Modal titulo="Lançar horas" sub="Tempo trabalhado num caso. Vai para aprovação." onFechar={onFechar} largura={600}>
      <form className="k-form" onSubmit={f.enviar(async () => {
        exigir(caso, 'Escolha o caso.');
        exigir(min && min > 0, 'Informe a duração (ex.: 1h30, 45min, 1,5).');
        exigir(descricao.trim(), 'Descreva o que foi feito.');
        await horasApi.criar({ caso_id: Number(caso), processo_id: processoId ?? null, data, minutos: min!, descricao: descricao.trim(), faturavel });
        return `${formatarDuracao(min!)} lançadas.`;
      })}>
        <SeletorCaso casos={casos} valor={caso} onChange={setCaso} />
        <div className="k-form k-form-2">
          <Campo rotulo="Data"><input className="k-input" type="date" value={data} onChange={(e) => setData(e.target.value)} /></Campo>
          <Campo rotulo={min ? `Duração · ${formatarDuracao(min)}` : 'Duração'}><input className="k-input" value={duracao} onChange={(e) => setDuracao(e.target.value)} placeholder="1h30, 45min, 1,5" /></Campo>
        </div>
        <Campo rotulo="O que foi feito"><textarea className="k-textarea" value={descricao} onChange={(e) => setDescricao(e.target.value)} placeholder="Ex.: Redação da réplica" /></Campo>
        <label className="flex items-center gap-2 text-[13.5px]"><input type="checkbox" checked={faturavel} onChange={(e) => setFaturavel(e.target.checked)} /> Cobrar do cliente</label>
        <ErroForm erro={f.erro} />
        <Rodape salvando={f.salvando} rotulo="Lançar horas" onFechar={onFechar} />
      </form>
    </Modal>
  );
}

function FormFatura({ casoId, onFechar, onFeito }: { casoId?: number; onFechar: () => void; onFeito: Feito }) {
  const casos = useCasos();
  const [caso, setCaso] = useState(casoId ? String(casoId) : '');
  const [de, setDe] = useState(`${hojeIso().slice(0, 7)}-01`);
  const [ate, setAte] = useState(hojeIso());
  const [vencimento, setVencimento] = useState('');
  const [pre, setPre] = useState<PreFatura | null>(null);
  const [calculando, setCalculando] = useState(false);
  const f = useForm(onFeito);
  useEffect(() => {
    setPre(null);
    if (!caso || !de || !ate) return;
    let vivo = true;
    setCalculando(true);
    faturasApi.preFatura(Number(caso), de, ate).then((r) => { if (vivo) setPre(r.pre_fatura); })
      .catch((e) => { if (vivo) f.setErro(erroMsg(e, 'Não foi possível calcular.')); })
      .finally(() => { if (vivo) setCalculando(false); });
    return () => { vivo = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [caso, de, ate]);
  const v = pre?.valores;
  return (
    <Modal titulo="Emitir fatura" sub="Junta as horas aprovadas e as despesas a cobrar do caso no período." onFechar={onFechar} largura={620}>
      <form className="k-form" onSubmit={f.enviar(async () => {
        exigir(pre?.pode_emitir, 'Esta fatura ainda não pode ser emitida.');
        const r = await faturasApi.emitir({ caso_id: Number(caso), de, ate, vencimento: vencimento || null });
        return `Fatura nº ${r.fatura.numero} emitida (${reais(Number(r.fatura.valor_total_centavos))}).`;
      })}>
        <SeletorCaso casos={casos} valor={caso} onChange={setCaso} />
        <div className="k-form k-form-2">
          <Campo rotulo="De"><input className="k-input" type="date" value={de} onChange={(e) => setDe(e.target.value)} /></Campo>
          <Campo rotulo="Até"><input className="k-input" type="date" value={ate} onChange={(e) => setAte(e.target.value)} /></Campo>
          <Campo rotulo="Vencimento (opcional)"><input className="k-input" type="date" value={vencimento} onChange={(e) => setVencimento(e.target.value)} /></Campo>
        </div>
        {calculando && <div className="k-suave text-[13px]">Calculando…</div>}
        {v && (
          <div className="k-lista py-3">
            <dl className="k-dados">
              <dt>Horas</dt><dd className="tabular-nums">{reais(v.horas_centavos)}</dd>
              {v.fixo_centavos > 0 && <><dt>Valor fixo</dt><dd className="tabular-nums">{reais(v.fixo_centavos)}</dd></>}
              {v.processos_centavos > 0 && <><dt>Por processo</dt><dd className="tabular-nums">{reais(v.processos_centavos)}</dd></>}
              {v.excedente_centavos > 0 && <><dt>Excedente</dt><dd className="tabular-nums">{reais(v.excedente_centavos)}</dd></>}
              {v.desconto_teto_centavos > 0 && <><dt>Desconto (teto)</dt><dd className="tabular-nums">− {reais(v.desconto_teto_centavos)}</dd></>}
              <dt>Despesas</dt><dd className="tabular-nums">{reais(v.despesas_centavos)}</dd>
              <dt><b>Total</b></dt><dd className="tabular-nums"><b>{reais(v.total_centavos)}</b></dd>
            </dl>
            {(pre!.pendencias.em_aberto > 0 || pre!.pendencias.despesas_em_aberto > 0 || pre!.pendencias.sem_valor.length > 0) && (
              <p className="mt-3 text-[12.5px] k-texto-alerta">
                {pre!.pendencias.em_aberto > 0 && `${pre!.pendencias.em_aberto} lançamento(s) de horas ainda sem aprovação. `}
                {pre!.pendencias.despesas_em_aberto > 0 && `${pre!.pendencias.despesas_em_aberto} despesa(s) sem aprovação. `}
                {pre!.pendencias.sem_valor.length > 0 && 'Tem gente sem valor-hora definido no caso. '}
                Aprove na lista de lançamentos antes de emitir.
              </p>
            )}
          </div>
        )}
        <ErroForm erro={f.erro} />
        <Rodape salvando={f.salvando} rotulo="Emitir fatura" onFechar={onFechar} desabilitado={!pre?.pode_emitir} />
      </form>
    </Modal>
  );
}

function FormGlosa({ mov, onFechar, onFeito }: { mov: Mov; onFechar: () => void; onFeito: Feito }) {
  const [motivo, setMotivo] = useState('');
  const f = useForm(onFeito);
  return (
    <Modal titulo={`Glosar ${mov.tipo === 'horas' ? 'horas' : 'despesa'}`} sub={mov.titulo} onFechar={onFechar}>
      <form className="k-form" onSubmit={f.enviar(async () => {
        exigir(motivo.trim(), 'Diga o motivo (quem lançou vai ver).');
        if (mov.tipo === 'horas') await horasApi.glosar(mov.id, motivo.trim()); else await despesasApi.glosar(mov.id, motivo.trim());
        return 'Lançamento glosado.';
      })}>
        <Campo rotulo="Motivo"><textarea className="k-textarea" value={motivo} onChange={(e) => setMotivo(e.target.value)} autoFocus /></Campo>
        <ErroForm erro={f.erro} />
        <Rodape salvando={f.salvando} rotulo="Glosar" onFechar={onFechar} />
      </form>
    </Modal>
  );
}


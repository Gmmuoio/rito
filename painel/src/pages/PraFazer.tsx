// PRA FAZER — prazos abertos, intimações novas e petições a protocolar numa lista só.
// O calendário de prazos é outra forma de ver a mesma coisa (botão Lista | Calendário).
import { useEffect, useState } from 'react';
import { AlertTriangle, ArrowRight, CalendarClock, Check, Gavel, ListChecks, Send } from 'lucide-react';
import { ErroApi, prazosApi, type Prazo, type SessaoRito } from '../lib/api';
import { intimacoesApi, type IntimacaoResumo } from '../lib/api-intimacoes';
import { peticoesApi, type Peticao } from '../lib/api-peticoes';
import { diffDiasIso, hojeIso, somarDiasIso } from '../lib/format';
import { Busca, Chips, dataBr, Grupo, Pagina, Pilula, Tabela, Topo, Vazio, type Coluna } from '../ui/kit';
import { PaginaPrazos } from './Prazos';

type Tipo = 'prazo' | 'intimacao' | 'peticao';
interface Item {
  chave: string;
  tipo: Tipo;
  id: number;
  processo_id: number | null;
  data: string;
  titulo: string;
  sub: string;
  situacao: { rotulo: string; tom?: 'urgente' | 'alerta' | 'ok' };
  ordem: string;
}

const ir = (secao: string) => window.dispatchEvent(new CustomEvent('rito:ir', { detail: secao }));
/** abre o processo na tela de Processos (?processo=ID) */
function abrirProcesso(id: number) {
  const url = new URL(window.location.href);
  url.searchParams.set('processo', String(id));
  window.history.replaceState(null, '', url);
  ir('processos');
}

export function PaginaPraFazer({ sessao, onAtualizarResumo }: { sessao: SessaoRito; onAtualizarResumo?: () => void }) {
  const advogado = sessao.permissoes.advogado;
  const [vista, setVista] = useState<'lista' | 'calendario'>('lista');
  const [filtro, setFiltro] = useState<'tudo' | Tipo>('tudo');
  const [busca, setBusca] = useState('');
  const [prazos, setPrazos] = useState<Prazo[]>([]);
  const [intimacoes, setIntimacoes] = useState<IntimacaoResumo[]>([]);
  const [peticoes, setPeticoes] = useState<Peticao[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);

  async function carregar() {
    const [z, i, t] = await Promise.all([
      prazosApi.listar('aberto', undefined, { porEquipe: true }).then((r) => r.prazos).catch(() => []),
      intimacoesApi.listar({ novas: true, limite: 200 }).then((r) => r.intimacoes.filter((x) => !x.cancelada)).catch(() => []),
      peticoesApi.fila().then((r) => r.peticoes.filter((x) => x.situacao !== 'protocolada')).catch(() => []),
    ]);
    setPrazos(z); setIntimacoes(i); setPeticoes(t); setCarregando(false);
  }
  useEffect(() => { void carregar(); }, []);

  async function cumprir(id: number) {
    try { await prazosApi.cumprir(id); await carregar(); onAtualizarResumo?.(); }
    catch (e) { setErro(e instanceof ErroApi ? e.message : 'Não foi possível cumprir o prazo.'); }
  }
  async function marcarLida(id: number) {
    try { await intimacoesApi.marcarLida(id); await carregar(); onAtualizarResumo?.(); }
    catch (e) { setErro(e instanceof ErroApi ? e.message : 'Não foi possível marcar como lida.'); }
  }

  const hoje = hojeIso();
  const em7 = somarDiasIso(hoje, 7);
  const itens: Item[] = [
    ...prazos.map((z): Item => {
      const atrasado = z.vencimento < hoje;
      const d = diffDiasIso(z.vencimento);
      return {
        chave: `prazo-${z.id}`, tipo: 'prazo', id: z.id, processo_id: z.processo_id, data: z.vencimento, ordem: z.vencimento,
        titulo: z.descricao, sub: [z.numero_cnj, z.cliente_nome, z.responsavel_nome].filter(Boolean).join(' · '),
        situacao: atrasado ? { rotulo: `Atrasado ${-d}d`, tom: 'urgente' } : z.vencimento <= em7 ? { rotulo: d === 0 ? 'Vence hoje' : d === 1 ? 'Amanhã' : `Em ${d} dias`, tom: 'alerta' } : { rotulo: `Em ${d} dias` },
      };
    }),
    ...intimacoes.map((i): Item => ({
      chave: `int-${i.id}`, tipo: 'intimacao', id: i.id, processo_id: i.processo_id, data: (i.data_disponibilizacao || '').slice(0, 10),
      ordem: (i.data_disponibilizacao || '').slice(0, 10),
      titulo: i.resumo || i.tipo_comunicacao || 'Intimação', sub: [i.numero_cnj, i.sigla_tribunal, i.nome_orgao].filter(Boolean).join(' · '),
      situacao: { rotulo: i.tem_prazo ? 'Nova · com prazo' : 'Nova', tom: i.tem_prazo ? 'urgente' : undefined },
    })),
    ...peticoes.map((t): Item => ({
      chave: `pet-${t.id}`, tipo: 'peticao', id: t.id, processo_id: t.processo_id, data: (t.enviado_em || t.criado_em || '').slice(0, 10),
      ordem: t.prazo?.vencimento || (t.criado_em || '').slice(0, 10),
      titulo: t.titulo, sub: [t.numero_cnj, t.tribunal?.toUpperCase(), t.mensagem].filter(Boolean).join(' · '),
      situacao: t.situacao === 'recusada' ? { rotulo: 'Recusada', tom: 'urgente' } : t.situacao === 'incerta' ? { rotulo: 'Conferir no PJe', tom: 'alerta' } : { rotulo: 'A protocolar' },
    })),
  ].sort((x, y) => x.ordem.localeCompare(y.ordem));
  const termo = busca.trim().toLowerCase();
  const visiveis = itens.filter((f) => (filtro === 'tudo' || f.tipo === filtro) && (!termo || `${f.titulo} ${f.sub}`.toLowerCase().includes(termo)));
  const atrasados = prazos.filter((z) => z.vencimento < hoje).length;

  const colunas: Coluna<Item>[] = [
    { id: 'quando', titulo: 'Quando', largura: 130, celula: (f) => <Pilula tom={f.situacao.tom}>{f.situacao.rotulo}</Pilula> },
    { id: 'item', titulo: 'O que fazer', celula: (f) => {
      const I = f.tipo === 'prazo' ? CalendarClock : f.tipo === 'intimacao' ? Gavel : Send;
      return (
        <div className="k-celula-nome">
          <I className="w-4 h-4 shrink-0 k-suave" strokeWidth={1.7} />
          <div className="min-w-0 max-w-[560px]"><b>{f.titulo}</b><small>{f.sub || '—'}</small></div>
        </div>
      );
    } },
    { id: 'data', titulo: 'Data', celula: (f) => <span className="tabular-nums k-suave">{dataBr(f.data)}</span> },
    { id: 'acao', titulo: '', classe: 'k-acao', celula: (f) => (
      <div className="flex gap-1.5 justify-end">
        {f.tipo === 'prazo' && advogado && <button type="button" className="sl-btn-escuro sl-btn-mini" onClick={() => void cumprir(f.id)}><Check className="w-3.5 h-3.5" /> Cumprir</button>}
        {f.tipo === 'intimacao' && <button type="button" className="sl-btn-escuro sl-btn-mini" onClick={() => void marcarLida(f.id)}><Check className="w-3.5 h-3.5" /> Lida</button>}
        {f.processo_id
          ? <button type="button" className="sl-btn-claro sl-btn-mini border border-[var(--sl-linha)]" onClick={() => abrirProcesso(f.processo_id!)}>Processo <ArrowRight className="w-3.5 h-3.5" /></button>
          : <button type="button" className="sl-btn-claro sl-btn-mini border border-[var(--sl-linha)]" onClick={() => ir(f.tipo === 'intimacao' ? 'intimacoes' : 'pecas')}>Ver <ArrowRight className="w-3.5 h-3.5" /></button>}
      </div>
    ) },
  ];

  return (
    <Pagina>
      <Topo
        titulo="Pra fazer"
        lado={atrasados > 0 ? <Pilula tom="urgente">{atrasados === 1 ? '1 prazo atrasado' : `${atrasados} prazos atrasados`}</Pilula> : undefined}
        acoes={
          <nav className="k-abas" aria-label="Como ver">
            <button type="button" data-ativo={vista === 'lista'} onClick={() => setVista('lista')}>Lista</button>
            <button type="button" data-ativo={vista === 'calendario'} onClick={() => setVista('calendario')}>Calendário</button>
          </nav>
        }
      />
      {erro && <div className="k-aviso" data-tom="urgente"><AlertTriangle className="w-4 h-4 mt-0.5" />{erro}</div>}

      {vista === 'calendario' ? (
        <PaginaPrazos sessao={sessao} buscaGlobal="" onAtualizarResumo={() => { void carregar(); onAtualizarResumo?.(); }} embutida />
      ) : (
        <>
          <Grupo pasta icone={ListChecks} titulo="O que fazer" meio={<Busca valor={busca} onChange={setBusca} placeholder="Processo, cliente ou assunto" />} extra={
            <Chips valor={filtro} onChange={setFiltro} opcoes={[
              { id: 'tudo', rotulo: 'Tudo', qtd: itens.length },
              { id: 'prazo', rotulo: 'Prazos', qtd: prazos.length },
              { id: 'intimacao', rotulo: 'Intimações', qtd: intimacoes.length },
              { id: 'peticao', rotulo: 'Petições', qtd: peticoes.length },
            ]} />
          }>
            {carregando ? <div className="k-tabela-caixa"><div className="k-vazio">Carregando…</div></div> : (
              <Tabela colunas={colunas} linhas={visiveis} chave={(f) => f.chave} porPagina={15} reiniciarCom={filtro + termo} rotulo="itens"
                vazio={<Vazio icone={Check} titulo="Nada pendente">Sem prazo aberto, intimação nova ou petição esperando.</Vazio>} />
            )}
          </Grupo>
        </>
      )}
    </Pagina>
  );
}

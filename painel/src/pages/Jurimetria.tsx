import { useEffect, useState, type ReactNode } from 'react';
import {
  AlertTriangle,
  Archive,
  BarChart3,
  CalendarClock,
  Clock,
  Coins,
  Gauge,
  Landmark,
  Lock,
  PauseCircle,
  RefreshCw,
  Users,
} from 'lucide-react';
import { ErroApi, jurimetriaApi, type Jurimetria } from '../lib/api';
import { formatarDataCurta } from '../lib/format';
import { Botao, Topo } from '../ui/kit';

const real = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
const inteiro = new Intl.NumberFormat('pt-BR');
const dinheiro = (v: number | null | undefined) => (v === null || v === undefined ? '—' : real.format(v));
const numero = (v: number | null | undefined) => (v === null || v === undefined ? '—' : inteiro.format(v));
const diasTexto = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${inteiro.format(v)} ${v === 1 ? 'dia' : 'dias'}`);

// --- blocos visuais ---

function Cartao({ icone, rotulo, valor, detalhe, tom = 'neutro' }: {
  icone: ReactNode;
  rotulo: string;
  valor: string;
  detalhe?: string;
  tom?: 'neutro' | 'bom' | 'alerta' | 'critico';
}) {
  return (
    <div className="k-kpi" data-tom={tom === 'critico' ? 'urgente' : tom === 'bom' ? 'ok' : undefined}>
      <div className="k-kpi-cab"><span className="sl-mini-icone">{icone}</span><span className="truncate">{rotulo}</span></div>
      <div className="k-kpi-valor">{valor}</div>
      {detalhe && <div className="k-kpi-nota">{detalhe}</div>}
    </div>
  );
}

function Secao({ titulo, icone, children, vazio }: {
  titulo: string;
  icone: ReactNode;
  children: ReactNode;
  vazio?: boolean;
}) {
  return (
    <section className="k-cartao">
      <div className="sl-cab">
        <span className="sl-cab-icone">{icone}</span>
        <h2 className="sl-cab-titulo">{titulo}</h2>
      </div>
      <div className="mt-4">
        {vazio ? <p className="text-[13px] k-suave">Sem dados ainda.</p> : children}
      </div>
    </section>
  );
}

// lista de barras: rótulo + valor + barra proporcional ao maior
function BarraLista({ itens }: { itens: Array<{ chave: string; rotulo: ReactNode; valor: number; sufixo?: string }> }) {
  const max = Math.max(1, ...itens.map((i) => i.valor));
  return (
    <ul className="space-y-2.5">
      {itens.map((i) => (
        <li key={i.chave}>
          <div className="flex items-baseline justify-between gap-3 text-xs">
            <span className="text-neutral-600 truncate">{i.rotulo}</span>
            <span className="font-semibold text-[#1c2026] tabular-nums shrink-0">
              {inteiro.format(i.valor)}
              {i.sufixo}
            </span>
          </div>
          <div className="mt-1 h-1.5 rounded-full bg-[#f3f1ec] overflow-hidden">
            <div className="h-full rounded-full bg-[#1c2026]" style={{ width: `${(i.valor / max) * 100}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

export function PaginaJurimetria() {
  const [dados, setDados] = useState<Jurimetria | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);

  async function carregar() {
    setErro(null);
    setCarregando(true);
    try {
      setDados(await jurimetriaApi.carregar());
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao carregar a jurimetria.');
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => {
    void carregar();
  }, []);

  if (carregando && !dados) {
    return <div className="text-sm text-neutral-500">Calculando a jurimetria da carteira...</div>;
  }
  if (erro && !dados) {
    return (
      <div className="bg-white rounded-2xl border border-black/[0.06] p-6 text-sm text-[#9b2c2c]">
        {erro}
        <button type="button" onClick={() => void carregar()} className="ml-3 underline cursor-pointer">
          Tentar de novo
        </button>
      </div>
    );
  }
  if (!dados) return null;

  const { volume, valor_causa, prazos, tempo, clientes, parados } = dados;
  const nomeClasse = (c: number | null) => (c === null ? 'Sem classe' : `Classe ${c}`);

  return (
    <div className="space-y-6">
      <Topo
        titulo="Jurimetria"
        sub={`Números agregados da carteira, sem nome, CPF ou detalhe de processo. Atualizado em ${formatarDataCurta(dados.gerado_em)}.`}
        acoes={<Botao icone={RefreshCw} onClick={() => void carregar()} className={carregando ? '[&_svg]:animate-spin' : ''}>Atualizar</Botao>}
      />

      {/* indicadores principais */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Cartao
          icone={<BarChart3 className="w-4 h-4" />}
          rotulo="Processos"
          valor={numero(volume.total)}
          detalhe={`${numero(volume.ativos)} ativos · ${numero(volume.arquivados)} arquivados`}
        />
        <Cartao
          icone={<Coins className="w-4 h-4" />}
          rotulo="Valor da carteira"
          valor={dinheiro(valor_causa.total)}
          detalhe={valor_causa.com_valor ? `mediana ${dinheiro(valor_causa.mediana)} · ${numero(valor_causa.com_valor)} com valor` : 'nenhum processo com valor da causa'}
        />
        <Cartao
          icone={<Gauge className="w-4 h-4" />}
          rotulo="Prazos no prazo"
          valor={prazos.pct_no_prazo === null ? '—' : `${inteiro.format(prazos.pct_no_prazo)}%`}
          detalhe={`${numero(prazos.cumpridos)} cumpridos · ${numero(prazos.perdidos)} perdidos${prazos.vencidos_abertos ? ` · ${numero(prazos.vencidos_abertos)} vencidos em aberto` : ''}`}
          tom={prazos.perdidos > 0 || (prazos.vencidos_abertos ?? 0) > 0 ? 'alerta' : 'bom'}
        />
        <Cartao
          icone={<PauseCircle className="w-4 h-4" />}
          rotulo="Parados"
          valor={numero(parados.total)}
          detalhe={`ativos sem andamento há +${parados.dias} dias`}
          tom={parados.total > 0 ? 'alerta' : 'neutro'}
        />
        <Cartao
          icone={<CalendarClock className="w-4 h-4" />}
          rotulo="A vencer em 7 dias"
          valor={numero(prazos.a_vencer_7)}
          detalhe="prazos abertos"
          tom={prazos.a_vencer_7 > 0 ? 'critico' : 'neutro'}
        />
        <Cartao
          icone={<CalendarClock className="w-4 h-4" />}
          rotulo="A vencer em 30 dias"
          valor={numero(prazos.a_vencer_30)}
          detalhe="prazos abertos"
          tom={prazos.a_vencer_30 > 0 ? 'alerta' : 'neutro'}
        />
        <Cartao
          icone={<Clock className="w-4 h-4" />}
          rotulo="Idade média (ativos)"
          valor={diasTexto(tempo.idade_media_dias_ativos)}
          detalhe="desde o ajuizamento"
        />
        <Cartao
          icone={<Archive className="w-4 h-4" />}
          rotulo="Tempo até arquivar"
          valor={diasTexto(tempo.tempo_medio_dias_arquivamento)}
          detalhe="média dos arquivados"
        />
      </div>

      <div className="grid md:grid-cols-2 gap-6">
        <Secao titulo="Processos por tribunal" icone={<Landmark className="w-4 h-4" />} vazio={!volume.por_tribunal.length}>
          <BarraLista
            itens={volume.por_tribunal.map((t) => ({
              chave: t.tribunal,
              rotulo: (
                <span className="uppercase font-medium">
                  {String(t.tribunal).toUpperCase()} <span className="text-neutral-400 normal-case">({numero(t.ativos)} {t.ativos === 1 ? 'ativo' : 'ativos'})</span>
                </span>
              ),
              valor: t.total,
            }))}
          />
        </Secao>

        <Secao titulo="Processos por classe (código CNJ)" icone={<BarChart3 className="w-4 h-4" />} vazio={!volume.por_classe.length}>
          <BarraLista
            itens={volume.por_classe.map((c) => ({
              chave: String(c.classe_codigo),
              rotulo: nomeClasse(c.classe_codigo),
              valor: c.total,
            }))}
          />
        </Secao>

        {volume.por_area.length > 0 && (
          <Secao titulo="Processos por área" icone={<BarChart3 className="w-4 h-4" />}>
            <BarraLista
              itens={volume.por_area.map((a) => ({ chave: a.area, rotulo: a.area, valor: a.total }))}
            />
          </Secao>
        )}

        <Secao titulo="Valor da causa por tribunal" icone={<Coins className="w-4 h-4" />} vazio={!valor_causa.por_tribunal.length}>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-neutral-400">
                  <th className="font-medium pb-2">Tribunal</th>
                  <th className="font-medium pb-2 text-right">Total</th>
                  <th className="font-medium pb-2 text-right">Mediana</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.05]">
                {valor_causa.por_tribunal.map((t) => (
                  <tr key={t.tribunal}>
                    <td className="py-2 font-medium text-neutral-600">{String(t.tribunal).toUpperCase()}</td>
                    <td className="py-2 text-right font-semibold text-[#1c2026] tabular-nums">{dinheiro(t.total)}</td>
                    <td className="py-2 text-right text-neutral-500 tabular-nums">{dinheiro(t.mediana)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Secao>

        <Secao titulo="Concentração por nº de processos" icone={<Users className="w-4 h-4" />} vazio={!clientes.por_processos.top.length}>
          <p className="text-[11px] text-neutral-400 mb-3">
            {numero(clientes.com_processo)} clientes com processo. O topo {clientes.por_processos.top.length} concentra{' '}
            <strong className="text-[#1c2026]">{inteiro.format(clientes.por_processos.parcela_top)}%</strong> dos
            vínculos. Clientes anônimos (sem identificação).
          </p>
          <BarraLista
            itens={clientes.por_processos.top.map((c) => ({
              chave: `p${c.posicao}`,
              rotulo: `Cliente #${c.posicao}`,
              valor: c.valor,
              sufixo: ` (${inteiro.format(c.parcela)}%)`,
            }))}
          />
        </Secao>

        <Secao titulo="Concentração por valor da causa" icone={<Coins className="w-4 h-4" />} vazio={!clientes.por_valor.top.length}>
          <p className="text-[11px] text-neutral-400 mb-3">
            O topo {clientes.por_valor.top.length} concentra{' '}
            <strong className="text-[#1c2026]">{inteiro.format(clientes.por_valor.parcela_top)}%</strong> do valor.
            Clientes anônimos (sem identificação).
          </p>
          <ul className="space-y-2.5">
            {clientes.por_valor.top.map((c) => {
              const max = Math.max(1, ...clientes.por_valor.top.map((x) => x.valor));
              return (
                <li key={`v${c.posicao}`}>
                  <div className="flex items-baseline justify-between gap-3 text-xs">
                    <span className="text-neutral-600">Cliente #{c.posicao}</span>
                    <span className="font-semibold text-[#1c2026] tabular-nums shrink-0">
                      {dinheiro(c.valor)} <span className="text-neutral-400">({inteiro.format(c.parcela)}%)</span>
                    </span>
                  </div>
                  <div className="mt-1 h-1.5 rounded-full bg-[#f3f1ec] overflow-hidden">
                    <div className="h-full rounded-full bg-[#1e6a52]" style={{ width: `${(c.valor / max) * 100}%` }} />
                  </div>
                </li>
              );
            })}
          </ul>
        </Secao>
      </div>

      <div className="flex flex-wrap items-center gap-4 text-[11px] text-neutral-400">
        <span className="flex items-center gap-1.5">
          <Lock className="w-3.5 h-3.5" /> {numero(volume.sigilosos)} em segredo de justiça (só contados)
        </span>
        <span className="flex items-center gap-1.5">
          <AlertTriangle className="w-3.5 h-3.5" /> {numero(prazos.abertos)} prazos abertos no total
        </span>
      </div>
    </div>
  );
}

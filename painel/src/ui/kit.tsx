// Kit do painel: componentes com a linguagem do Radar (ver ui/kit.css).
import { useEffect, useMemo, useState, type ButtonHTMLAttributes, type ComponentType, type ReactNode } from 'react';
import { ArrowLeft, ArrowUpRight, ChevronLeft, ChevronRight, Inbox, Search, X } from 'lucide-react';
import { iniciais, tomAvatar } from '../lib/format';
import './kit.css';

type Icone = ComponentType<{ className?: string; strokeWidth?: number }>;

export function Pagina({ children }: { children: ReactNode }) {
  return <div className="sl-palco k-pagina">{children}</div>;
}

export function Topo({ linha, titulo, lado, sub, acoes }: { linha?: ReactNode; titulo: ReactNode; lado?: ReactNode; sub?: ReactNode; acoes?: ReactNode }) {
  return (
    <header className="k-topo">
      <div className="min-w-0">
        {linha && <div className="k-topo-linha">{linha}</div>}
        {lado ? (
          <div className="flex items-center gap-3 flex-wrap"><h1 className="k-titulo">{titulo}</h1><div className="k-topo-lado">{lado}</div></div>
        ) : <h1 className="k-titulo">{titulo}</h1>}
        {sub && <p className="k-sub">{sub}</p>}
      </div>
      {acoes && <div className="k-acoes">{acoes}</div>}
    </header>
  );
}

/** "← Processos" no topo das telas de dentro de uma área: liga a tela à área (usa o evento rito:ir do App). */
export function Migalha({ para, rotulo, onClick }: { para?: string; rotulo: string; onClick?: () => void }) {
  return (
    <button
      type="button"
      className="k-migalha"
      onClick={onClick ?? (() => para && window.dispatchEvent(new CustomEvent('rito:ir', { detail: para })))}
    >
      <ArrowLeft className="w-3.5 h-3.5" strokeWidth={1.8} />{rotulo}
    </button>
  );
}

/** botão do kit: escuro (principal) ou claro (secundário) */
export function Botao({ escuro, icone: I, children, className = '', ...resto }: {
  escuro?: boolean; icone?: Icone; children?: ReactNode; className?: string;
} & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" {...resto} className={`k-botao ${escuro ? 'k-botao-escuro' : ''} ${className}`}>
      {I && <I className="w-4 h-4" strokeWidth={1.8} />}{children}
    </button>
  );
}

export function Grupo({ icone: I, titulo, meio, extra, onAbrir, escuro, cartao, destaque, pasta, children, className = '' }: {
  icone?: Icone; titulo?: ReactNode; extra?: ReactNode; onAbrir?: () => void; escuro?: boolean; children?: ReactNode; className?: string;
  /** vai no meio do cabeçalho (ex.: a busca), entre o título e os filtros */
  meio?: ReactNode;
  /** card branco direto no fundo (números, gráficos), em vez do bloco cinza */
  cartao?: boolean;
  /** número grande logo abaixo do título (só no cartao) */
  destaque?: ReactNode;
  /** formato de pasta (aba em cima): as listas principais */
  pasta?: boolean;
}) {
  return (
    <section className={`${cartao ? 'k-cartao' : 'k-grupo'} ${pasta ? 'k-pasta' : ''} ${escuro ? 'k-grupo-escuro' : ''} ${className}`}>
      {(titulo || extra || onAbrir || meio) && (
        <div className={`sl-cab k-cab ${meio ? 'k-cab-com-meio' : ''}`}>
          {I && <span className="sl-cab-icone"><I className="w-[17px] h-[17px]" strokeWidth={1.7} /></span>}
          <h2 className="sl-cab-titulo">{titulo}</h2>
          {meio && <div className="k-cab-meio">{meio}</div>}
          {extra && <div className="k-cab-extra">{extra}</div>}
          {onAbrir && (
            <button type="button" className="sl-cab-abrir" onClick={onAbrir} aria-label="Abrir">
              <ArrowUpRight className="w-4 h-4" strokeWidth={1.8} />
            </button>
          )}
        </div>
      )}
      {destaque != null && <div className="k-cartao-valor">{destaque}</div>}
      {children}
    </section>
  );
}

export function Kpi({ icone: I, rotulo, valor, unidade, nota, tom, escuro, onClick }: {
  icone?: Icone; rotulo: ReactNode; valor: ReactNode; unidade?: ReactNode; nota?: ReactNode;
  tom?: 'urgente' | 'ok' | 'alerta'; escuro?: boolean; onClick?: () => void;
}) {
  const conteudo = (
    <>
      <div className="k-kpi-cab">
        {I && <span className="sl-mini-icone"><I className="w-[15px] h-[15px]" strokeWidth={1.7} /></span>}
        <span className="truncate">{rotulo}</span>
      </div>
      <div className="k-kpi-valor">{valor}{unidade && <small>{unidade}</small>}</div>
      {nota && <div className="k-kpi-nota">{nota}</div>}
    </>
  );
  const cls = `k-kpi ${escuro ? 'k-kpi-escuro' : ''}`;
  return onClick
    ? <button type="button" className={cls} data-tom={tom} onClick={onClick}>{conteudo}</button>
    : <div className={cls} data-tom={tom}>{conteudo}</div>;
}

export function Busca({ valor, onChange, placeholder = 'Buscar…', autoFocus }: { valor: string; onChange: (v: string) => void; placeholder?: string; autoFocus?: boolean }) {
  return (
    <label className="k-busca">
      <Search className="w-4 h-4 shrink-0" strokeWidth={1.8} />
      <input value={valor} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} autoFocus={autoFocus} />
      {valor && (
        <button type="button" onClick={() => onChange('')} aria-label="Limpar busca"><X className="w-3.5 h-3.5" /></button>
      )}
    </label>
  );
}

export function Chips<T extends string>({ opcoes, valor, onChange }: {
  opcoes: Array<{ id: T; rotulo: ReactNode; qtd?: number }>; valor: T; onChange: (v: T) => void;
}) {
  return (
    <div className="k-chips" role="tablist">
      {opcoes.map((o) => (
        <button key={o.id} type="button" role="tab" className="k-chip" data-ativo={o.id === valor} aria-selected={o.id === valor} onClick={() => onChange(o.id)}>
          {o.rotulo}{o.qtd !== undefined && <span>{o.qtd}</span>}
        </button>
      ))}
    </div>
  );
}

export function Abas<T extends string>({ opcoes, valor, onChange }: {
  opcoes: Array<{ id: T; rotulo: ReactNode; qtd?: number; icone?: Icone }>; valor: T; onChange: (v: T) => void;
}) {
  return (
    <nav className="k-abas" aria-label="Telas desta área">
      {opcoes.map((o) => {
        const I = o.icone;
        return (
          <button key={o.id} type="button" data-ativo={o.id === valor} aria-current={o.id === valor ? 'page' : undefined} onClick={() => onChange(o.id)}>
            {I && <I className="w-4 h-4" strokeWidth={1.7} />}{o.rotulo}{!!o.qtd && <span>{o.qtd}</span>}
          </button>
        );
      })}
    </nav>
  );
}

export function Pilula({ tom, children, semPonto }: { tom?: 'ok' | 'urgente' | 'urgente-cheio' | 'alerta' | 'suave'; children: ReactNode; semPonto?: boolean }) {
  return <span className="k-pilula" data-tom={tom} data-sem-ponto={semPonto}>{children}</span>;
}

export function Avatar({ nome, tamanho = 36 }: { nome?: string | null; tamanho?: number }) {
  return (
    <span className={`sl-avatar ${tomAvatar(nome || '?')}`} style={{ width: tamanho, height: tamanho, fontSize: tamanho * 0.3 }}>
      {iniciais(nome)}
    </span>
  );
}

export function Vazio({ icone: I = Inbox, titulo, children }: { icone?: Icone; titulo: ReactNode; children?: ReactNode }) {
  return (
    <div className="k-vazio">
      <I className="w-8 h-8" strokeWidth={1.5} />
      <b>{titulo}</b>
      {children}
    </div>
  );
}

// ---------- tabela com paginação ----------
export interface Coluna<T> {
  id: string;
  titulo: ReactNode;
  celula: (l: T) => ReactNode;
  classe?: string;
  largura?: string | number;
  /** valor para ordenar ao clicar no título da coluna */
  ordem?: (l: T) => string | number;
}

export function usePaginacao<T>(itens: T[], porPaginaInicial = 10, reiniciarCom: unknown = null) {
  const [pagina, setPagina] = useState(1);
  const [porPagina, setPorPagina] = useState(porPaginaInicial);
  useEffect(() => { setPagina(1); }, [reiniciarCom, porPagina]);
  const total = itens.length;
  const paginas = Math.max(1, Math.ceil(total / porPagina));
  const atual = Math.min(pagina, paginas);
  const visiveis = useMemo(() => itens.slice((atual - 1) * porPagina, atual * porPagina), [itens, atual, porPagina]);
  return { visiveis, pagina: atual, paginas, total, porPagina, setPagina, setPorPagina, porPaginaBase: porPaginaInicial };
}

function numerosPagina(atual: number, total: number): Array<number | '…'> {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const s = new Set([1, 2, total - 1, total, atual - 1, atual, atual + 1].filter((n) => n >= 1 && n <= total));
  const ord = [...s].sort((a, b) => a - b);
  const out: Array<number | '…'> = [];
  ord.forEach((n, i) => { if (i && n - ord[i - 1] > 1) out.push('…'); out.push(n); });
  return out;
}

export function Paginacao({ pagina, paginas, total, porPagina, setPagina, setPorPagina, rotulo = 'itens', porPaginaBase }: {
  porPaginaBase?: number; pagina: number; paginas: number; total: number; porPagina: number; setPagina: (n: number) => void; setPorPagina: (n: number) => void; rotulo?: string;
}) {
  if (!total) return null;
  const de = (pagina - 1) * porPagina + 1;
  const ate = Math.min(total, pagina * porPagina);
  return (
    <div className="k-paginacao">
      <span className="tabular-nums">{de}–{ate} de {total} {rotulo}</span>
      <select className="k-select k-pag-tam" value={porPagina} onChange={(e) => setPorPagina(Number(e.target.value))} aria-label="Itens por página">
        {[...new Set([porPaginaBase ?? porPagina, 10, 20, 50, 100])].sort((a, b) => a - b).map((n) => <option key={n} value={n}>{n} por página</option>)}
      </select>
      <div className="k-paginas">
        <button type="button" className="k-pag" disabled={pagina <= 1} onClick={() => setPagina(pagina - 1)} aria-label="Página anterior"><ChevronLeft className="w-4 h-4" /></button>
        {numerosPagina(pagina, paginas).map((n, i) => n === '…'
          ? <span key={`r${i}`} className="px-1">…</span>
          : <button key={n} type="button" className="k-pag" data-ativo={n === pagina} onClick={() => setPagina(n)}>{n}</button>)}
        <button type="button" className="k-pag" disabled={pagina >= paginas} onClick={() => setPagina(pagina + 1)} aria-label="Próxima página"><ChevronRight className="w-4 h-4" /></button>
      </div>
    </div>
  );
}

export function Tabela<T>({ colunas, linhas, chave, onLinha, ativo, vazio, porPagina = 10, reiniciarCom, rotulo }: {
  colunas: Coluna<T>[]; linhas: T[]; chave: (l: T) => string | number; onLinha?: (l: T) => void; ativo?: string | number | null;
  vazio?: ReactNode; porPagina?: number; reiniciarCom?: unknown; rotulo?: string;
}) {
  const [ord, setOrd] = useState<{ id: string; desc: boolean } | null>(null);
  const ordenadas = useMemo(() => {
    const col = ord && colunas.find((c) => c.id === ord.id);
    if (!col?.ordem) return linhas;
    const f = col.ordem;
    return [...linhas].sort((a, b) => {
      const x = f(a), y = f(b);
      const r = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'pt-BR', { sensitivity: 'base' });
      return ord!.desc ? -r : r;
    });
  }, [linhas, colunas, ord]);
  const pag = usePaginacao(ordenadas, porPagina, `${String(reiniciarCom)}|${ord?.id}|${ord?.desc}`);
  return (
    <div className="k-tabela-caixa">
      {linhas.length === 0 ? (vazio || <Vazio titulo="Nada por aqui" />) : (
        <>
          <div className="overflow-x-auto">
            <table className="k-tabela">
              <thead><tr>{colunas.map((c) => (
                <th key={c.id} className={c.classe} style={{ width: c.largura }} aria-sort={ord?.id === c.id ? (ord.desc ? 'descending' : 'ascending') : undefined}>
                  {c.ordem ? (
                    <button type="button" className="k-th-ordem" data-ativo={ord?.id === c.id}
                      onClick={() => setOrd((o) => (o?.id === c.id ? (o.desc ? null : { id: c.id, desc: true }) : { id: c.id, desc: false }))}>
                      {c.titulo}<span aria-hidden="true">{ord?.id === c.id ? (ord.desc ? '↓' : '↑') : '↕'}</span>
                    </button>
                  ) : c.titulo}
                </th>
              ))}</tr></thead>
              <tbody>
                {pag.visiveis.map((l) => (
                  <tr key={chave(l)} data-clicavel={!!onLinha} data-ativo={ativo != null && chave(l) === ativo} onClick={onLinha ? () => onLinha(l) : undefined}>
                    {colunas.map((c) => <td key={c.id} className={c.classe}>{c.celula(l)}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Paginacao {...pag} rotulo={rotulo} />
        </>
      )}
    </div>
  );
}

// ---------- modal ----------
export function Modal({ titulo, sub, onFechar, children, rodape, largura }: {
  titulo: ReactNode; sub?: ReactNode; onFechar: () => void; children: ReactNode; rodape?: ReactNode; largura?: number;
}) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onFechar(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onFechar]);
  return (
    <div className="k-modal-fundo" onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <div className="k-modal" role="dialog" aria-modal="true" style={largura ? { width: `min(${largura}px, 100%)` } : undefined}>
        <div className="k-modal-cab">
          <div className="flex-1 min-w-0"><h2>{titulo}</h2>{sub && <p>{sub}</p>}</div>
          <button type="button" className="sl-icone-btn" onClick={onFechar} aria-label="Fechar"><X className="w-4 h-4" /></button>
        </div>
        {children}
        {rodape && <div className="k-modal-rodape">{rodape}</div>}
      </div>
    </div>
  );
}

export function Campo({ rotulo, children, className = '' }: { rotulo: ReactNode; children: ReactNode; className?: string }) {
  return <label className={`k-campo ${className}`}><span>{rotulo}</span>{children}</label>;
}

// ---------- gráfico de hastes (traço do Radar) ----------
export function GraficoHastes({ dados, series, formatar = String, atual }: {
  dados: Array<{ rotulo: string; valores: number[] }>;
  series: Array<{ nome: string; tom?: '2' | 'urgente' }>;
  formatar?: (n: number) => string;
  atual?: string;
}) {
  const max = Math.max(1, ...dados.flatMap((d) => d.valores));
  return (
    <div className="k-grafico">
      <div className="k-grafico-area">
        {dados.map((d) => (
          <div key={d.rotulo} className="k-grafico-col" data-atual={d.rotulo === atual}>
            <div className="k-grafico-hastes">
              {d.valores.map((v, i) => (
                <span key={i} className="k-haste" data-serie={series[i]?.tom} data-zero={v === 0}
                  style={{ height: v ? `${Math.max(6, (v / max) * 100)}%` : '2px' }}
                  title={`${series[i]?.nome}: ${formatar(v)}`} />
              ))}
            </div>
            <span className="k-grafico-rotulo">{d.rotulo}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function Legenda({ series }: { series: Array<{ nome: string; tom?: '2' | 'urgente' }> }) {
  return <div className="k-legenda">{series.map((s) => <span key={s.nome}><i data-serie={s.tom} />{s.nome}</span>)}</div>;
}

export function Ranking({ itens, formatar = String, tom }: { itens: Array<{ nome: string; valor: number; nota?: string }>; formatar?: (n: number) => string; tom?: 'urgente' }) {
  const max = Math.max(1, ...itens.map((i) => i.valor));
  if (!itens.length) return <div className="k-vazio">Sem dados no período.</div>;
  return (
    <div className="k-rank">
      {itens.map((i) => (
        <div key={i.nome} className="k-rank-linha">
          <span className="truncate">{i.nome}{i.nota && <span className="k-suave"> · {i.nota}</span>}</span>
          <span className="tabular-nums">{formatar(i.valor)}</span>
          <div className="k-rank-trilho"><i data-tom={tom} style={{ width: `${(i.valor / max) * 100}%` }} /></div>
        </div>
      ))}
    </div>
  );
}

// ---------- formatação ----------
export const reais = (centavos: number, compacto = false) => {
  const v = (centavos || 0) / 100;
  if (compacto && Math.abs(v) >= 1000) return `R$ ${(v / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil`;
  return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
};
export const horasMin = (min: number) => {
  const h = Math.floor((min || 0) / 60); const m = (min || 0) % 60;
  return h ? `${h}h${m ? String(m).padStart(2, '0') : ''}` : `${m}min`;
};
export const MESES_CURTOS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
export const rotuloMes = (aaaamm: string) => MESES_CURTOS[Number(aaaamm.slice(5, 7)) - 1] || aaaamm;
export const dataBr = (iso?: string | null) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '—');

/** baixa linhas como CSV (abre no Excel em pt-BR: separador ; e BOM) */
export function baixarCsv(nome: string, cabecalho: string[], linhas: Array<Array<string | number | null | undefined>>) {
  const esc = (v: string | number | null | undefined) => {
    const s = v == null ? '' : String(v);
    return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = '﻿' + [cabecalho, ...linhas].map((l) => l.map(esc).join(';')).join('\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url; a.download = nome; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** pagina qualquer lista já existente: <Paginado itens={lista}>{(vis) => vis.map(...)}</Paginado> */
export function Paginado<T>({ itens, children, porPagina = 10, reiniciarCom, rotulo = 'itens', tabela }: {
  itens: T[]; children: (visiveis: T[]) => ReactNode; porPagina?: number; reiniciarCom?: unknown; rotulo?: string; tabela?: boolean;
}) {
  const pag = usePaginacao(itens, porPagina, reiniciarCom ?? itens.length);
  const rodape = pag.total > 0
    ? <div className="sl-palco k-pagina k-pag-solta"><Paginacao {...pag} rotulo={rotulo} /></div>
    : null;
  return (
    <>
      {children(pag.visiveis)}
      {rodape && (tabela ? <tr><td colSpan={99} style={{ padding: 0 }}>{rodape}</td></tr> : rodape)}
    </>
  );
}

/** Submódulos de uma área: menu lateral com "Visão geral" primeiro e o resto embaixo. */
export function Submodulos({ titulo, icone: I, itens, atual, onTrocar, children }: {
  titulo: string;
  icone: Icone;
  itens: Array<{ id: string; rotulo: string; icone: Icone; qtd?: number; urgente?: boolean; separar?: boolean }>;
  atual: string;
  onTrocar: (id: string) => void;
  children: ReactNode;
}) {
  return (
    <div className="k-submod">
      <nav className="sl-palco k-lateral k-sub-nav" aria-label={`Submódulos de ${titulo}`}>
        <div className="k-sub-titulo"><span className="sl-mini-icone"><I className="w-[15px] h-[15px]" strokeWidth={1.7} /></span>{titulo}</div>
        {itens.map((i) => (
          <div key={i.id}>
            {i.separar && <div className="k-sub-linha" />}
            <button type="button" data-ativo={atual === i.id} aria-current={atual === i.id ? 'page' : undefined} onClick={() => onTrocar(i.id)}>
              <i.icone className="w-4 h-4 shrink-0" strokeWidth={1.7} />
              {i.rotulo}
              {!!i.qtd && <span data-urgente={i.urgente || undefined}>{i.qtd}</span>}
            </button>
          </div>
        ))}
      </nav>
      <div className="k-sub-corpo">{children}</div>
    </div>
  );
}

// Busca global (⌘K): procura em clientes, processos, prazos, peças e documentos de uma vez,
// e também leva direto para qualquer tela do menu.
import { useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import { ArrowRight, Briefcase, CalendarClock, CornerDownLeft, FileSignature, FileText, Search, Users } from 'lucide-react';
import { relatoriosApi, type ResultadoBusca, type TipoBusca } from '../lib/api-relatorios';
import '../ui/kit.css';

type Icone = ComponentType<{ className?: string; strokeWidth?: number }>;
export interface AtalhoTela { id: string; rotulo: string; icone: Icone; area?: string }
export type EscolhaBusca = { tipo: TipoBusca; id: number } | { tipo: 'tela'; id: string };

const ROTULO: Record<TipoBusca, string> = { clientes: 'Clientes', processos: 'Processos', prazos: 'Prazos', pecas: 'Peças', documentos: 'Documentos' };
const ICONE: Record<TipoBusca, Icone> = { clientes: Users, processos: Briefcase, prazos: CalendarClock, pecas: FileSignature, documentos: FileText };

export function BuscaGlobal({ telas, onEscolher, onFechar }: { telas: AtalhoTela[]; onEscolher: (e: EscolhaBusca) => void; onFechar: () => void }) {
  const [q, setQ] = useState('');
  const [res, setRes] = useState<ResultadoBusca | null>(null);
  const [carregando, setCarregando] = useState(false);
  const [ativo, setAtivo] = useState(0);
  const corpo = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const t = q.trim();
    if (t.length < 2) { setRes(null); setCarregando(false); return; }
    setCarregando(true);
    let vivo = true;
    const h = setTimeout(() => {
      relatoriosApi.buscar(t).then((r) => { if (vivo) setRes(r); }).catch(() => { if (vivo) setRes({ q: t, grupos: [] }); })
        .finally(() => { if (vivo) setCarregando(false); });
    }, 180);
    return () => { vivo = false; clearTimeout(h); };
  }, [q]);

  const itens = useMemo(() => {
    const t = q.trim().toLowerCase();
    const telasFiltradas = telas.filter((x) => !t || x.rotulo.toLowerCase().includes(t) || (x.area || '').toLowerCase().includes(t)).slice(0, t ? 4 : 8);
    const out: Array<{ grupo: string; chave: string; titulo: string; sub?: string; icone: Icone; escolha: EscolhaBusca }> = [];
    for (const g of res?.grupos || []) {
      for (const i of g.itens) out.push({ grupo: ROTULO[g.tipo], chave: `${g.tipo}-${i.id}`, titulo: i.titulo, sub: i.sub, icone: ICONE[g.tipo], escolha: { tipo: g.tipo, id: i.id } });
    }
    for (const x of telasFiltradas) out.push({ grupo: 'Ir para', chave: `tela-${x.id}`, titulo: x.rotulo, sub: x.area, icone: x.icone, escolha: { tipo: 'tela', id: x.id } });
    return out;
  }, [res, telas, q]);

  useEffect(() => { setAtivo(0); }, [itens.length, q]);
  useEffect(() => {
    corpo.current?.querySelector<HTMLElement>(`[data-indice="${ativo}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [ativo]);

  function tecla(e: React.KeyboardEvent) {
    if (e.key === 'Escape') { e.preventDefault(); onFechar(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setAtivo((a) => Math.min(itens.length - 1, a + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setAtivo((a) => Math.max(0, a - 1)); }
    else if (e.key === 'Enter' && itens[ativo]) { e.preventDefault(); onEscolher(itens[ativo].escolha); }
  }

  let grupoAnterior = '';
  return (
    <div className="sl-palco k-paleta-fundo" onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <div className="k-paleta" role="dialog" aria-modal="true" aria-label="Buscar no escritório">
        <div className="k-paleta-entrada">
          <Search className="w-5 h-5" strokeWidth={1.7} style={{ color: 'var(--sl-suave)' }} />
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={tecla}
            placeholder="Cliente, nº do processo, prazo, peça, documento…" aria-label="Buscar" />
          <kbd>esc</kbd>
        </div>
        <div className="k-paleta-corpo" ref={corpo}>
          {q.trim().length >= 2 && !carregando && !res?.grupos.length && (
            <div className="k-vazio" style={{ padding: '22px 10px' }}>Nada encontrado para “{q.trim()}”.</div>
          )}
          {carregando && !res && <div className="k-vazio" style={{ padding: '22px 10px' }}>Buscando…</div>}
          {itens.map((it, i) => {
            const cab = it.grupo !== grupoAnterior ? it.grupo : null;
            grupoAnterior = it.grupo;
            const I = it.icone;
            return (
              <div key={it.chave}>
                {cab && <div className="k-paleta-grupo">{cab}</div>}
                <button type="button" className="k-paleta-item" data-indice={i} data-ativo={i === ativo}
                  onMouseEnter={() => setAtivo(i)} onClick={() => onEscolher(it.escolha)}>
                  <span className="sl-mini-icone"><I className="w-[15px] h-[15px]" strokeWidth={1.7} /></span>
                  <span className="k-linha-corpo">
                    <b className={it.escolha.tipo === 'processos' ? 'k-mono' : ''}>{it.titulo}</b>
                    {it.sub && <small>{it.sub}</small>}
                  </span>
                  {i === ativo ? <CornerDownLeft className="w-4 h-4" style={{ color: 'var(--sl-suave)' }} /> : <ArrowRight className="w-4 h-4 opacity-0" />}
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

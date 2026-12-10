// Sino do topo: abre o painel de notificações (os itens do Radar da pessoa, recortados pelo cargo no servidor).
// Clicar num item marca como lido e leva exatamente para ele (o processo, a conversa, o cliente…).
import { useEffect, useRef, useState } from 'react';
import {
  Bell, BellOff, Briefcase, CalendarClock, CheckCheck, FileText, Gavel, Hourglass, MessageCircle, Receipt, UserPlus, X,
} from 'lucide-react';
import { type Notificacao } from '../lib/api';
import { carregarNotificacoes, marcarNotificacoes, useNotificacoes } from '../lib/notificacoes-estado';

const ICONE: Record<string, typeof Bell> = {
  prazo: Hourglass, intimacao: Gavel, movimentacao: Gavel, tarefa: CalendarClock, compromisso: CalendarClock,
  whatsapp: MessageCircle, lead: UserPlus, documento: FileText, processo: Briefcase, novo_processo: Briefcase,
  compartilhado: Briefcase, faturamento: Receipt,
};

function quandoTexto(q?: string | null): string {
  if (!q) return '';
  const d = new Date(q.length === 10 ? `${q}T12:00:00` : q);
  if (Number.isNaN(d.getTime())) return '';
  const min = Math.round((Date.now() - d.getTime()) / 60000);
  if (min >= 0 && min < 60) return min <= 1 ? 'agora' : `${min} min`;
  if (min >= 60 && min < 24 * 60) return `${Math.round(min / 60)} h`;
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' }).replace('.', '');
}

export function Notificacoes({ onAbrir, versao }: { onAbrir: (item: Notificacao) => void; versao?: number }) {
  const [aberto, setAberto] = useState(false);
  const { itens, naoLidas, erro } = useNotificacoes();
  const [filtro, setFiltro] = useState<'nao_lidas' | 'todas'>('nao_lidas');
  const [carregando, setCarregando] = useState(false);
  const caixa = useRef<HTMLDivElement>(null);

  useEffect(() => {
    void carregarNotificacoes();
    const t = window.setInterval(() => void carregarNotificacoes(), 60000);
    return () => window.clearInterval(t);
  }, [versao]);

  useEffect(() => {
    if (!aberto) return undefined;
    setCarregando(true);
    void carregarNotificacoes().finally(() => setCarregando(false));
    const fora = (e: MouseEvent) => { if (caixa.current && !caixa.current.contains(e.target as Node)) setAberto(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setAberto(false); };
    document.addEventListener('mousedown', fora);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', fora); document.removeEventListener('keydown', esc); };
  }, [aberto]);

  function marcarTodas() { marcarNotificacoes(); }

  function abrir(item: Notificacao) {
    if (!item.lida) marcarNotificacoes((n) => n.chave === item.chave);
    setAberto(false);
    onAbrir(item);
  }

  const visiveis = filtro === 'nao_lidas' ? itens.filter((i) => !i.lida) : itens;

  return (
    <div className="k-notif" ref={caixa}>
      <button
        type="button"
        onClick={() => setAberto((a) => !a)}
        title="Notificações"
        aria-label={naoLidas ? `Notificações (${naoLidas} não lidas)` : 'Notificações'}
        aria-expanded={aberto}
        className="relative w-9 h-9 rounded-full bg-white rito-btn-circulo border border-black/[0.07] flex items-center justify-center text-neutral-600 hover:border-black/20 hover:text-[#15181e] transition cursor-pointer shrink-0 shadow-[0_1px_2px_rgba(21,24,30,0.03)]"
      >
        <Bell className="w-4 h-4" />
        {naoLidas > 0 && (
          <span className="absolute -top-1 -right-1 min-w-[17px] h-[17px] px-1 rounded-full bg-[var(--r-acento)] text-white text-[9.5px] font-bold tabular-nums flex items-center justify-center ring-2 ring-[#f5f5f3] [html.tema-escuro_&]:ring-[#0b0d12]">
            {naoLidas > 99 ? '99+' : naoLidas}
          </span>
        )}
      </button>

      {aberto && (
        <div className="k-notif-painel sl-palco k-pagina" role="dialog" aria-label="Notificações">
          <div className="k-notif-cab">
            <span className="k-notif-titulo">Notificações</span>
            <div className="k-segmento k-notif-filtro">
              <button type="button" data-ativo={filtro === 'nao_lidas' ? 'true' : undefined} onClick={() => setFiltro('nao_lidas')}>
                Não lidas{naoLidas ? ` (${naoLidas})` : ''}
              </button>
              <button type="button" data-ativo={filtro === 'todas' ? 'true' : undefined} onClick={() => setFiltro('todas')}>Todas</button>
            </div>
            <button type="button" className="k-notif-fechar" onClick={() => setAberto(false)} aria-label="Fechar"><X className="w-4 h-4" /></button>
          </div>

          <div className="k-notif-lista">
            {erro && <div className="k-notif-vazio">{erro}</div>}
            {!erro && !visiveis.length && (
              <div className="k-notif-vazio">
                <BellOff className="w-5 h-5" strokeWidth={1.6} />
                {carregando ? 'Carregando…' : filtro === 'nao_lidas' ? 'Tudo lido por aqui.' : 'Nenhuma notificação.'}
              </div>
            )}
            {visiveis.map((i) => {
              const I = ICONE[i.tipo] || Bell;
              const cliente = typeof i.cliente === 'object' && i.cliente ? i.cliente.nome : typeof i.cliente === 'string' ? i.cliente : null;
              return (
                <button key={i.chave} type="button" className="k-notif-item" data-lida={i.lida || undefined} data-urgencia={i.urgencia} onClick={() => abrir(i)}>
                  <span className="k-notif-icone"><I className="w-4 h-4" strokeWidth={1.8} /></span>
                  <span className="k-notif-corpo">
                    <span className="k-notif-item-titulo">{i.titulo}</span>
                    <span className="k-notif-item-sub">{[i.motivo, cliente].filter(Boolean).join(' · ')}</span>
                  </span>
                  <span className="k-notif-lado">
                    <span className="k-notif-quando">{quandoTexto(i.quando)}</span>
                    {!i.lida && <span className="k-notif-ponto" aria-label="não lida" />}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="k-notif-rodape">
            <button type="button" className="k-botao" disabled={!naoLidas} onClick={marcarTodas}>
              <CheckCheck className="w-4 h-4" />Marcar todas como lidas
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

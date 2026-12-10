// Seletor de equipe do topo: "Todas as equipes" ou uma equipe (Cível & Família, Trabalhista…).
// Trocar recorta Radar, prazos e processos (cabeçalho X-Rito-Equipe) e recarrega o conteúdo.
// Com uma equipe escolhida, um aviso "Filtrando por <equipe>" fica ao lado, com um X para voltar a todas.
import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Filter, Users, X } from 'lucide-react';
import { equipeEscolhida } from '../lib/api';
import { equipesApi, escolherEquipe, EVENTO_EQUIPE, type Equipe } from '../lib/api-equipes';

export function SeletorEquipe() {
  const [equipes, setEquipes] = useState<Equipe[]>([]);
  const [atual, setAtual] = useState<number | null>(equipeEscolhida());
  const [aberto, setAberto] = useState(false);
  const caixa = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let vivo = true;
    equipesApi
      .listar()
      .then((r) => {
        if (!vivo) return;
        const ativas = r.equipes.filter((e) => e.ativo);
        setEquipes(ativas);
        // equipe guardada que não existe mais (ou de outro escritório): volta para "todas"
        const guardada = equipeEscolhida();
        if (guardada && !ativas.some((e) => e.id === guardada)) {
          setAtual(null);
          escolherEquipe(null);
        }
      })
      // sem a lista não dá para mostrar qual equipe está filtrando: volta para "todas" em vez de filtrar às cegas
      .catch(() => {
        if (!vivo) return;
        setEquipes([]);
        setAtual(null);
        escolherEquipe(null);
      });
    return () => {
      vivo = false;
    };
  }, []);

  // a equipe pode ser trocada/limpa em outro lugar (ex.: o X do aviso): o seletor acompanha
  useEffect(() => {
    const trocou = () => setAtual(equipeEscolhida());
    window.addEventListener(EVENTO_EQUIPE, trocou);
    return () => window.removeEventListener(EVENTO_EQUIPE, trocou);
  }, []);

  useEffect(() => {
    if (!aberto) return;
    const fechar = (e: MouseEvent) => {
      if (caixa.current && !caixa.current.contains(e.target as Node)) setAberto(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setAberto(false);
    document.addEventListener('mousedown', fechar);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', fechar);
      document.removeEventListener('keydown', esc);
    };
  }, [aberto]);

  if (equipes.length === 0) return null;
  const escolhida = equipes.find((e) => e.id === atual) || null;
  const ordenadas = [...equipes].sort((a, b) => Number(b.minha) - Number(a.minha));

  function escolher(id: number | null) {
    setAtual(id);
    setAberto(false);
    escolherEquipe(id);
  }

  return (
    <>
    <div ref={caixa} className="relative">
      <button
        type="button"
        onClick={() => setAberto((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={aberto}
        className="seletor-equipe inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] font-medium cursor-pointer"
        data-ativo={escolhida ? 'true' : 'false'}
      >
        {escolhida ? (
          <span className="w-2 h-2 rounded-full" style={{ backgroundColor: escolhida.cor }} aria-hidden="true" />
        ) : (
          <Users className="w-3.5 h-3.5 opacity-70" aria-hidden="true" />
        )}
        <span className="max-w-[150px] truncate">{escolhida ? escolhida.nome : 'Todas as equipes'}</span>
        <ChevronDown className="w-3.5 h-3.5 opacity-60" aria-hidden="true" />
      </button>
      {aberto && (
        <div role="listbox" className="seletor-equipe-menu absolute left-0 top-[calc(100%+6px)] z-40 w-[240px] rounded-2xl p-1.5">
          <OpcaoEquipe rotulo="Todas as equipes" nota="o escritório inteiro" ativa={!escolhida} onClick={() => escolher(null)} />
          <div className="my-1 h-px bg-black/[0.06] seletor-equipe-divisor" />
          {ordenadas.map((e) => (
            <OpcaoEquipe
              key={e.id}
              rotulo={e.nome}
              cor={e.cor}
              nota={[e.minha ? 'sua equipe' : null, `${e.processos} ${e.processos === 1 ? 'processo' : 'processos'}`].filter(Boolean).join(' · ')}
              ativa={escolhida?.id === e.id}
              onClick={() => escolher(e.id)}
            />
          ))}
        </div>
      )}
    </div>
    {escolhida && (
      <span
        role="status"
        title="Radar, prazos e processos mostram só esta equipe. Os seletores de processo das outras telas continuam com todos."
        className="hidden md:inline-flex items-center gap-1.5 rounded-full bg-white rito-chip-suave border border-black/[0.06] pl-2.5 pr-1 py-0.5 text-[11px] font-medium text-neutral-500"
      >
        <Filter className="w-3 h-3 opacity-70" aria-hidden="true" />
        <span className="max-w-[180px] truncate">Filtrando por {escolhida.nome}</span>
        <button
          type="button"
          onClick={() => escolher(null)}
          aria-label="Limpar o filtro de equipe"
          title="Limpar o filtro (todas as equipes)"
          className="rounded-full p-1 hover:bg-black/[0.06] cursor-pointer"
        >
          <X className="w-3 h-3" />
        </button>
      </span>
    )}
    </>
  );
}

function OpcaoEquipe({ rotulo, nota, cor, ativa, onClick }: { rotulo: string; nota: string; cor?: string; ativa: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      role="option"
      aria-selected={ativa}
      onClick={onClick}
      className="seletor-equipe-opcao w-full flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-left cursor-pointer"
    >
      <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: cor || 'transparent', boxShadow: cor ? undefined : 'inset 0 0 0 1.5px currentColor' }} aria-hidden="true" />
      <span className="flex-1 min-w-0">
        <span className="block text-[13px] font-medium truncate">{rotulo}</span>
        <span className="block text-[11px] opacity-60 truncate">{nota}</span>
      </span>
      {ativa && <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
    </button>
  );
}

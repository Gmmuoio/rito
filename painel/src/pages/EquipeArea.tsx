// Área "Equipe" do menu: equipes (setores do atendimento), pessoas e acessos, auditoria.
// Antes isso morava dentro das Configurações; agora fica junto, logo acima delas na barra lateral.
import { BadgeCheck, ShieldCheck, UserCog, UsersRound } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Pagina, Topo } from '../ui/kit';
import { PaginaEquipe } from './Equipe';
import { PaginaAuditoria } from './Auditoria';
import { EquipesDoEscritorio } from '../components/EquipesDoEscritorio';
import { CargosDoEscritorio } from '../components/CargosDoEscritorio';
import type { SessaoRito } from '../lib/api';

type SecaoEquipe = 'equipes' | 'equipe' | 'auditoria' | 'cargos';

const CAB: Record<SecaoEquipe, { titulo: string; ajuda: string; icone: ReactNode }> = {
  equipes: { titulo: 'Visão geral', ajuda: 'Setores do atendimento e quem está em cada um.', icone: <UsersRound className="w-4 h-4" /> },
  equipe: { titulo: 'Pessoas e acessos', ajuda: 'Quem trabalha no escritório, papel de cada um e convites.', icone: <UserCog className="w-4 h-4" /> },
  cargos: { titulo: 'Cargos', ajuda: 'O que cada cargo vê e faz em cada tela.', icone: <BadgeCheck className="w-4 h-4" /> },
  auditoria: { titulo: 'Auditoria', ajuda: 'Quem fez o quê e quando, no escritório inteiro.', icone: <ShieldCheck className="w-4 h-4" /> },
};

export function PaginaEquipeArea({ sessao, secao }: { sessao: SessaoRito; secao: SecaoEquipe }) {
  const admin = sessao.permissoes.admin;
  const atual = !admin && secao !== 'equipes' ? 'equipes' : secao;
  const cab = CAB[atual];
  const [alvo, setAlvo] = useState<HTMLDivElement | null>(null);
  const [meio, setMeio] = useState<HTMLDivElement | null>(null);
  return (
    <Pagina>
      <Topo titulo="Equipe" />
      <section className="k-grupo min-w-0">
        <div className="sl-cab k-cab k-cab-com-meio mb-4">
          <span className="sl-cab-icone">{cab.icone}</span>
          <h2 className="sl-cab-titulo">{cab.titulo}</h2>
          <div ref={setMeio} className="k-cab-meio" />
          <div ref={setAlvo} className="k-cab-extra" />
        </div>
        <div className="k-config-corpo">
          {atual === 'equipes' && <EquipesDoEscritorio sessao={sessao} alvoAcoes={alvo} />}
          {atual === 'equipe' && admin && <PaginaEquipe key="e" alvoAcoes={alvo} alvoMeio={meio} />}
          {atual === 'cargos' && admin && <CargosDoEscritorio key="c" alvoAcoes={alvo} />}
          {atual === 'auditoria' && admin && <PaginaAuditoria key="a" alvoAcoes={alvo} alvoMeio={meio} />}
        </div>
      </section>
    </Pagina>
  );
}

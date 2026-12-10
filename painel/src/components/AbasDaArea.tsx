// Telas parecidas juntas numa área do menu, em abas (cada aba abre a tela que já existia).
import type { SecaoDestino } from './RadarInicio';

/** tela → área do menu que a mostra (a área é a tela "líder", que fica no menu) */
export const AREA_DE: Partial<Record<SecaoDestino, SecaoDestino>> = {
  prazos: 'processos',
  intimacoes: 'processos',
  pecas: 'processos',
  peticoes: 'processos',
  jurisprudencia: 'processos',
  documentos: 'clientes',
  contatos: 'clientes',
  campanhas: 'clientes',
  horas: 'financeiro',
  despesas: 'financeiro',
  faturamento: 'financeiro',
  honorarios: 'financeiro',
  jurimetria: 'relatorios',
  equipe: 'equipes',
  auditoria: 'equipes',
  cargos: 'equipes',
  'atendimento-whatsapp': 'whatsapp',
};

/** ordem das abas de cada área */
export const ABAS_DA_AREA: Partial<Record<SecaoDestino, SecaoDestino[]>> = {
};

export const areaDe = (s: SecaoDestino): SecaoDestino => AREA_DE[s] || s;

export function AbasDaArea({ abas, atual, onTrocar }: {
  abas: Array<{ id: SecaoDestino; rotulo: string }>;
  atual: SecaoDestino;
  onTrocar: (s: SecaoDestino) => void;
}) {
  if (abas.length < 2) return null;
  return (
    <nav aria-label="Telas desta área" className="abas-area mb-5 flex flex-wrap gap-1">
      {abas.map((a) => (
        <button
          key={a.id}
          type="button"
          aria-current={a.id === atual ? 'page' : undefined}
          onClick={() => onTrocar(a.id)}
          className="abas-area-item rounded-full px-4 py-2 text-[13px] font-medium cursor-pointer"
        >
          {a.rotulo}
        </button>
      ))}
    </nav>
  );
}

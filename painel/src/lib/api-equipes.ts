// Equipes do escritório (multi-equipe): os setores do atendimento valem para o painel inteiro.
// A equipe escolhida no topo vai no cabeçalho X-Rito-Equipe (ver api() em lib/api.ts).
import { api, CHAVE_EQUIPE } from './api';

export interface MembroDaEquipe {
  id: number;
  nome: string;
  papel: string;
}

export interface Equipe {
  id: number;
  nome: string;
  cor: string;
  descricao: string | null;
  ativo: boolean;
  processos: number;
  prazos_abertos: number;
  conversas_abertas: number;
  minha: boolean;
  membros: MembroDaEquipe[];
}

export const EVENTO_EQUIPE = 'rito:equipe';

export const equipesApi = {
  listar: () => api<{ equipes: Equipe[]; processos_sem_equipe: number }>('/api/equipes'),
  definirMembros: (equipeId: number, usuarios: number[]) =>
    api<{ equipe_id: number; usuarios: number[] }>(`/api/equipes/${equipeId}/membros`, {
      method: 'PUT',
      body: { usuarios },
    }),
  definirDoProcesso: (processoId: number, equipeId: number | null) =>
    api<{ processo_id: number; equipe_id: number | null }>(`/api/processos/${processoId}/equipe`, {
      method: 'PATCH',
      body: { equipe_id: equipeId },
    }),
};

/** Troca a equipe do recorte e avisa a tela (o painel recarrega o conteúdo). */
export function escolherEquipe(id: number | null) {
  try {
    if (id) localStorage.setItem(CHAVE_EQUIPE, String(id));
    else localStorage.removeItem(CHAVE_EQUIPE);
  } catch {
    /* navegador sem armazenamento: fica em "todas" */
  }
  window.dispatchEvent(new CustomEvent(EVENTO_EQUIPE, { detail: id }));
}

import { api } from './api';

/** Análise do processo (GET /api/processos/:id/analise): DataJud + DJEN + prazos, classificados pelas regras do Rito. */
export interface PrazoSugerido {
  dias: number;
  dias_uteis: boolean;
  descricao: string;
  base: string;
}
export interface EventoProcesso {
  origem: 'datajud' | 'djen';
  id: number;
  data: string; // AAAA-MM-DD
  data_hora?: string;
  publicacao?: string | null;
  nome: string;
  codigo?: number | null;
  complementos?: string[];
  grau?: string | null;
  orgao?: string | null;
  resumo?: string;
  link?: string | null;
  relevante: boolean;
  tipo: string | null;
  rotulo: string | null;
  nova: boolean;
  tem_prazo: boolean;
  prazo_sugerido?: PrazoSugerido | null;
  motivo?: string;
}
export interface AnaliseProcesso {
  processo: {
    id: number;
    numero_cnj: string;
    tribunal: string | null;
    classe: string | null;
    orgao_julgador: string | null;
    grau: string | null;
    assuntos: string[];
    data_ajuizamento: string | null;
  };
  situacao: {
    fase: { codigo: string; rotulo: string };
    ultima_movimentacao: string | null;
    dias_sem_movimentacao: number | null;
    monitorado: boolean;
    sincronizando: boolean;
    sincronizado_em: string | null;
    proxima_sincronizacao: string | null;
    falhas_seguidas: number;
    ultimo_erro: string | null;
    encontrado: boolean | null;
  };
  contagem: { andamentos: number; publicacoes: number; relevantes: number; novos: number; prazos_abertos: number };
  pede_atencao: EventoProcesso[];
  alertas: string[];
  prazos: Array<{ id: number; descricao: string; vencimento: string; situacao: 'aberto' | 'cumprido' | 'perdido'; movimentacao_id: number | null; intimacao_id: number | null }>;
  linha_do_tempo: EventoProcesso[];
  resumo: { texto: string; fonte: 'regras' | 'ia'; aviso?: string; provedor?: string };
}

export const analiseApi = {
  obter: (id: number, ia = false) => api<AnaliseProcesso>(`/api/processos/${id}/analise${ia ? '?ia=1' : ''}`),
  marcarMovimentacaoVista: (id: number) => api<{ id: number }>(`/api/movimentacoes/${id}/vista`, { method: 'POST', body: {} }),
  marcarIntimacaoLida: (id: number) => api<unknown>(`/api/intimacoes/${id}/lida`, { method: 'POST', body: {} }),
  prazoDaIntimacao: (id: number) => api<{ prazo: { vencimento: string; descricao: string } }>(`/api/intimacoes/${id}/prazo`, { method: 'POST', body: {} }),
};

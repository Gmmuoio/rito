import { api } from './api';

/** "Cérebro" do processo (GET /api/processos/:id/cerebro): cada ato relevante com o significado, a lei e como o
 * cliente é avisado; precedentes achados pelos assuntos. Fundamentos e precedentes são PISTAS para conferir. */
export interface FundamentoAto {
  referencia: string;
  texto: string | null;
  fonte: string | null;
}
export interface AtoCerebro {
  data: string;
  nome: string;
  tipo: string;
  rotulo: string | null;
  origem: 'datajud' | 'djen';
  significado: string;
  para_o_cliente: string;
  fundamentos: FundamentoAto[];
}
export interface PrecedenteCerebro {
  assunto: string;
  titulo: string;
  tribunal: string | null;
  trecho: string;
  fonte: string | null;
}
export interface CerebroProcesso {
  ramo: 'civel' | 'trabalho' | 'juizado';
  atos: AtoCerebro[];
  precedentes: PrecedenteCerebro[];
  indice_legislacao: string;
  aviso: string;
  ia?: { texto: string | null; fonte: 'ia' | 'regras'; provedor?: string; aviso?: string };
}

/** Aviso automático ao cliente (fila da secretaria, tipo "atualizacao"). */
export interface AvisoCliente {
  id: number;
  situacao: 'revisao' | 'pendente' | 'enviada' | 'cancelada' | 'erro';
  texto: string;
  eventos: Array<{ id: number; data: string; tipo: string }> | null;
  criado_em: string;
  enviada_em: string | null;
  erro: string | null;
  processo_id: number;
  numero_cnj: string;
  cliente_id: number | null;
  cliente_nome: string | null;
}

export type ModoAviso = 'automatico' | 'revisar' | 'desligado';

export const cerebroApi = {
  obter: (processoId: number, ia = false) => api<CerebroProcesso>(`/api/processos/${processoId}/cerebro${ia ? '?ia=1' : ''}`),
  avisos: (situacao?: AvisoCliente['situacao']) => api<{ avisos: AvisoCliente[] }>(`/api/whatsapp/avisos${situacao ? `?situacao=${situacao}` : ''}`),
  aprovar: (id: number, texto?: string) => api<{ ok: boolean }>(`/api/whatsapp/avisos/${id}/aprovar`, { method: 'POST', body: texto ? { texto } : {} }),
  descartar: (id: number) => api<{ ok: boolean }>(`/api/whatsapp/avisos/${id}/descartar`, { method: 'POST', body: {} }),
  config: () => api<{ config: { atualizar_cliente?: { modo: ModoAviso; ia: boolean }; consulta_processos: string } }>('/api/whatsapp/config'),
  definirModo: (modo: ModoAviso) =>
    api<{ config: { atualizar_cliente: { modo: ModoAviso; ia: boolean } } }>('/api/whatsapp/config', { method: 'PATCH', body: { atualizar_cliente: { modo } } }),
};

// Cliente da integração com a Meta (api/src/meta.js): Direct do Instagram, Lead Ads e resultado das campanhas.
import { api } from './api';

export interface ConfigMeta {
  configurado: boolean;
  tem_token: boolean;
  tem_app_secret: boolean;
  pagina_id: string | null;
  pagina_nome: string | null;
  instagram_id: string | null;
  instagram_usuario: string | null;
  conta_anuncios_id: string | null;
  instagram_ligado: boolean;
  leads_ligado: boolean;
  lead_whatsapp: boolean;
  verify_token: string | null;
  webhook_url: string | null;
  url_publica?: boolean;
  leads_buscados_em: string | null;
}

export interface Campanha {
  campanha_id: string | null;
  campanha_nome: string;
  gasto: number | null;
  impressoes: number | null;
  cliques: number | null;
  leads_meta: number | null;
  leads_rito: number;
  clientes: number;
  com_processo: number;
  custo_por_lead: number | null;
  custo_por_cliente: number | null;
}

export const metaApi = {
  ler: () => api<ConfigMeta>('/api/meta'),
  salvar: (dados: Partial<{ token: string; app_secret: string; pagina_id: string; conta_anuncios_id: string; instagram_ligado: boolean; leads_ligado: boolean; lead_whatsapp: boolean }>) =>
    api<ConfigMeta>('/api/meta', { method: 'PUT', body: dados }),
  testar: () => api<{ token: string | null; pagina: string | null; instagram: { id: string; usuario: string } | null; anuncios: string | null; erros: string[] }>(
    '/api/meta/testar', { method: 'POST' },
  ),
  assinar: () => api<{ ok: boolean; aviso: string }>('/api/meta/assinar', { method: 'POST' }),
  buscarLeads: () => api<{ formularios: number; novos: number; ja_tinha: number }>('/api/meta/leads/buscar', { method: 'POST' }),
  campanhas: (dias: number) =>
    api<{ periodo: { desde: string; ate: string; dias: number }; campanhas: Campanha[]; aviso: string | null; total: { gasto: number | null; leads_rito: number; clientes: number; com_processo: number } }>(
      `/api/meta/campanhas?dias=${dias}`,
    ),
};

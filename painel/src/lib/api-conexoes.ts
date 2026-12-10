import { api } from './api';

export type WaProvedorId = 'simulador' | 'baileys' | 'meta' | 'evolution' | 'waha' | 'zapi' | 'uazapi';

export interface WaConexaoStatus {
  provedor: string;
  situacao: 'desconectado' | 'conectando' | 'aguardando_qr' | 'conectado' | string;
  conectado: boolean;
  numero: string | null;
  nome: string | null;
  erro: string | null;
  qr_png: string | null;
  /** QR em texto (gateway que não manda imagem e servidor sem a biblioteca qrcode) */
  qr_texto?: string | null;
  qr_expira_em: string | null;
  aviso?: string;
}

export interface WaProvedorCampo {
  key: string;
  label: string;
  secret: boolean;
  required: boolean;
  placeholder?: string;
  value: string;
  hasSecret: boolean;
  secretHint: string;
}

export interface WaProvedorInfo {
  id: WaProvedorId;
  label: string;
  hint: string;
  official: boolean;
  banRisk: boolean;
  usesQr: boolean;
  configured: boolean;
  fields: WaProvedorCampo[];
}

export interface WaIaConfig {
  provedor: string;
  modelo: string;
  tem_chave?: boolean;
  chave_fim?: string | null;
  aceite_nuvem?: boolean;
}

export interface WaIaProvedorDef {
  nome: string;
  modelo_padrao?: string;
  chave?: boolean;
  nuvem?: boolean;
  gratis?: boolean;
  aviso?: string;
}

export const conexoesApi = {
  obterWhatsapp: () =>
    api<{
      conexao: WaConexaoStatus;
      /** null: o número está ligado pela integração antiga do painel (WHATSAPP_PROVEDOR=painel) */
      provedor_ativo: WaProvedorId | null;
      aviso_servidor?: string;
      provedores: Record<WaProvedorId, WaProvedorInfo>;
      webhook: { url: string; token_fim: string };
      pode_guardar_segredos: boolean;
    }>('/api/conexoes/whatsapp'),
  salvarProvedor: (provedor: WaProvedorId, campos: Record<string, string>) =>
    api<{ ok: boolean; provedor_ativo: WaProvedorId; provedores: Record<WaProvedorId, WaProvedorInfo> }>(
      '/api/conexoes/whatsapp/provedor',
      { method: 'PUT', body: { provedor, campos } },
    ),
  rotacionarWebhook: () =>
    api<{ webhook: { url: string; token_fim: string } }>('/api/conexoes/whatsapp/webhook/rotacionar', {
      method: 'POST',
      body: {},
    }),
  configurarWebhookNoProvedor: () =>
    api<{ ok: boolean; provedor: WaProvedorId }>('/api/conexoes/whatsapp/webhook/configurar', { method: 'POST', body: {} }),
  enviarTeste: (numero: string) =>
    api<{ ok: boolean; simulado: boolean; na_fila: boolean; wa_id: string | null }>('/api/conexoes/whatsapp/testar', {
      method: 'POST',
      body: { numero },
    }),
  iniciarQr: () => api<WaConexaoStatus & { status: string }>('/api/whatsapp/qr/iniciar', { method: 'POST', body: {} }),
  consultarQr: () => api<WaConexaoStatus & { status: string }>('/api/whatsapp/qr/consultar', { method: 'POST', body: {} }),
  desconectar: () => api<WaConexaoStatus>('/api/whatsapp/sair', { method: 'POST', body: {} }),
  statusBasico: () =>
    api<{ conexao: WaConexaoStatus; assistente: { ligado: boolean; ia: string } }>('/api/whatsapp'),
  alternarAssistente: (ia_ligada: boolean) =>
    api<{ assistente: { ligado: boolean } }>('/api/whatsapp', { method: 'PATCH', body: { ia_ligada } }),
  obterIa: () =>
    api<{ ia: WaIaConfig; provedores: Record<string, WaIaProvedorDef>; pode_guardar_chave: boolean }>(
      '/api/whatsapp/ia',
    ),
  salvarIa: (dados: { provedor?: string; modelo?: string; chave?: string; aceite_nuvem?: boolean }) =>
    api<{ ia: WaIaConfig }>('/api/whatsapp/ia', { method: 'PATCH', body: dados }),
  testarIa: () =>
    api<{ ok: boolean; ms?: number; texto?: string | null; confiavel?: boolean; aviso?: string; erro?: string }>(
      '/api/whatsapp/ia/testar',
      { method: 'POST', body: {} },
    ),
};

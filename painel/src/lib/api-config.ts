// Cliente das rotas de configuração: senha, ajustes do Radar, tokens pessoais, webhooks e chaves de integração.
// Formatos conferidos em api/src/auth.js, ajustes.js, webhooks.js e integracao.js.
import { api, type SessaoRito } from './api';

// ---------------------------------------------------------------- conta
export const contaApi = {
  /** POST /api/eu/senha — derruba as outras sessões do usuário */
  trocarSenha: (atual: string, nova: string) =>
    api<{ ok: boolean }>('/api/eu/senha', { method: 'POST', body: { atual, nova } }),
  /** PATCH /api/eu — a própria pessoa muda os dados; e-mail pede senha_atual; escritório só o responsável */
  atualizar: (dados: { nome?: string; email?: string; senha_atual?: string; oab?: string; telefone?: string; foto?: string | null; escritorio?: string }) =>
    api<SessaoRito>('/api/eu', { method: 'PATCH', body: dados }),
};

// ---------------------------------------------------------------- ajustes (GET: todos · PUT: só o dono)
export interface LimitesRadar {
  prazo_dias_media: number;
  mov_horas_critica: number;
  intim_horas_critica: number;
  tarefa_dias_critica: number;
  lead_horas_media: number;
  lead_horas_alta: number;
  lead_horas_critica: number;
  doc_prazo_dias_critica: number;
}

export interface Ajustes {
  limites: LimitesRadar;
  /** feriados locais, AAAA-MM-DD (usados na contagem de prazos) */
  feriados: string[];
}

export const ajustesApi = {
  obter: () => api<Ajustes & { padrao: { limites: LimitesRadar } }>('/api/ajustes'),
  /** PUT /api/ajustes — os limites enviados são mesclados aos atuais; feriados (se enviados) substituem a lista */
  salvar: (dados: { limites?: Partial<LimitesRadar>; feriados?: string[] }) =>
    api<Ajustes>('/api/ajustes', { method: 'PUT', body: dados }),
};

// ---------------------------------------------------------------- tokens de API pessoais (cada um os seus)
export type EscopoToken = 'leitura' | 'escrita';

export interface TokenApi {
  id: number;
  nome: string;
  /** últimos 4 caracteres do segredo */
  fim: string;
  escopo: EscopoToken;
  expira_em: string;
  ultimo_uso: string | null;
  criado_em: string;
  /** máscara: ritopat_<id>_••••<fim> */
  token: string;
}

export const tokensApi = {
  listar: () => api<{ tokens: TokenApi[] }>('/api/tokens'),
  criar: (dados: { nome?: string; escopo?: EscopoToken; dias?: number }) =>
    api<{
      token: string;
      dados: { id: number; nome: string; escopo: EscopoToken; expira_em: string };
      aviso: string;
    }>('/api/tokens', { method: 'POST', body: dados }),
  revogar: (id: number) => api<{ ok: boolean }>(`/api/tokens/${id}`, { method: 'DELETE' }),
};

// ---------------------------------------------------------------- webhooks (só o dono)
export type EventoWebhook =
  | 'processo.movimentacao_nova'
  | 'processo.nao_encontrado'
  | 'intimacao.nova'
  | 'cliente.novo_processo';

export interface Webhook {
  id: number;
  url: string;
  eventos: EventoWebhook[];
  ativo: boolean;
  falhas_seguidas: number;
  ultimo_erro: string | null;
  criado_em: string;
}

export interface EntregaWebhook {
  id: number;
  evento: string;
  situacao: 'pendente' | 'entregue' | 'erro';
  tentativas: number;
  resposta_status: number | null;
  erro: string | null;
  criado_em: string;
  entregue_em: string | null;
  proxima_tentativa: string | null;
}

export type ResultadoEntrega = Pick<EntregaWebhook, 'id' | 'situacao' | 'resposta_status' | 'erro'>;

export const webhooksApi = {
  listar: () => api<{ webhooks: Webhook[]; eventos: EventoWebhook[] }>('/api/webhooks'),
  criar: (dados: { url: string; eventos: EventoWebhook[] }) =>
    api<{ webhook: Webhook; segredo: string; aviso: string }>('/api/webhooks', { method: 'POST', body: dados }),
  atualizar: (id: number, dados: { url?: string; eventos?: EventoWebhook[]; ativo?: boolean }) =>
    api<{ webhook: Webhook }>(`/api/webhooks/${id}`, { method: 'PATCH', body: dados }),
  excluir: (id: number) => api<{ ok: boolean }>(`/api/webhooks/${id}`, { method: 'DELETE' }),
  testar: (id: number) =>
    api<{ entrega: ResultadoEntrega }>(`/api/webhooks/${id}/testar`, { method: 'POST', body: {} }),
  entregas: (id: number) => api<{ entregas: EntregaWebhook[] }>(`/api/webhooks/${id}/entregas`),
  reenviar: (entregaId: number) =>
    api<{ entrega: ResultadoEntrega }>(`/api/webhooks/entregas/${entregaId}/reenviar`, { method: 'POST', body: {} }),
};

// ---------------------------------------------------------------- chaves de integração do painel (só o dono)
export interface Integracao {
  id: number;
  nome: string;
  fim: string;
  criado_em: string;
  ultimo_uso: string | null;
  revogada_em: string | null;
  /** máscara: rito_<id>_••••<fim> */
  chave: string;
}

export const integracoesApi = {
  listar: () => api<{ integracoes: Integracao[] }>('/api/integracoes'),
  criar: (nome?: string) =>
    api<{ integracao: { id: number; nome: string; criado_em: string }; chave: string; aviso: string }>(
      '/api/integracoes',
      { method: 'POST', body: nome ? { nome } : {} },
    ),
  revogar: (id: number) => api<{ ok: boolean }>(`/api/integracoes/${id}`, { method: 'DELETE' }),
};

// ---------------------------------------------------------------- site do escritório (a landing)
export interface DadosSite {
  escritorio?: string; oab?: string; cidade?: string; desde?: string; atendimento?: string;
  whatsapp?: string; telefoneExibicao?: string; email?: string;
  enderecoLinha1?: string; enderecoLinha2?: string; horarioLinha1?: string; horarioLinha2?: string;
  topoTitulo?: string; topoFrase?: string;
  advogadoNome?: string; apresentacao?: string; citacao?: string;
  formacao?: string; especializacao?: string; atendimentoForma?: string;
  duvidas?: Array<{ pergunta: string; resposta: string }>;
}
export interface SlotFotoSite { slot: string; nome: string; dica: string }
export interface Site {
  dados: DadosSite;
  fotos: Record<string, { tamanho: number; versao: number }>;
  slots: SlotFotoSite[];
  conta_id: number;
}
export const siteApi = {
  obter: () => api<Site>('/api/site'),
  salvar: (dados: DadosSite) => api<{ dados: DadosSite }>('/api/site', { method: 'PUT', body: { dados } }),
  trocarFoto: (slot: string, imagem: string) => api<{ fotos: Site['fotos'] }>(`/api/site/fotos/${slot}`, { method: 'PUT', body: { imagem } }),
  tirarFoto: (slot: string) => api<{ fotos: Site['fotos'] }>(`/api/site/fotos/${slot}`, { method: 'DELETE', body: {} }),
};

// Assistente de atendimento de novos contatos (api/src/triagem.js e api/src/rotas-triagem.js).
import { api } from './api';

export type EtapaFunil = 'novo' | 'triagem' | 'qualificado' | 'reuniao' | 'equipe' | 'cliente' | 'perdido';
export type Temperatura = 'quente' | 'morno' | 'frio';

export interface PerguntaTriagem { id: string; texto: string }
export interface AreaTriagem {
  id: string;
  nome: string;
  palavras: string[];
  perguntas: PerguntaTriagem[];
  documentos: string[];
  quentes: string[];
  responsavel_id: number | null;
}
export interface ConfigTriagem {
  ativo: boolean;
  nome: string;
  apresentacao: string;
  tom: 'acolhedor' | 'formal';
  usar_ia: boolean;
  ia_escreve: boolean;
  info: { endereco: string; horario: string; areas: string; documentos: string; site: string; outras: Array<{ pergunta: string; resposta: string }> };
  areas: AreaTriagem[];
  urgencia: string[];
  agenda: { dias: number[]; inicio: string; fim: string; duracao_min: number; antecedencia_horas: number; opcoes: number; modalidade: 'online' | 'presencial' | 'telefone'; local: string };
}
export interface LeadFunil {
  id: number;
  nome: string | null;
  telefone: string | null;
  origem: string;
  funil: EtapaFunil;
  area: string | null;
  urgente: boolean;
  resumo: string | null;
  criado_em: string;
  ultima_entrada_em: string;
  temperatura: Temperatura | null;
  temperatura_motivos: Array<{ pontos: number; motivo: string }> | null;
  documentos_recebidos: number;
  conversa_id: number | null;
  responsavel_nome: string | null;
  reuniao_em: string | null;
  compromisso_id: number | null;
}
export interface PainelTriagem {
  config: ConfigTriagem;
  podeEditar: boolean;
  ia: { provedor: string; nome: string; nuvem: boolean; aceite_nuvem: boolean };
  equipe: Array<{ id: number; nome: string }>;
  contagem: Record<EtapaFunil, number>;
  metricas: { conversas_30d: number; reunioes_30d: number; urgentes_30d: number };
  temperaturas: Record<Temperatura, number>;
  leads: LeadFunil[];
}
/** estado da conversa de teste: o servidor devolve e a tela manda de volta (nada é gravado) */
export type EstadoTriagem = Record<string, unknown> & { etapa?: string };
export interface Entendido {
  intencao: string;
  urgente: boolean;
  area: string | null;
  fatos: string[];
  fatos_ia: string[];
  respostas: Array<{ pergunta: string; valor: string; origem: 'regra' | 'ia' | 'resposta' | 'relato' }>;
}
export interface PassoTriagem {
  estado: EstadoTriagem;
  mensagens: string[];
  acoes: { equipe?: { motivo: string; urgente: boolean }; reuniao?: { inicio: string; area: string }; funil?: EtapaFunil; resumo?: string; nome?: string };
  escrita_por: 'ia' | 'roteiro';
  ia_ligada: boolean;
  temperatura: { temperatura: Temperatura; pontos: number; motivos: Array<{ pontos: number; motivo: string }> };
  entendeu: Entendido | null;
}

/** conversa que o assistente conduz (ou conduziu nos últimos 30 dias) */
export interface ConversaAssistente {
  id: number;
  nome: string | null;
  nome_informado: string | null;
  numero: string | null;
  com_assistente: boolean;
  nao_lidas: number;
  ia_pausada: boolean;
  responsavel_nome: string | null;
  numero_nome: string | null;
  etapa: 'inicio' | 'conversa' | 'documentos' | 'agendar' | 'concluida' | 'equipe';
  area_nome: string | null;
  urgente: boolean;
  motivo_equipe: string | null;
  lead_id: number | null;
  temperatura: Temperatura | null;
  funil: EtapaFunil | null;
  ultima_mensagem: string | null;
  ultima_direcao: 'entrada' | 'saida' | null;
  ultima_em: string | null;
}

export const triagemApi = {
  conversas: () => api<{ conversas: ConversaAssistente[] }>('/api/whatsapp/assistente/conversas'),
  painel: () => api<PainelTriagem>('/api/whatsapp/assistente'),
  salvar: (config: ConfigTriagem) => api<{ config: ConfigTriagem }>('/api/whatsapp/assistente', { method: 'PUT', body: config }),
  simular: (texto: string, estado: EstadoTriagem, config: ConfigTriagem, nomeContato: string, midia?: 'imagem' | 'documento') =>
    api<PassoTriagem>('/api/whatsapp/assistente/simular', { method: 'POST', body: { texto, estado, config, nome_contato: nomeContato, midia } }),
  moverFunil: (id: number, funil: EtapaFunil) => api<{ lead: { id: number; funil: EtapaFunil } }>(`/api/leads/${id}/funil`, { method: 'POST', body: { funil } }),
};

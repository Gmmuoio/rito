// Cliente tipado das rotas de processo que ainda não estavam no painel:
// capa e envolvidos (api/src/rotas-consultas.js + processo-dados.js), clientes do processo, edição/arquivamento,
// importação em lote, compartilhamento e situação do monitoramento (api/src/rotas-processos.js),
// resumo para o cliente e aviso pelo WhatsApp (api/src/rotas-whatsapp.js + resumo.js).
import { api, type ProcessoResumo } from './api';

export type Polo = 'ativo' | 'passivo' | 'terceiro';

export interface CapaProcesso {
  numero_cnj: string;
  tribunal: string | null;
  segmento: string | null;
  classe: { codigo: number | null; nome: string } | null;
  assuntos: Array<{ codigo: number | null; nome: string }>;
  orgao_julgador: string | null;
  grau: string | null;
  instancias: string[];
  sistema: string | null;
  formato: string | null;
  data_ajuizamento: string | null;
  segredo_justica: boolean;
  situacao: 'ativo' | 'arquivado' | 'desconhecida';
  movimentacoes: { quantidade: number; ultima_em: string | null };
  publicacoes_djen: { quantidade: number; ultima_em: string | null };
  fontes: string[];
  nao_disponivel: string[];
}

export interface EnvolvidosProcesso {
  partes: Array<{ nome: string; polo: string | null; publicacoes: number; ultima_em: string | null }>;
  advogados: Array<{ nome: string | null; oab: string | null; publicacoes: number; ultima_em: string | null }>;
  fonte: string;
  aviso: string | null;
}

export interface ClienteDoProcesso {
  id: number;
  nome: string;
  polo: Polo;
  whatsapp_consulta: boolean;
  whatsapp_autorizado: boolean;
}

export interface ResumoCliente {
  texto: string;
  fonte: 'ia' | 'modelo' | string;
  sigilo: boolean;
  clientes: Array<{ id: number; nome: string; pode_enviar: boolean; motivo: string | null }>;
  aviso: string;
}

export interface AcessoProcesso {
  id: number;
  nome: string;
  papel: 'dono' | 'advogado' | 'estagiario' | 'secretaria';
  motivo: 'responsavel' | 'todos' | 'compartilhado' | 'selecao' | string | null;
  concedido_por: number | null;
  concedido_por_nome: string | null;
  criado_em: string | null;
  mensagem: string | null;
}

export interface ResultadoImportacao {
  cadastrados: Array<{ numero: string; id: number; monitorado: boolean }>;
  repetidos: Array<{ numero: string; id: number }>;
  invalidos: Array<{ numero: string; erro: string }>;
}

export interface SituacaoMonitoramento {
  escritorio: {
    monitorados: number | string;
    nao_encontrados: number | string;
    com_falha: number | string;
    na_fila: number | string;
    sem_datajud: number | string;
    ultima_sincronizacao: string | null;
  };
  falhas: Array<{
    id: number;
    numero_cnj: string;
    falhas_seguidas: number;
    ultimo_erro: string | null;
    proxima_sincronizacao: string | null;
  }>;
  rotina: { ultima_rodada: string | null; proxima_rodada: string | null; rodando: boolean };
}

// DELETE sem corpo é recusado pela API ("Envie os dados como JSON"): sempre manda {}.
const json = (method: 'POST' | 'PATCH' | 'DELETE', body: unknown = {}) => ({ method, body });

export const processosExtraApi = {
  /** exigirJuridico */
  capa: (id: number) => api<{ capa: CapaProcesso }>(`/api/processos/${id}/capa`),
  /** exigirJuridico */
  envolvidos: (id: number) => api<EnvolvidosProcesso>(`/api/processos/${id}/envolvidos`),

  /** sem guarda; com whatsapp_consulta → exigirAdvogado */
  vincularCliente: (id: number, dados: { cliente_id: number; polo?: Polo; whatsapp_consulta?: boolean }) =>
    api<{ clientes: ClienteDoProcesso[] }>(`/api/processos/${id}/clientes`, json('POST', dados)),
  /** exigirAdvogado */
  atualizarCliente: (id: number, clienteId: number, dados: { whatsapp_consulta?: boolean; polo?: Polo }) =>
    api<{ clientes: ClienteDoProcesso[] }>(`/api/processos/${id}/clientes/${clienteId}`, json('PATCH', dados)),
  /** sem guarda na API */
  desvincularCliente: (id: number, clienteId: number) =>
    api<{ ok: boolean }>(`/api/processos/${id}/clientes/${clienteId}`, json('DELETE')),

  /** exigirAdvogado */
  editar: (id: number, dados: { anotacoes?: string | null; responsavel_id?: number; monitorar?: boolean }) =>
    api<{ processo: ProcessoResumo }>(`/api/processos/${id}`, json('PATCH', dados)),
  /** exigirAdvogado — arquiva (para de monitorar, guarda o histórico) */
  arquivar: (id: number) => api<{ ok: boolean; arquivado: boolean }>(`/api/processos/${id}`, json('DELETE')),

  /** exigirAdvogado */
  importar: (numeros: string[]) =>
    api<ResultadoImportacao>('/api/processos/importar', json('POST', { numeros })),

  /** exigirAdvogado */
  resumoCliente: (id: number) => api<ResumoCliente>(`/api/processos/${id}/resumo-cliente`, json('POST')),
  /** exigirAdvogado; 409 se o cliente não autorizou o WhatsApp */
  avisarCliente: (id: number, clienteId: number, texto: string) =>
    api<{ mensagem: unknown; conversa_id: number }>(
      `/api/processos/${id}/avisar-cliente`,
      json('POST', { cliente_id: clienteId, texto }),
    ),

  /** exigirJuridico */
  acessos: (id: number) => api<{ acessos: AcessoProcesso[] }>(`/api/processos/${id}/acessos`),
  /** exigirAdvogado; só para dono/advogado ativo, não para si mesmo */
  compartilhar: (id: number, usuarioId: number, mensagem?: string) =>
    api<{ compartilhado: unknown }>(
      `/api/processos/${id}/compartilhar`,
      json('POST', { usuario_id: usuarioId, mensagem: mensagem || undefined }),
    ),
  /** exigirAdvogado; quem compartilhou, quem recebeu ou o dono */
  descompartilhar: (id: number, usuarioId: number) =>
    api<{ ok: boolean }>(`/api/processos/${id}/compartilhar/${usuarioId}`, json('DELETE')),

  /** exigirJuridico */
  monitoramento: () => api<SituacaoMonitoramento>('/api/monitoramento'),
};

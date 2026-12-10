import { api } from './api';

export interface WaSetor {
  id: number;
  nome: string;
  cor: string;
  descricao: string | null;
  ordem: number;
  ativo: boolean;
  abertas?: number;
}

export interface WaConexaoResumo {
  provedor: string;
  situacao: string;
  conectado: boolean;
  numero: string | null;
  nome: string | null;
}

export interface WaConversaInbox {
  id: number;
  jid: string;
  /** Direct do Instagram entra na mesma caixa (jid "ig:<id>", sem telefone) */
  canal?: 'whatsapp' | 'instagram';
  numero: string | null;
  nome: string | null;
  cliente_id: number | null;
  cliente_nome: string | null;
  whatsapp_autorizado?: boolean;
  lead_id: number | null;
  ia_pausada: boolean;
  /** o assistente de atendimento está conduzindo (fora das filas da equipe) */
  com_assistente?: boolean;
  aguardando_equipe_desde: string | null;
  ultima_entrada_em: string | null;
  ultima_saida_em: string | null;
  status: 'aberta' | 'resolvida';
  resolvida_em: string | null;
  setor_id: number | null;
  setor_nome: string | null;
  numero_id?: number | null;
  numero_nome?: string | null;
  numero_cor?: string | null;
  setor_cor: string | null;
  responsavel_id: number | null;
  responsavel_nome: string | null;
  nao_lidas: number;
  ultima_mensagem: string | null;
  ultimo_autor: string | null;
  vez: 'escritorio' | 'cliente' | null;
  notas_qtd?: number;
}

export interface WaMensagem {
  id: number;
  conversa_id: number;
  direcao: 'entrada' | 'saida';
  autor: 'contato' | 'ia' | 'modelo' | 'equipe' | 'sistema';
  usuario_id: number | null;
  usuario_nome?: string | null;
  texto: string;
  erro: string | null;
  criado_em: string;
  /** áudio, imagem, vídeo ou documento enviado na mensagem (o texto é a legenda ou "[áudio]"...) */
  midia?: WaMidia | null;
}

export interface WaMidia {
  id: number;
  tipo: 'imagem' | 'audio' | 'video' | 'documento';
  mime: string;
  nome: string;
  tamanho: number;
  voz: boolean;
}

export interface WaNotaInterna {
  id: number;
  conversa_id: number;
  usuario_id: number | null;
  usuario_nome?: string | null;
  texto: string;
  criado_em: string;
}

/** Resposta rápida: do escritório (todos usam, só o responsável edita) ou pessoal (só quem criou vê). */
export interface WaRespostaRapida {
  id: number;
  usuario_id: number | null;
  do_escritorio: boolean;
  titulo: string;
  texto: string;
  categoria: string | null;
  /** sem a barra: digitado como /atalho na caixa de mensagem */
  atalho: string | null;
  usos: number;
  ultimo_uso_em: string | null;
}

export type WaRespostaDados = { titulo: string; texto: string; categoria?: string | null; atalho?: string | null; do_escritorio?: boolean };

/** Detalhe do contato (clicar no nome): cliente e processos em correlação. */
export interface ProcessoDoContato {
  id: number;
  numero_cnj: string;
  tribunal: string | null;
  classe: string | null;
  orgao_julgador: string | null;
  nivel_sigilo: number | null;
  arquivado_em: string | null;
  /** vinculado = ligado ao cliente; documento = CPF/CNPJ do cliente nas partes; nome = nome completo nas partes (pode ser homônimo) */
  correlacao: 'vinculado' | 'documento' | 'nome';
  polo?: string | null;
  polo_mni?: string | null;
  whatsapp_consulta?: boolean;
  ultima_movimentacao: { data: string; nome: string } | null;
  prazos_abertos: number;
  proximo_prazo: string | null;
  intimacoes_novas: number;
}
export interface DetalheContato {
  contato: { nome: string | null; numero: string | null; desde: string; mensagens: number };
  cliente: {
    id: number; nome: string; tipo_pessoa: string; cpf_cnpj: string | null; telefone: string | null; email: string | null;
    endereco: string | null; observacoes: string | null; whatsapp_autorizado: boolean; ativo: boolean; criado_em: string;
  } | null;
  lead: { id: number; nome: string | null; situacao: string; origem: string; mensagem: string | null; criado_em: string } | null;
  mesmo_telefone: Array<{ id: number; nome: string }>;
  processos: ProcessoDoContato[];
  compromissos: Array<{ id: number; tipo: string; titulo: string | null; inicio: string; local: string | null; situacao: string; processo_id: number | null }>;
  ve_processos: boolean;
}

export const atendimentoWhatsappApi = {
  contato: (conversaId: number) => api<DetalheContato>(`/api/whatsapp/inbox/${conversaId}/contato`),
  /** liga processos achados por correlação ao cliente (POST /api/clientes/:id/processos) */
  vincularProcessos: (clienteId: number, processoIds: number[]) =>
    api<unknown>(`/api/clientes/${clienteId}/processos`, { method: 'POST', body: { processo_ids: processoIds } }),
  /** libera (ou não) a consulta do processo pelo WhatsApp para o cliente */
  liberarConsulta: (processoId: number, clienteId: number, liberar: boolean) =>
    api<unknown>(`/api/processos/${processoId}/clientes/${clienteId}`, { method: 'PATCH', body: { whatsapp_consulta: liberar } }),
  respostas: () => api<{ respostas: WaRespostaRapida[]; pode_editar_escritorio: boolean }>('/api/whatsapp/respostas'),
  criarResposta: (dados: WaRespostaDados) =>
    api<{ resposta: WaRespostaRapida }>('/api/whatsapp/respostas', { method: 'POST', body: dados }),
  editarResposta: (id: number, dados: Partial<WaRespostaDados>) =>
    api<{ resposta: WaRespostaRapida }>(`/api/whatsapp/respostas/${id}`, { method: 'PATCH', body: dados }),
  apagarResposta: (id: number) => api<{ ok: boolean }>(`/api/whatsapp/respostas/${id}`, { method: 'DELETE', body: {} }),
  /** texto com {nome}, {cliente}, {atendente} e {escritorio} preenchidos para a conversa */
  usarResposta: (id: number, conversaId: number | null) =>
    api<{ texto: string }>(`/api/whatsapp/respostas/${id}/usar`, { method: 'POST', body: { conversa_id: conversaId } }),
  puxar: (id: number) => api<{ conversa: WaConversaInbox }>(`/api/whatsapp/inbox/${id}/puxar`, { method: 'POST', body: {} }),
  soltar: (id: number) => api<{ conversa: WaConversaInbox }>(`/api/whatsapp/inbox/${id}/soltar`, { method: 'POST', body: {} }),
  assinatura: (assinar_equipe: boolean) =>
    api<{ assinar_equipe: boolean }>('/api/whatsapp/equipe', { method: 'PATCH', body: { assinar_equipe } }),
  inbox: () =>
    api<{
      conversas: WaConversaInbox[];
      contadores: { abertas: number; aguardando: number; minhas: number; resolvidas: number; assistente?: number };
      setores: WaSetor[];
      equipe: Array<{ id: number; nome: string; papel: string }>;
      conexao: WaConexaoResumo;
      ia_ligada: boolean;
      assinar_equipe: boolean;
      eu: { id: number; nome: string; dono: boolean };
    }>('/api/whatsapp/inbox'),
  detalhe: (id: number) =>
    api<{
      conversa: WaConversaInbox & { cliente_email?: string | null; cliente_telefone?: string | null };
      mensagens: WaMensagem[];
      notas: WaNotaInterna[];
      processos: Array<{ id: number; numero_cnj: string; classe: string | null; tribunal: string | null }>;
    }>(`/api/whatsapp/inbox/${id}`),
  atualizarConversa: (
    id: number,
    dados: {
      status?: 'aberta' | 'resolvida';
      setor_id?: number | null;
      responsavel_id?: number | null;
      cliente_id?: number | null;
      ia_pausada?: boolean;
    },
  ) => api<{ conversa: WaConversaInbox }>(`/api/whatsapp/inbox/${id}`, { method: 'PATCH', body: dados }),
  /** arquivo em base64; legenda vai assinada; voz = áudio gravado na hora (vira mensagem de voz) */
  enviarMidia: (id: number, dados: { arquivo_base64: string; nome: string; legenda?: string; voz?: boolean }) =>
    api<{ mensagem: WaMensagem }>(`/api/whatsapp/conversas/${id}/midia`, { method: 'POST', body: dados }),
  responder: (id: number, texto: string) =>
    api<{ mensagem: WaMensagem; saiu_do_radar: boolean }>(`/api/whatsapp/conversas/${id}/responder`, {
      method: 'POST',
      body: { texto },
    }),
  alternarIaConversa: (id: number, ligado: boolean) =>
    api<{ conversa: { id: number; ia_pausada: boolean } }>(`/api/whatsapp/conversas/${id}/assistente`, {
      method: 'POST',
      body: { ligado },
    }),
  adicionarNota: (id: number, texto: string) =>
    api<{ nota: WaNotaInterna }>(`/api/whatsapp/inbox/${id}/notas`, { method: 'POST', body: { texto } }),
  simular: (dados: { numero?: string; nome?: string; texto: string; numero_id?: number }) =>
    api<{
      conversa: WaConversaInbox | null;
      resposta: WaMensagem | null;
      passos: Array<{ tipo: 'entrou' | 'setor' | 'ia' | 'equipe'; texto: string }>;
    }>('/api/whatsapp/inbox/simular', { method: 'POST', body: dados }),
  resumoProcesso: (processoId: number) =>
    api<{ texto: string; aviso: string; sigilo: boolean }>(`/api/processos/${processoId}/resumo-cliente`, {
      method: 'POST',
      body: {},
    }),
  criarSetor: (dados: { nome: string; cor: string; descricao?: string }) =>
    api<{ setor: WaSetor }>('/api/whatsapp/setores', { method: 'POST', body: dados }),
};

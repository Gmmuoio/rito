export type Papel = 'dono' | 'advogado' | 'estagiario' | 'secretaria';

export interface SessaoRito {
  usuario: {
    id: number;
    nome: string;
    email: string;
    papel: Papel;
    papel_rotulo: string;
    oab: string | null;
  };
  conta: {
    id: number;
    nome: string;
  };
  permissoes: {
    juridico: boolean;
    advogado: boolean;
    admin: boolean;
    processos: 'todos' | 'selecionados';
    faturamento?: Array<'aprovar_horas' | 'aprovar_horas_todos' | 'faturar' | 'gerir_cobranca'>;
  };
}

export interface ItemRadar {
  id: string;
  tipo: string;
  urgencia: 'critica' | 'alta' | 'media' | 'baixa';
  motivo?: string;
  quando?: string | null;
  titulo: string;
  resumo?: string | null;
  origem?: string;
  acoes?: string[];
  cliente?: { id: number; nome: string } | string | null;
  processo?: { id: number | null; numero_cnj: string } | string | null;
  responsavel?: { id: number; nome: string } | string | null;
}

export interface RespostaRadar {
  gerado_em?: string;
  hoje?: string;
  de?: 'eu' | 'todos';
  dias?: number;
  contagem?: Record<'critica' | 'alta' | 'media' | 'baixa', number>;
  por_tipo?: Record<string, number>;
  itens: ItemRadar[];
}

export interface Cliente {
  id: number;
  nome: string;
  tipo_pessoa: 'PF' | 'PJ';
  cpf_cnpj: string | null;
  telefone: string | null;
  email: string | null;
  endereco?: string | null;
  observacoes?: string | null;
  responsavel_id: number | null;
  ativo: boolean;
  whatsapp_autorizado?: boolean;
  criado_em?: string;
}

export interface FichaCliente {
  cliente: Cliente;
  processos: Array<{
    id: number;
    numero_cnj: string;
    tribunal: string | null;
    polo: string;
    arquivado: boolean;
  }>;
  documentos_pendentes: Array<{
    id: number;
    descricao: string;
    ate: string | null;
    situacao: string;
    pedido_em: string;
  }>;
  tarefas: Array<{
    id: number;
    titulo: string;
    vencimento: string | null;
    situacao: string;
  }>;
}

export interface Lead {
  id: number;
  nome: string | null;
  telefone: string | null;
  email: string | null;
  mensagem: string | null;
  origem: 'site' | 'whatsapp' | 'indicacao' | 'outro';
  situacao: 'novo' | 'em_atendimento' | 'virou_cliente' | 'arquivado';
  responsavel_id: number | null;
  responsavel_nome?: string | null;
  cliente_id?: number | null;
  ultima_entrada_em: string;
  ultima_resposta_em?: string | null;
}

export interface ProcessoResumo {
  id: number;
  numero_cnj: string;
  tribunal: string | null;
  segmento: string | null;
  clientes: Array<{
    id: number;
    nome: string;
    polo: string;
    whatsapp_consulta?: boolean;
  }>;
  responsavel: { id: number; nome: string } | null;
  arquivado: boolean;
  classe?: string | null;
  assuntos?: string[] | null;
  orgao_julgador?: string | null;
  grau?: string | null;
  data_ajuizamento?: string | null;
  nivel_sigilo?: number | null;
  anotacoes?: string | null;
  monitoramento?: {
    ligado: boolean;
    sincronizando: boolean;
    encontrado: boolean | null;
    sincronizado_em: string | null;
    aviso: string | null;
  };
  movimentacoes_novas?: number | string;
  intimacoes_novas?: number | string;
  prazos_abertos?: number | string;
}

export interface Movimentacao {
  id: number;
  grau: string | null;
  data_hora: string;
  codigo: number | null;
  nome: string;
  complementos: unknown;
  orgao: string | null;
  relevante: boolean;
  nova: boolean;
  tipo?: string;
  tem_prazo?: boolean;
  prazo_sugerido?: {
    dias: number;
    dias_uteis: boolean;
    descricao: string;
    base?: string;
  } | null;
}

export interface Prazo {
  id: number;
  processo_id: number | null;
  cliente_id: number | null;
  descricao: string;
  inicio: string | null;
  dias: number | null;
  dias_uteis: boolean;
  vencimento: string;
  situacao: 'aberto' | 'cumprido' | 'perdido';
  responsavel_id: number | null;
  numero_cnj?: string | null;
  cliente_nome?: string | null;
  responsavel_nome?: string | null;
  cumprido_em?: string | null;
}

export interface HistoricoPrazo {
  vencimento_antes: string;
  vencimento_depois: string;
  motivo: string;
  em: string;
  usuario: string | null;
}

export interface DocumentoPendente {
  id: number;
  cliente_id: number;
  cliente_nome: string;
  processo_id: number | null;
  numero_cnj: string | null;
  descricao: string;
  ate: string | null;
  situacao: 'pendente' | 'recebido' | 'cancelado';
  pedido_em: string;
  vezes_cobrado?: number;
}

export interface MembroEquipe {
  id: number;
  nome: string;
  email: string;
  papel: Papel;
  papel_rotulo: string;
  oab: string | null;
  ativo: boolean;
  ultimo_acesso: string | null;
  acesso_processos: 'todos' | 'selecionados';
  processos_liberados: number;
}

export interface Honorario {
  id: number;
  cliente_id: number;
  cliente_nome: string | null;
  processo_id: number | null;
  numero_cnj: string | null;
  descricao: string;
  modalidade: 'fixo' | 'parcelado' | 'exito' | 'fatura';
  valor_total_centavos: number;
  recebido_centavos: number;
  em_aberto_centavos: number;
  parcelas: number;
  pagamentos_qtd: number;
  percentual_exito: number | null;
  vencimento: string | null;
  situacao: 'aberto' | 'quitado' | 'cancelado';
  atrasado: boolean;
  observacoes: string | null;
  criado_em: string;
}

export interface ResumoHonorarios {
  combinado_centavos: number;
  recebido_centavos: number;
  em_aberto_centavos: number;
  atrasado_centavos: number;
  percentual_recebido: number;
}

export interface DocumentoArquivo {
  id: number;
  cliente_id: number | null;
  cliente_nome?: string | null;
  processo_id: number | null;
  numero_cnj?: string | null;
  documento_pai_id: number | null;
  titulo: string;
  nome_arquivo: string;
  mime: string;
  tamanho_bytes: number;
  sha256: string;
  assinado: boolean;
  observacoes: string | null;
  criado_em: string;
  criado_por_nome?: string | null;
}

export interface RegistroAuditoria {
  id: number;
  usuario_id: number | null;
  usuario_nome: string | null;
  acao: string;
  entidade: string;
  entidade_id: string | null;
  antes: Record<string, unknown> | null;
  depois: Record<string, unknown> | null;
  ip: string | null;
  criado_em: string;
}

export class ErroApi extends Error {
  status: number;

  constructor(mensagem: string, status: number) {
    super(mensagem);
    this.name = 'ErroApi';
    this.status = status;
  }
}

export async function api<T>(
  caminho: string,
  opcoes: Omit<RequestInit, 'body'> & { body?: unknown } = {},
): Promise<T> {
  const { body, headers, ...resto } = opcoes;
  const cabecalhos = new Headers(headers);
  if (body !== undefined && !cabecalhos.has('Content-Type')) {
    cabecalhos.set('Content-Type', 'application/json');
  }

  let resposta: Response;
  try {
    resposta = await fetch(caminho, {
      ...resto,
      credentials: 'include',
      headers: cabecalhos,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ErroApi(
      'Não foi possível conectar na API do Rito. Verifique se `api/` está rodando em http://127.0.0.1:3000.',
      0,
    );
  }

  const dados = await resposta.json().catch(() => null);
  if (!resposta.ok) {
    const mensagem =
      dados && typeof dados === 'object' && 'erro' in dados && typeof dados.erro === 'string'
        ? dados.erro
        : `Erro inesperado (HTTP ${resposta.status}).`;
    throw new ErroApi(mensagem, resposta.status);
  }

  return dados as T;
}

export const authApi = {
  eu: () => api<SessaoRito>('/api/eu'),
  entrar: (email: string, senha: string) =>
    api<SessaoRito>('/api/auth/entrar', { method: 'POST', body: { email, senha } }),
  cadastro: (dados: {
    escritorio: string;
    nome: string;
    email: string;
    senha: string;
    oab?: string;
  }) => api<SessaoRito>('/api/auth/cadastro', { method: 'POST', body: dados }),
  sair: () => api<{ ok: boolean }>('/api/auth/sair', { method: 'POST', body: {} }),
};

export const radarApi = {
  listar: (de: 'eu' | 'todos' = 'todos', dias = 14) =>
    api<RespostaRadar>(`/api/radar?de=${de}&dias=${dias}`),
  resumo: () =>
    api<{
      contagem: Record<'critica' | 'alta' | 'media' | 'baixa', number>;
      por_tipo: Record<string, number>;
      total: number;
    }>('/api/radar/resumo?de=todos'),
};

export const clientesApi = {
  listar: (
    busca = '',
    situacao: 'ativos' | 'inativos' | 'todos' | boolean = 'ativos',
    limite?: number,
  ) => {
    const q = new URLSearchParams();
    if (busca.trim()) q.set('busca', busca.trim());
    if (typeof situacao === 'boolean') {
      if (situacao) q.set('inativos', '1');
    } else if (situacao !== 'ativos') {
      q.set('situacao', situacao);
    }
    if (limite !== undefined) q.set('limite', String(limite));
    const qs = q.toString();
    return api<{ clientes: Cliente[] }>(`/api/clientes${qs ? `?${qs}` : ''}`);
  },
  criar: (dados: {
    nome: string;
    tipo_pessoa: 'PF' | 'PJ';
    cpf_cnpj?: string;
    telefone?: string;
    email?: string;
    endereco?: string;
    observacoes?: string;
    whatsapp_autorizado?: boolean;
  }) => api<{ cliente: Cliente }>('/api/clientes', { method: 'POST', body: dados }),
  ficha: (id: number) => api<FichaCliente>(`/api/clientes/${id}`),
  atualizar: (id: number, dados: Partial<Cliente>) =>
    api<{ cliente: Cliente }>(`/api/clientes/${id}`, { method: 'PATCH', body: dados }),
};

export const leadsApi = {
  listar: (situacao = 'abertos') =>
    api<{ leads: Lead[] }>(`/api/leads?situacao=${encodeURIComponent(situacao)}`),
  criar: (dados: { nome?: string; telefone?: string; email?: string; mensagem?: string; origem?: string }) =>
    api<{ lead: Lead }>('/api/leads', { method: 'POST', body: dados }),
  assumir: (id: number) => api<{ lead: Lead }>(`/api/leads/${id}/assumir`, { method: 'POST', body: {} }),
  respondido: (id: number) =>
    api<{ lead: Lead }>(`/api/leads/${id}/respondido`, { method: 'POST', body: {} }),
  arquivar: (id: number) =>
    api<{ id: number }>(`/api/leads/${id}/arquivar`, { method: 'POST', body: {} }),
  virarCliente: (id: number, nome?: string) =>
    api<{ cliente: Cliente }>(`/api/leads/${id}/cliente`, {
      method: 'POST',
      body: nome ? { nome } : {},
    }),
};

export const processosApi = {
  listar: (busca = '') =>
    api<{ processos: ProcessoResumo[] }>(
      `/api/processos${busca.trim() ? `?busca=${encodeURIComponent(busca.trim())}` : ''}`,
    ),
  criar: (dados: {
    numero_cnj: string;
    cliente_ids?: number[];
    polo?: 'ativo' | 'passivo' | 'terceiro';
    anotacoes?: string;
  }) =>
    api<{ processo: ProcessoResumo; aviso: string | null }>('/api/processos', {
      method: 'POST',
      body: dados,
    }),
  detalhe: (id: number) =>
    api<{
      processo: ProcessoResumo;
      prazos?: Prazo[];
      movimentacoes?: Movimentacao[];
    }>(`/api/processos/${id}`),
  atualizar: (id: number, dados: { anotacoes?: string; monitorar?: boolean }) =>
    api<{ processo: ProcessoResumo }>(`/api/processos/${id}`, { method: 'PATCH', body: dados }),
  sincronizar: (id: number) =>
    api<{ em_andamento: boolean; mensagem: string }>(`/api/processos/${id}/sincronizar`, {
      method: 'POST',
      body: {},
    }),
  movimentacoes: (id: number) =>
    api<{ movimentacoes: Movimentacao[] }>(`/api/processos/${id}/movimentacoes`),
  marcarVistas: (id: number) =>
    api<{ marcadas: number }>(`/api/processos/${id}/movimentacoes/vistas`, {
      method: 'POST',
      body: {},
    }),
  criarPrazoDaMovimentacao: (movId: number) =>
    api<{ prazo: Prazo; observacao: string }>(`/api/movimentacoes/${movId}/prazo`, {
      method: 'POST',
      body: {},
    }),
};

export const prazosApi = {
  listar: (
    situacao: 'aberto' | 'cumprido' | 'perdido' | 'todos' = 'todos',
    clienteId?: number,
  ) => {
    const q = new URLSearchParams({ situacao });
    if (clienteId !== undefined) q.set('cliente', String(clienteId));
    return api<{ prazos: Prazo[] }>(`/api/prazos?${q.toString()}`);
  },
  calcular: (dados: { inicio: string; dias: number; dias_uteis: boolean }) =>
    api<{
      vencimento: string;
      nao_contados: Array<{ data: string; motivo: string }>;
      observacao: string;
    }>('/api/prazos/calcular', { method: 'POST', body: dados }),
  criar: (dados: {
    descricao: string;
    processo_id?: number;
    cliente_id?: number;
    vencimento?: string;
    inicio?: string;
    dias?: number;
    dias_uteis?: boolean;
  }) => api<{ prazo: Prazo }>('/api/prazos', { method: 'POST', body: dados }),
  cumprir: (id: number) =>
    api<{ id: number; situacao: string }>(`/api/prazos/${id}/cumprir`, { method: 'POST', body: {} }),
  reabrir: (id: number) =>
    api<{ prazo: Prazo }>(`/api/prazos/${id}/reabrir`, { method: 'POST', body: {} }),
  adiar: (id: number, vencimento: string, motivo: string) =>
    api<{ prazo: Prazo }>(`/api/prazos/${id}/adiar`, {
      method: 'POST',
      body: { vencimento, motivo },
    }),
  historico: (id: number) => api<{ historico: HistoricoPrazo[] }>(`/api/prazos/${id}/historico`),
};

export const documentosApi = {
  listarPendentes: (situacao: 'pendente' | 'recebido' | 'cancelado' | 'todos' = 'todos') =>
    api<{ documentos: DocumentoPendente[] }>(`/api/documentos-pendentes?situacao=${situacao}`),
  criarPendente: (dados: {
    cliente_id: number;
    processo_id?: number;
    descricao: string;
    ate?: string;
  }) => api<{ documentos: DocumentoPendente[] }>('/api/documentos-pendentes', { method: 'POST', body: dados }),
  recebido: (id: number) =>
    api<{ id: number }>(`/api/documentos-pendentes/${id}/recebido`, { method: 'POST', body: {} }),
  cobrar: (id: number) =>
    api<{ mensagem_sugerida: string; cobrados: number }>(
      `/api/documentos-pendentes/${id}/cobrar`,
      { method: 'POST', body: {} },
    ),
};

export const equipeApi = {
  listar: () => api<{ equipe: MembroEquipe[] }>('/api/equipe'),
  criar: (dados: {
    nome: string;
    email: string;
    papel: 'advogado' | 'estagiario' | 'secretaria';
    oab?: string;
    acesso_processos?: 'todos' | 'selecionados';
  }) =>
    api<{ usuario: MembroEquipe; senha_provisoria: string }>('/api/equipe', {
      method: 'POST',
      body: dados,
    }),
  atualizar: (
    id: number,
    dados: {
      papel?: 'advogado' | 'estagiario' | 'secretaria';
      acesso_processos?: 'todos' | 'selecionados';
      ativo?: boolean;
    },
  ) => api<{ usuario: MembroEquipe }>(`/api/equipe/${id}`, { method: 'PATCH', body: dados }),
};

export const honorariosApi = {
  listar: (clienteId?: number) =>
    api<{ honorarios: Honorario[]; resumo: ResumoHonorarios }>(
      `/api/honorarios${clienteId ? `?cliente=${clienteId}` : ''}`,
    ),
  criar: (dados: {
    cliente_id: number;
    processo_id?: number;
    descricao: string;
    modalidade: 'fixo' | 'parcelado' | 'exito';
    valor_total_centavos: number;
    parcelas?: number;
    percentual_exito?: number;
    vencimento?: string;
    observacoes?: string;
  }) => api<{ honorario: Honorario }>('/api/honorarios', { method: 'POST', body: dados }),
  registrarPagamento: (
    id: number,
    dados: {
      valor_centavos: number;
      data_pagamento?: string;
      forma?: 'pix' | 'transferencia' | 'boleto' | 'cartao' | 'dinheiro' | 'outro';
      observacoes?: string;
    },
  ) => api<{ honorario: Honorario }>(`/api/honorarios/${id}/pagamentos`, { method: 'POST', body: dados }),
};

export const arquivosApi = {
  listar: (clienteId?: number) =>
    api<{ documentos: DocumentoArquivo[] }>(
      `/api/documentos${clienteId ? `?cliente=${clienteId}` : ''}`,
    ),
  enviar: (dados: {
    cliente_id?: number;
    processo_id?: number;
    documento_pai_id?: number;
    titulo: string;
    nome_arquivo: string;
    conteudo_base64: string;
    assinado?: boolean;
    observacoes?: string;
  }) => api<{ documento: DocumentoArquivo }>('/api/documentos', { method: 'POST', body: dados }),
  urlDownload: (id: number) => `/api/documentos/${id}/download`,
};

export const auditoriaApi = {
  listar: (entidade = '') =>
    api<{ registros: RegistroAuditoria[] }>(
      `/api/auditoria${entidade ? `?entidade=${encodeURIComponent(entidade)}` : ''}`,
    ),
};

export const lgpdApi = {
  exportarCliente: (id: number) => api<Record<string, unknown>>(`/api/clientes/${id}/exportar`),
  anonimizarCliente: (id: number) =>
    api<{ cliente: Cliente; mensagem: string }>(`/api/clientes/${id}/anonimizar`, {
      method: 'POST',
      body: { confirmar: true },
    }),
};

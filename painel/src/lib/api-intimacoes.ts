// Cliente tipado das rotas do DJEN: intimações, OABs monitoradas, consulta avulsa e nomes de cliente monitorados.
// Contrato: api/README.md e api/src/rotas-intimacoes.js, rotas-consultas.js, rotas-processos.js.
import { api, type Prazo, type ProcessoResumo } from './api';

// ---------------------------------------------------------------- intimações

/** Linha da lista (`GET /api/intimacoes`): resumo do texto (até 300 caracteres). */
export interface IntimacaoResumo {
  id: number;
  numero_cnj: string | null;
  sigla_tribunal: string | null;
  tipo_comunicacao: string | null;
  tipo_documento: string | null;
  nome_orgao: string | null;
  nome_classe: string | null;
  data_disponibilizacao: string;
  data_publicacao: string | null;
  processo_id: number | null;
  oab_id: number | null;
  cancelada: boolean;
  nova: boolean;
  link: string | null;
  resumo: string;
  tem_prazo: boolean;
  /** preenchido quando é uma cópia (só aparece com `?copias=1`) */
  principal_id: number | null;
  copias: number;
  republicada: boolean;
}

/** Registro completo (`GET /api/intimacoes/:id`), como está na tabela `intimacoes`. */
export interface IntimacaoCompleta {
  id: number;
  djen_id: number | string;
  numero_comunicacao: number | string | null;
  processo_id: number | null;
  oab_id: number | null;
  numero_limpo: string;
  numero_cnj: string | null;
  sigla_tribunal: string | null;
  tipo_comunicacao: string | null;
  tipo_documento: string | null;
  nome_orgao: string | null;
  nome_classe: string | null;
  meio: string | null;
  data_disponibilizacao: string;
  data_publicacao: string | null;
  texto: string | null;
  link: string | null;
  destinatarios: Array<{ nome?: string; polo?: string }> | null;
  advogados: Array<{ nome?: string; numero_oab?: string; uf_oab?: string }> | null;
  cancelada: boolean;
  lida_em: string | null;
  principal_id?: number | null;
  criado_em: string;
}

export interface PrazoSugerido {
  dias: number;
  dias_uteis: boolean;
  descricao: string;
  base?: string;
  /** data de publicação (AAAA-MM-DD): o prazo começa no 1º dia útil seguinte */
  inicio: string | null;
}

export interface DetalheIntimacao {
  intimacao: IntimacaoCompleta;
  prazos: Array<{ id: number; descricao: string; vencimento: string; situacao: string }>;
  /** null quando a intimação já tem prazo */
  prazo_sugerido: PrazoSugerido | null;
}

export interface FiltrosIntimacoes {
  novas?: boolean;
  processo?: number;
  oab?: number;
  sem_processo?: boolean;
  /** AAAA-MM-DD (data de disponibilização) */
  desde?: string;
  copias?: boolean;
  /** até 500; padrão 100 */
  limite?: number;
}

function montarQuery(params: Record<string, string | number | boolean | undefined | null>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '' || v === false) continue;
    q.set(k, v === true ? '1' : String(v));
  }
  const s = q.toString();
  return s ? `?${s}` : '';
}

export const intimacoesApi = {
  listar: (f: FiltrosIntimacoes = {}) =>
    api<{ intimacoes: IntimacaoResumo[] }>(`/api/intimacoes${montarQuery({ ...f })}`),
  detalhe: (id: number) => api<DetalheIntimacao>(`/api/intimacoes/${id}`),
  marcarLida: (id: number) =>
    api<{ id: number; saiu_do_radar: boolean }>(`/api/intimacoes/${id}/lida`, { method: 'POST', body: {} }),
  /** sem `ids`: marca todas as não lidas */
  marcarLidas: (ids?: number[]) =>
    api<{ marcadas: number; saiu_do_radar: boolean }>('/api/intimacoes/lidas', {
      method: 'POST',
      body: ids ? { ids } : {},
    }),
  /** advogado. Tudo opcional: o servidor usa o prazo sugerido e a data de publicação. */
  criarPrazo: (
    id: number,
    dados: { dias?: number; dias_uteis?: boolean; inicio?: string; descricao?: string; responsavel_id?: number } = {},
  ) =>
    api<{ prazo: Prazo; base_sugerida?: string; observacao: string }>(`/api/intimacoes/${id}/prazo`, {
      method: 'POST',
      body: dados,
    }),
  /** advogado. Intimação de processo que o escritório ainda não tinha: cadastra e passa a monitorar. */
  cadastrarProcesso: (
    id: number,
    dados: { cliente_ids?: number[]; polo?: 'ativo' | 'passivo' | 'terceiro'; responsavel_id?: number } = {},
  ) =>
    api<{ processo: ProcessoResumo; sincronizacao?: unknown }>(`/api/intimacoes/${id}/cadastrar-processo`, {
      method: 'POST',
      body: dados,
    }),
  situacao: () =>
    api<{ rotina: { rodando: boolean; ultima_rodada: string | null; processadas: number } }>(
      '/api/intimacoes/situacao',
    ),
};

// ---------------------------------------------------------------- OABs monitoradas

export interface OabMonitorada {
  id: number;
  numero: string;
  uf: string;
  usuario_id: number | null;
  usuario_nome: string | null;
  ativo: boolean;
  ultima_data: string | null;
  consultado_em: string | null;
  proxima_consulta: string;
  falhas_seguidas: number;
  ultimo_erro: string | null;
  criado_em: string;
  /** contagem do Postgres (pode vir como texto) */
  novas: number | string;
  consultando: boolean;
}

export const oabsApi = {
  listar: () => api<{ oabs: OabMonitorada[] }>('/api/oabs'),
  /** advogado. `oab` como "123456/SP"; o dono pode cadastrar para outro membro (`usuario_id`). */
  adicionar: (oab: string, usuario_id?: number) =>
    api<{ oab: OabMonitorada; consultando: boolean }>('/api/oabs', {
      method: 'POST',
      body: usuario_id ? { oab, usuario_id } : { oab },
    }),
  remover: (id: number) => api<{ ok: boolean }>(`/api/oabs/${id}`, { method: 'DELETE', body: {} }), // corpo {}: escrita só com JSON (415 sem Content-Type)
  /** advogado. Responde 202; 429 se consultada há menos de 5 minutos. */
  consultar: (id: number) =>
    api<{ em_andamento: boolean; mensagem?: string }>(`/api/oabs/${id}/consultar`, { method: 'POST', body: {} }),
};

// ---------------------------------------------------------------- consulta avulsa no DJEN (advogado)

export type ConsultaDjenPor =
  | { oab: string }
  | { parte: string }
  | { processo: string };

export interface ProcessoConsultaDjen {
  numero_cnj: string;
  tribunal: string | null;
  publicacoes: number;
  primeira_publicacao: string;
  ultima_publicacao: string;
  ultimo_tipo: string | null;
  /** só na consulta por nome de parte */
  polo?: 'ativo' | 'passivo' | null;
  /** quando o escritório já tem o processo */
  processo_id: number | null;
}

export interface RespostaConsultaDjen {
  consulta: {
    tipo: 'oab' | 'parte' | 'processo';
    termo: string;
    de: string | null;
    ate: string | null;
    fonte: string;
    completo: boolean;
  };
  processos: ProcessoConsultaDjen[];
  aviso: string | null;
}

export interface RegistroConsulta {
  id: number;
  tipo: 'oab' | 'parte' | 'processo';
  termo: string;
  periodo_de: string | null;
  periodo_ate: string | null;
  resultados: number;
  criado_em: string;
  usuario: string | null;
}

export const consultasApi = {
  /** advogado. `de`/`ate` em AAAA-MM-DD (até 366 dias; padrão: últimos 90). Ignorados na consulta por processo. */
  djen: (por: ConsultaDjenPor, periodo: { de?: string; ate?: string } = {}) =>
    api<RespostaConsultaDjen>(`/api/consultas/djen${montarQuery({ ...por, de: periodo.de, ate: periodo.ate })}`),
  /** registro das consultas; o responsável vê as de todos com `todos = true` */
  registro: (todos = false) =>
    api<{ consultas: RegistroConsulta[] }>(`/api/consultas${todos ? '?de=todos' : ''}`),
};

// ---------------------------------------------------------------- nomes de cliente monitorados

export interface TermoMonitorado {
  id: number;
  cliente_id: number;
  cliente_nome: string;
  termo: string;
  ativo: boolean;
  ultima_data: string | null;
  proxima_consulta: string;
  consultado_em: string | null;
  falhas_seguidas: number;
  ultimo_erro: string | null;
  criado_por: number | null;
  criado_em: string;
  novas: number;
  consultando: boolean;
}

export interface AparicaoTermo {
  id: number;
  termo_id: number;
  termo: string;
  cliente_id: number;
  cliente_nome: string;
  numero_limpo: string;
  numero_cnj: string | null;
  sigla_tribunal: string | null;
  /** A (ativo) / P (passivo), como o DJEN informa */
  polo: string | null;
  primeira_data: string;
  ultima_data: string;
  publicacoes: number;
  tipo_documento: string | null;
  processo_id: number | null;
  vista_em: string | null;
  criado_em: string;
}

export const termosApi = {
  listar: () => api<{ termos: TermoMonitorado[] }>('/api/termos'),
  /** advogado. Sem `termo`, usa o nome do cliente (precisa ter nome e sobrenome). */
  adicionar: (cliente_id: number, termo?: string) =>
    api<{ termo: TermoMonitorado; consultando: boolean }>('/api/termos', {
      method: 'POST',
      body: termo ? { cliente_id, termo } : { cliente_id },
    }),
  remover: (id: number) => api<{ ok: boolean }>(`/api/termos/${id}`, { method: 'DELETE', body: {} }), // corpo {}: escrita só com JSON (415 sem Content-Type)
  /** advogado. 202; 429 se consultado há menos de 5 minutos. */
  consultar: (id: number) =>
    api<{ em_andamento: boolean }>(`/api/termos/${id}/consultar`, { method: 'POST', body: {} }),
  aparicoes: (novas = false) =>
    api<{ aparicoes: AparicaoTermo[] }>(`/api/termos/aparicoes${novas ? '?novas=1' : ''}`),
  /** advogado. Cadastra e monitora o processo, ligado ao cliente no polo certo. */
  cadastrarAparicao: (id: number) =>
    api<{ processo_id: number; novo: boolean; saiu_do_radar: boolean }>(`/api/termos/aparicoes/${id}/cadastrar`, {
      method: 'POST',
      body: {},
    }),
  ignorarAparicao: (id: number) =>
    api<{ ok: boolean; saiu_do_radar: boolean }>(`/api/termos/aparicoes/${id}/ignorar`, { method: 'POST', body: {} }),
};

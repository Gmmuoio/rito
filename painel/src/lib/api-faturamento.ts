// Cliente do módulo de faturamento (Issue #58): horas, casos, cobrança, revisão e faturas.
// Rotas: api/src/rotas-apontamentos.js, rotas-casos.js, rotas-cobranca.js e rotas-faturas.js.
import { api, type SessaoRito } from './api';

export type PermissaoFaturamento = 'aprovar_horas' | 'aprovar_horas_todos' | 'faturar' | 'gerir_cobranca';

export function temPermissao(s: SessaoRito, p: PermissaoFaturamento): boolean {
  return s.usuario.papel === 'dono' || (s.permissoes.faturamento ?? []).includes(p);
}
/** Faturas e Honorários: `faturar` e acesso a todos os processos (mesma regra da API). */
export const podeFaturar = (s: SessaoRito) =>
  s.usuario.papel === 'dono' || (temPermissao(s, 'faturar') && s.permissoes.processos === 'todos');
export const podeRevisar = (s: SessaoRito) => temPermissao(s, 'aprovar_horas') || temPermissao(s, 'aprovar_horas_todos');
export const podeGerirCobranca = (s: SessaoRito) => temPermissao(s, 'gerir_cobranca');

// ---------------------------------------------------------------- duração
/**
 * Lê a duração digitada: "1:20", "1h20", "1h", "45min", "45m" ou número solto em horas ("2", "1,5").
 * Devolve minutos ou null se não entender.
 */
export function lerDuracao(texto: string): number | null {
  const t = texto.trim().toLowerCase().replace(/\s+/g, '');
  if (!t) return null;
  let m: RegExpMatchArray | null;
  if ((m = t.match(/^(\d{1,2}):(\d{1,2})$/))) return Number(m[1]) * 60 + Number(m[2]);
  if ((m = t.match(/^(\d{1,2})h(?:(\d{1,2})(?:m|min)?)?$/))) return Number(m[1]) * 60 + Number(m[2] || 0);
  if ((m = t.match(/^(\d{1,4})(?:m|min)$/))) return Number(m[1]);
  if ((m = t.match(/^(\d{1,2})(?:[.,](\d{1,2}))?$/))) return Math.round(Number(`${m[1]}.${m[2] || 0}`) * 60);
  return null;
}
export const arredondarMinutos = (min: number, unidade: number) => Math.ceil(min / unidade) * unidade;
/** 80 → "1h20"; 60 → "1h"; 45 → "45min" */
export function formatarDuracao(min: number): string {
  const h = Math.floor(min / 60);
  const r = min % 60;
  if (!h) return `${r}min`;
  return r ? `${h}h${String(r).padStart(2, '0')}` : `${h}h`;
}
export function formatarReais(centavos: number | null | undefined): string {
  if (centavos == null) return '—';
  return (centavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

/** "350", "350,50", "R$ 1.200,00" → centavos; vazio/ inválido → null */
export function lerReais(texto: string): number | null {
  const limpo = texto.replace(/[^\d,.]/g, '');
  if (!limpo) return null;
  const normal = limpo.includes(',') ? limpo.replace(/\./g, '').replace(',', '.') : limpo;
  const n = Number(normal);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
}
export const reaisParaCampo = (c: number | null | undefined) => (c == null ? '' : (c / 100).toFixed(2).replace('.', ','));

// ---------------------------------------------------------------- cobrança (configuração)
export interface Categoria {
  id: number;
  nome: string;
  cargo: string | null;
  nivel: number | null;
  ordem: number;
  ativa: boolean;
  pessoas?: number;
}
export interface TabelaHonorarios {
  id: number;
  nome: string;
  padrao: boolean;
  ativa: boolean;
  vigencia_inicio: string | null;
  vigencia_fim: string | null;
  observacoes: string | null;
  itens_qtd?: number;
  itens?: Array<{ categoria_id: number; categoria_nome: string; cargo: string | null; nivel: number | null; valor_hora_centavos: number }>;
}
export interface PessoaFaturamento {
  id: number;
  nome: string;
  papel: string;
  ativo: boolean;
  categoria_id: number | null;
  categoria_nome: string | null;
  permissoes_extras: PermissaoFaturamento[];
}
export type Regime = 'por_hora' | 'fixo' | 'por_processo';
export interface CobrancaCaso {
  regime: Regime;
  tabela_id: number | null;
  tabela_nome?: string | null;
  teto_centavos: number | null;
  teto_periodo: 'mensal' | 'total' | null;
  valor_fixo_centavos: number | null;
  periodicidade: 'mensal' | 'unico' | null;
  franquia_minutos: number | null;
  valor_por_processo_centavos: number | null;
  periodicidade_processo: 'mensal' | 'unico' | null;
  percentual_exito: number | string | null;
  observacoes: string | null;
}
export interface RespostaCobranca {
  cobranca: CobrancaCaso | null;
  valores_profissional: Array<{ usuario_id: number; usuario_nome: string; valor_hora_centavos: number }>;
}

export const cobrancaApi = {
  categorias: (todas = false) => api<{ categorias: Categoria[] }>(`/api/categorias-profissionais${todas ? '?todas=1' : ''}`),
  criarCategoria: (dados: { nome: string; cargo?: string | null; nivel?: number | null; ordem?: number }) =>
    api<{ categoria: Categoria }>('/api/categorias-profissionais', { method: 'POST', body: dados }),
  editarCategoria: (id: number, dados: Partial<Pick<Categoria, 'nome' | 'cargo' | 'nivel' | 'ordem' | 'ativa'>>) =>
    api<{ categoria: Categoria }>(`/api/categorias-profissionais/${id}`, { method: 'PATCH', body: dados }),
  equipe: () => api<{ equipe: PessoaFaturamento[]; permissoes_disponiveis: PermissaoFaturamento[] }>('/api/equipe/faturamento'),
  editarPessoa: (id: number, dados: { categoria_id?: number | null; permissoes_extras?: PermissaoFaturamento[] }) =>
    api<{ usuario: { id: number; categoria_id: number | null; permissoes_extras: PermissaoFaturamento[] } }>(`/api/equipe/${id}/faturamento`, { method: 'PATCH', body: dados }),
  tabelas: () => api<{ tabelas: TabelaHonorarios[] }>('/api/tabelas-honorarios'),
  tabela: (id: number) => api<{ tabela: TabelaHonorarios }>(`/api/tabelas-honorarios/${id}`),
  criarTabela: (dados: { nome: string; padrao?: boolean; vigencia_inicio?: string | null; vigencia_fim?: string | null; itens?: Array<{ categoria_id: number; valor_hora_centavos: number }> }) =>
    api<{ tabela: TabelaHonorarios }>('/api/tabelas-honorarios', { method: 'POST', body: dados }),
  editarTabela: (id: number, dados: Partial<Pick<TabelaHonorarios, 'nome' | 'padrao' | 'ativa' | 'vigencia_inicio' | 'vigencia_fim' | 'observacoes'>>) =>
    api<{ tabela: TabelaHonorarios }>(`/api/tabelas-honorarios/${id}`, { method: 'PATCH', body: dados }),
  salvarItens: (id: number, itens: Array<{ categoria_id: number; valor_hora_centavos: number }>) =>
    api<{ tabela: TabelaHonorarios }>(`/api/tabelas-honorarios/${id}/itens`, { method: 'PUT', body: { itens } }),
  doCaso: (casoId: number) => api<RespostaCobranca>(`/api/casos/${casoId}/cobranca`),
  salvarDoCaso: (casoId: number, dados: Partial<CobrancaCaso> & { regime: Regime }) =>
    api<RespostaCobranca>(`/api/casos/${casoId}/cobranca`, { method: 'PUT', body: dados }),
  salvarValoresProfissional: (casoId: number, valores: Array<{ usuario_id: number; valor_hora_centavos: number }>) =>
    api<RespostaCobranca>(`/api/casos/${casoId}/valores-profissional`, { method: 'PUT', body: { valores } }),
};

// ---------------------------------------------------------------- faturas
/** valores em centavos podem vir como texto (bigint do Postgres): sempre passar por Number() */
type Centavos = number | string;
export interface ItemPreFatura {
  apontamento_id: number;
  data: string;
  usuario_nome: string;
  minutos: number;
  minutos_cobrados: number;
  minutos_excedentes?: number;
  faturavel: boolean;
  situacao: SituacaoApontamento;
  valor_hora_centavos: number | null;
  tipo: 'hora' | 'glosado' | 'coberto' | 'franquia' | 'excedente';
  valor_centavos: number;
}
export interface PreFatura {
  caso: { id: number; titulo: string; cliente_id: number; cliente_nome: string; situacao: string };
  periodo: { de: string; ate: string; meses: string[] };
  regime: Regime;
  itens: ItemPreFatura[];
  processos: Array<{ processo_id: number; numero_cnj: string; competencia: string | null; valor_centavos: number }>;
  despesas: Array<{ despesa_id: number; data: string; descricao: string; valor_centavos: number; usuario_nome: string; tipo_despesa_nome: string | null }>;
  valores: {
    horas_centavos: number;
    desconto_teto_centavos: number;
    fixo_centavos: number;
    excedente_centavos: number;
    processos_centavos: number;
    despesas_centavos: number;
    total_centavos: number;
  };
  pendencias: { sem_valor: number[]; em_aberto: number; despesas_em_aberto: number };
  pode_emitir: boolean;
}
export interface Fatura {
  id: number;
  numero: number;
  caso_id: number;
  caso_titulo: string;
  cliente_id: number;
  cliente_nome: string;
  periodo_de: string;
  periodo_ate: string;
  regime: Regime;
  valor_horas_centavos: Centavos;
  desconto_teto_centavos: Centavos;
  valor_fixo_centavos: Centavos;
  valor_excedente_centavos: Centavos;
  valor_processos_centavos: Centavos;
  valor_despesas_centavos: Centavos;
  valor_total_centavos: Centavos;
  detalhes: Record<string, unknown> | null;
  vencimento: string | null;
  observacoes: string | null;
  situacao: 'emitida' | 'cancelada';
  motivo_cancelamento: string | null;
  cancelada_em: string | null;
  honorario_id: number | null;
  criado_em: string;
}

export const faturasApi = {
  preFatura: (casoId: number, de: string, ate: string) =>
    api<{ pre_fatura: PreFatura }>(`/api/casos/${casoId}/pre-fatura${qs({ de, ate })}`),
  listar: (filtro: { caso?: number; cliente?: number; situacao?: 'emitida' | 'cancelada' | 'todas' } = {}) =>
    api<{ faturas: Fatura[] }>(`/api/faturas${qs(filtro)}`),
  ver: (id: number) =>
    api<{
      fatura: Fatura;
      apontamentos: Array<{ id: number; data: string; usuario_nome: string; minutos: number; minutos_faturados: number | null; faturavel: boolean; situacao: SituacaoApontamento; valor_hora_centavos: number | null; descricao: string }>;
      processos: Array<{ processo_id: number; numero_cnj: string; competencia: string | null; valor_centavos: Centavos }>;
      despesas: Array<{ id: number; data: string; usuario_nome: string; tipo_despesa_nome: string | null; descricao: string; valor_centavos: number }>;
    }>(`/api/faturas/${id}`),
  emitir: (dados: { caso_id: number; de: string; ate: string; vencimento?: string | null; observacoes?: string | null }) =>
    api<{ fatura: Fatura }>('/api/faturas', { method: 'POST', body: dados }),
  cancelar: (id: number, motivo: string) => api<{ fatura: Fatura }>(`/api/faturas/${id}/cancelar`, { method: 'POST', body: { motivo } }),
};

// ---------------------------------------------------------------- casos
export interface Caso {
  id: number;
  cliente_id: number;
  cliente_nome: string | null;
  titulo: string;
  codigo: string | null;
  area: string | null;
  responsavel_id: number | null;
  responsavel_nome: string | null;
  situacao: 'ativo' | 'encerrado';
  aberto_em: string | null;
  encerrado_em: string | null;
  observacoes: string | null;
  processos_qtd: number;
  criado_em: string;
  atualizado_em: string;
}
export interface ProcessoDoCaso {
  id: number;
  numero_cnj: string;
  tribunal: string | null;
  classe: string | null;
  arquivado_em: string | null;
  responsavel_id: number | null;
}
export interface DadosCaso {
  titulo?: string;
  codigo?: string | null;
  area?: string | null;
  responsavel_id?: number | null;
  observacoes?: string | null;
  aberto_em?: string;
}

export const casosApi = {
  listar: (filtro: { cliente?: number; situacao?: 'ativo' | 'encerrado' | 'todos'; busca?: string } = {}) =>
    api<{ casos: Caso[] }>(`/api/casos${qs(filtro)}`),
  ver: (id: number) => api<{ caso: Caso; processos: ProcessoDoCaso[] }>(`/api/casos/${id}`),
  criar: (dados: DadosCaso & { cliente_id: number; titulo: string }) =>
    api<{ caso: Caso }>('/api/casos', { method: 'POST', body: dados }),
  editar: (id: number, dados: DadosCaso & { situacao?: 'ativo' | 'encerrado'; encerrado_em?: string }) =>
    api<{ caso: Caso }>(`/api/casos/${id}`, { method: 'PATCH', body: dados }),
  ligarProcesso: (id: number, processo_id: number, mover = false) =>
    api<{ caso: Caso }>(`/api/casos/${id}/processos`, { method: 'POST', body: { processo_id, mover } }),
  soltarProcesso: (id: number, processo_id: number) =>
    api<{ caso: Caso }>(`/api/casos/${id}/processos/${processo_id}`, { method: 'DELETE', body: {} }),
};

// ---------------------------------------------------------------- horas
export type SituacaoApontamento = 'aberto' | 'aprovado' | 'glosado' | 'faturado';

export interface Apontamento {
  id: number;
  caso_id: number;
  caso_titulo: string;
  cliente_id: number;
  cliente_nome: string;
  processo_id: number | null;
  numero_cnj: string | null;
  usuario_id: number;
  usuario_nome: string;
  tipo_atividade_id: number | null;
  tipo_atividade_nome: string | null;
  data: string;
  minutos: number;
  /** o que vai para a cobrança: glosado = 0; aprovado com ajuste = minutos ajustados */
  minutos_cobrados: number;
  descricao: string;
  faturavel: boolean;
  situacao: SituacaoApontamento;
  revisao_motivo: string | null;
  revisado_por: number | null;
  revisado_em: string | null;
  fatura_id: number | null;
  criado_em: string;
  atualizado_em: string;
  // só com gerir_cobranca ou faturar
  valor_hora_centavos?: number | null;
  valor_origem?: string | null;
  valor_centavos?: number | null;
}

export interface CasoParaLancar {
  id: number;
  titulo: string;
  codigo: string | null;
  cliente_id: number;
  cliente_nome: string;
}

export interface FiltroApontamentos {
  de?: string;
  ate?: string;
  caso?: number;
  cliente?: number;
  usuario?: number;
  situacao?: SituacaoApontamento | 'todos';
  faturavel?: 'sim' | 'nao' | 'todos';
}

function qs(filtro: object): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(filtro)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
}

export interface NovoApontamento {
  caso_id: number;
  processo_id?: number | null;
  usuario_id?: number;
  data?: string;
  minutos: number;
  descricao: string;
  faturavel?: boolean;
  tipo_atividade_id?: number | null;
}

export const horasApi = {
  config: () => api<{ config: { unidade_minutos: number } }>('/api/faturamento/config'),
  salvarConfig: (unidade_minutos: number) =>
    api<{ config: { unidade_minutos: number } }>('/api/faturamento/config', { method: 'PUT', body: { unidade_minutos } }),
  casos: () => api<{ casos: CasoParaLancar[] }>('/api/apontamentos/casos'),
  processosDoCaso: (casoId: number) =>
    api<{ processos: Array<{ id: number; numero_cnj: string }> }>(`/api/apontamentos/casos/${casoId}/processos`),
  listar: (filtro: FiltroApontamentos = {}) =>
    api<{ apontamentos: Apontamento[]; totais: { minutos: number; minutos_faturaveis: number; valor_centavos?: number } }>(
      `/api/apontamentos${qs(filtro)}`,
    ),
  criar: (dados: NovoApontamento) => api<{ apontamento: Apontamento }>('/api/apontamentos', { method: 'POST', body: dados }),
  editar: (id: number, dados: Partial<Omit<NovoApontamento, 'caso_id' | 'usuario_id'>>) =>
    api<{ apontamento: Apontamento }>(`/api/apontamentos/${id}`, { method: 'PATCH', body: dados }),
  excluir: (id: number) => api<{ ok: boolean }>(`/api/apontamentos/${id}`, { method: 'DELETE', body: {} }),
  // revisão
  aprovar: (id: number, dados: { minutos_faturados?: number | null; motivo?: string } = {}) =>
    api<{ apontamento: Apontamento }>(`/api/apontamentos/${id}/aprovar`, { method: 'POST', body: dados }),
  glosar: (id: number, motivo: string) =>
    api<{ apontamento: Apontamento }>(`/api/apontamentos/${id}/glosar`, { method: 'POST', body: { motivo } }),
  reabrir: (id: number) => api<{ apontamento: Apontamento }>(`/api/apontamentos/${id}/reabrir`, { method: 'POST', body: {} }),
  aprovarLote: (ids: number[]) => api<{ aprovados: number }>('/api/apontamentos/aprovar-lote', { method: 'POST', body: { ids } }),
};

// ---------------------------------------------------------------- tipos de atividade e de despesa
export interface TipoAtividade {
  id: number;
  nome: string;
  modelo: string | null;
  ativo: boolean;
  ordem: number;
}
export interface TipoDespesa {
  id: number;
  nome: string;
  ativo: boolean;
  ordem: number;
}
type Catalogo = 'tipos-atividade' | 'tipos-despesa';
function catalogo<T>(rota: Catalogo) {
  return {
    listar: (todos = false) => api<{ tipos: T[] }>(`/api/${rota}${todos ? '?todos=1' : ''}`),
    criar: (dados: Partial<T>) => api<{ tipo: T }>(`/api/${rota}`, { method: 'POST', body: dados }),
    editar: (id: number, dados: Partial<T>) => api<{ tipo: T }>(`/api/${rota}/${id}`, { method: 'PATCH', body: dados }),
  };
}
export const tiposAtividadeApi = catalogo<TipoAtividade>('tipos-atividade');
export const tiposDespesaApi = catalogo<TipoDespesa>('tipos-despesa');

// ---------------------------------------------------------------- despesas
export interface Despesa {
  id: number;
  caso_id: number;
  caso_titulo: string;
  cliente_id: number;
  cliente_nome: string;
  processo_id: number | null;
  numero_cnj: string | null;
  usuario_id: number;
  usuario_nome: string;
  data: string;
  tipo_despesa_id: number | null;
  tipo_despesa_nome: string | null;
  descricao: string;
  valor_centavos: number;
  /** cobrar do cliente na fatura */
  reembolsavel: boolean;
  pago_por: 'escritorio' | 'profissional';
  reembolso_situacao: 'pendente' | 'pago' | null;
  reembolsado_em: string | null;
  comprovante_id: number | null;
  comprovante_nome: string | null;
  situacao: SituacaoApontamento;
  revisao_motivo: string | null;
  fatura_id: number | null;
  criado_em: string;
}
export interface NovaDespesa {
  caso_id: number;
  processo_id?: number | null;
  data?: string;
  tipo_despesa_id?: number | null;
  descricao: string;
  valor_centavos: number;
  reembolsavel?: boolean;
  pago_por?: 'escritorio' | 'profissional';
  comprovante_id?: number | null;
}
export interface FiltroDespesas {
  de?: string;
  ate?: string;
  caso?: number;
  cliente?: number;
  usuario?: number;
  situacao?: SituacaoApontamento | 'todos';
  reembolso?: 'pendente' | 'pago' | 'todos';
}
export const despesasApi = {
  listar: (filtro: FiltroDespesas = {}) =>
    api<{ despesas: Despesa[]; totais: { valor_centavos: number; reembolsavel_centavos: number; a_reembolsar_centavos: number } }>(`/api/despesas${qs(filtro)}`),
  criar: (dados: NovaDespesa) => api<{ despesa: Despesa }>('/api/despesas', { method: 'POST', body: dados }),
  editar: (id: number, dados: Partial<Omit<NovaDespesa, 'caso_id'>>) => api<{ despesa: Despesa }>(`/api/despesas/${id}`, { method: 'PATCH', body: dados }),
  excluir: (id: number) => api<{ ok: boolean }>(`/api/despesas/${id}`, { method: 'DELETE', body: {} }),
  aprovar: (id: number) => api<{ despesa: Despesa }>(`/api/despesas/${id}/aprovar`, { method: 'POST', body: {} }),
  glosar: (id: number, motivo: string) => api<{ despesa: Despesa }>(`/api/despesas/${id}/glosar`, { method: 'POST', body: { motivo } }),
  reabrir: (id: number) => api<{ despesa: Despesa }>(`/api/despesas/${id}/reabrir`, { method: 'POST', body: {} }),
  aprovarLote: (ids: number[]) => api<{ aprovadas: number }>('/api/despesas/aprovar-lote', { method: 'POST', body: { ids } }),
  reembolso: (id: number, pago: boolean) => api<{ despesa: Despesa }>(`/api/despesas/${id}/reembolso`, { method: 'POST', body: { pago } }),
};

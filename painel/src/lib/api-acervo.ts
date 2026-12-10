// Cliente do acervo de jurisprudência do escritório (api/src/acervo.js).
import { api } from './api';

export type TipoAto = 'sentenca' | 'acordao' | 'decisao' | 'despacho' | 'outro';
export type Resultado =
  | 'procedente' | 'parcialmente_procedente' | 'improcedente' | 'extinto' | 'homologado'
  | 'provido' | 'parcialmente_provido' | 'nao_provido' | 'outro';

export const ROTULO_TIPO: Record<TipoAto, string> = {
  sentenca: 'Sentença', acordao: 'Acórdão', decisao: 'Decisão', despacho: 'Despacho', outro: 'Outro',
};
export const ROTULO_RESULTADO: Record<Resultado, string> = {
  procedente: 'Procedente', parcialmente_procedente: 'Parcialmente procedente', improcedente: 'Improcedente',
  extinto: 'Extinto', homologado: 'Homologado', provido: 'Provido', parcialmente_provido: 'Parcialmente provido',
  nao_provido: 'Não provido', outro: 'Outro',
};

export interface Decisao {
  id: number;
  titulo: string;
  tipo: TipoAto;
  data: string | null;
  tribunal: string | null;
  numero_cnj: string | null;
  processo_id: number | null;
  orgao: string | null;
  resultado: Resultado | null;
  ementa: string | null;
  ementa_fonte: 'documento' | 'ia' | 'dispositivo' | 'manual' | null;
  temas: string[];
  paginas: number;
  fonte: 'mni' | 'arquivo' | 'texto';
  notas: string | null;
  adicionado_por: number | null;
  criado_em: string;
  destaque?: string | null;
}

export interface TrechoAcervo {
  n: number;
  decisao_id: number;
  titulo: string;
  tipo: TipoAto;
  data: string | null;
  tribunal: string | null;
  numero_cnj: string | null;
  processo_id: number | null;
  resultado: Resultado | null;
  pagina: number;
  texto: string;
}

export interface Filtros { q?: string; tipo?: string; resultado?: string; tribunal?: string; tema?: string }

export const acervoApi = {
  listar: (f: Filtros = {}) => {
    const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v) as Array<[string, string]>).toString();
    return api<{ decisoes: Decisao[]; total: number; dos_processos: number; facetas: Array<{ tipo: TipoAto; resultado: Resultado | null; tribunal: string | null; n: number }> }>(
      `/api/acervo${qs ? `?${qs}` : ''}`,
    );
  },
  abrir: (id: number) => api<{ decisao: Decisao & { paginas_texto: string[] } }>(`/api/acervo/${id}`),
  perguntar: (pergunta: string, f: Omit<Filtros, 'q'> = {}) =>
    api<{ resposta: string | null; citacoes: number[]; provedor: string | null; aviso: string | null; trechos: TrechoAcervo[] }>(
      '/api/acervo/perguntar', { method: 'POST', body: { pergunta, ...f } },
    ),
  /** um documento de decisão de processo do escritório, pelo MNI */
  guardarDoProcesso: (processo_id: number, id_documento: string) =>
    api<{ decisao: Decisao; nova: boolean; aviso: string | null }>('/api/acervo', { method: 'POST', body: { processo_id, id_documento } }),
  adicionar: (dados: { titulo: string; tipo?: TipoAto; tribunal?: string; numero_cnj?: string; data?: string; orgao?: string; texto?: string; arquivo_base64?: string; mimetype?: string; temas?: string[] }) =>
    api<{ decisao: Decisao; nova: boolean; aviso: string | null }>('/api/acervo', { method: 'POST', body: dados }),
  importar: (ignorar: string[], limite = 5) =>
    api<{ importadas: number; ja_tinha: number; erros: Array<{ chave: string; documento: string | null; erro: string }>; restantes: number; sem_lista: number; ignorar: string[] }>(
      '/api/acervo/importar', { method: 'POST', body: { ignorar, limite } },
    ),
  editar: (id: number, dados: Partial<Pick<Decisao, 'titulo' | 'tipo' | 'resultado' | 'ementa' | 'notas' | 'temas'>>) =>
    api<{ decisao: Decisao }>(`/api/acervo/${id}`, { method: 'PATCH', body: dados }),
  remover: (id: number) => api<{ ok: boolean }>(`/api/acervo/${id}`, { method: 'DELETE' }),
  ementaIa: (id: number) => api<{ decisao: Decisao; aviso?: string }>(`/api/acervo/${id}/ementa`, { method: 'POST' }),
};

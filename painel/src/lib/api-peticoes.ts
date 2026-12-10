// Peticionamento pelo MNI (api/src/rotas-peticoes.js): rascunho com PDFs (editável), conferência, protocolo assinado
// com o certificado A1 do advogado, prazo cumprido no protocolo e a fila de petições do escritório.
import { api } from './api';

export type SituacaoPeticao = 'rascunho' | 'enviando' | 'protocolada' | 'recusada' | 'incerta';

export interface ArquivoPeticao {
  ordem: number; nome: string; descricao: string; tipo_documento: string; tamanho: number;
  paginas: number | null;
  /** o que a conferência do PDF achou (sem texto pesquisável, já assinado...) */
  avisos: string[];
}

export interface PrazoAberto { id: number; descricao: string; vencimento: string }
export interface Assinante { titular: string | null; emissor: string | null; valido_ate: string | null; icp_brasil?: boolean | null }

export interface Peticao {
  id: number;
  processo_id: number;
  numero_cnj: string | null;
  tribunal: string | null;
  titulo: string;
  situacao: SituacaoPeticao;
  protocolo: string | null;
  data_protocolo: string | null;
  mensagem: string | null;
  tem_recibo: boolean;
  tentativas: number;
  criado_em: string;
  enviado_em: string | null;
  criado_por: string | null;
  protocolado_por: string | null;
  assinante: Assinante | null;
  prazo: { id: number; descricao: string; vencimento: string | null; situacao: string } | null;
  arquivos: ArquivoPeticao[];
  paginas: number;
  /** muda se qualquer arquivo, tipo, título ou prazo mudar: o protocolo exige o código da versão conferida */
  conferencia: string;
}

export interface TipoDocumento { codigo: string; descricao: string | null; vezes: number }

/** arquivo novo (conteudo_base64) ou um que já está no rascunho (de = ordem atual) */
export type ArquivoEnvio = { nome?: string; descricao: string; tipo_documento: string } & ({ conteudo_base64: string } | { de: number });

export interface Preparo {
  peticao: Peticao;
  /** o que impede o envio (sem credencial, sem A1, A1 vencido) */
  impedimentos: string[];
  avisos: string[];
  assinante: Assinante | null;
  tribunal: { sigla: string; endereco: string | null };
}

interface Arquivo64 { nome: string; mimetype: string; conteudo_base64: string }

export const peticoesApi = {
  listar: (processoId: number) => api<{ peticoes: Peticao[]; prazos: PrazoAberto[] }>(`/api/processos/${processoId}/peticoes`),
  fila: (protocoladas = false) =>
    api<{ peticoes: Peticao[]; contagem: { a_protocolar: number; conferir: number } }>(`/api/peticoes${protocoladas ? '?situacao=protocoladas' : ''}`),
  tipos: (processoId: number) => api<{ tribunal: string; tipos: TipoDocumento[]; aviso: string | null }>(`/api/peticoes/tipos?processo=${processoId}`),
  criar: (processoId: number, dados: { titulo: string; prazo_id: number | null; arquivos: ArquivoEnvio[] }) =>
    api<{ peticao: Peticao }>(`/api/processos/${processoId}/peticoes`, { method: 'POST', body: dados }),
  editar: (id: number, dados: { titulo?: string; prazo_id?: number | null; arquivos?: ArquivoEnvio[] }) =>
    api<{ peticao: Peticao }>(`/api/peticoes/${id}`, { method: 'PATCH', body: dados }),
  apagar: (id: number) => api<{ ok: true }>(`/api/peticoes/${id}`, { method: 'DELETE' }),
  arquivo: (id: number, ordem: number) => api<{ arquivo: Arquivo64 }>(`/api/peticoes/${id}/arquivos/${ordem}`),
  recibo: (id: number) => api<{ recibo: Arquivo64 }>(`/api/peticoes/${id}/recibo`),
  preparo: (id: number) => api<Preparo>(`/api/peticoes/${id}/preparo`),
  protocolar: (id: number, confirmar: string, conferiNoPje = false) =>
    api<{ peticao: Peticao; aviso: string; prazo_cumprido: boolean }>(`/api/peticoes/${id}/protocolar`, { method: 'POST', body: { confirmar, ...(conferiNoPje ? { conferi_no_pje: true } : {}) } }),
};

/** abre (ou baixa) um PDF que veio em base64 */
export function abrirPdf({ nome, conteudo_base64 }: Arquivo64) {
  const bytes = Uint8Array.from(atob(conteudo_base64), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  const a = document.createElement('a');
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener';
  a.download = nome;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

// Cliente do acesso ao PJe pelo site (sem instalar o Rito Coletor): credencial pessoal por tribunal (CPF + senha do
// PJe e/ou certificado A1 enviado aqui) e coleta rodando no servidor. Formatos conferidos em api/src/rotas-mni.js e
// api/src/coletor.js.
import { api } from './api';

export interface CertificadoResumo {
  titular?: string | null;
  cpf?: string | null;
  emissor?: string | null;
  valido_ate?: string | null;
  icp_brasil?: boolean | null;
}

export interface CredencialPje {
  id: number;
  tribunal: string;
  endpoint: string;
  /** mascarado: •••.•••.123-45 */
  cpf: string;
  usa_senha: boolean;
  usa_certificado: boolean;
  certificado: CertificadoResumo | null;
  ultimo_uso: string | null;
  ultimo_erro: string | null;
}

export interface TribunalSistema {
  sigla: string;
  nome: string;
  uf: string | null;
  segmento: string;
  sistemas: string[];
  mni_pje: boolean;
  observacao: string | null;
}

export type StatusColeta = 'pendente' | 'andamento' | 'concluida' | 'erro' | 'cancelada';

export interface Coleta {
  id: number;
  tipo: 'teste' | 'coleta';
  modo: 'servidor' | 'coletor';
  status: StatusColeta;
  total: number;
  ok: number;
  falhas: number;
  resumo: string | null;
  criado_em: string;
  concluido_em?: string | null;
}

export interface ItemColeta {
  id: number;
  processo_id: number;
  numero_cnj: string | null;
  tribunal: string;
  status: string;
  erro: string | null;
}

export interface LinhaLog {
  id: number;
  nivel: 'info' | 'ok' | 'aviso' | 'erro';
  origem: string;
  mensagem: string;
  em: string;
}

export const pjeApi = {
  credenciais: () => api<{ credenciais: CredencialPje[] }>('/api/mni/credenciais'),
  /**
   * POST /api/mni/credenciais — campo vazio mantém o que já estava guardado (senha ou certificado).
   * pfx_base64: o arquivo .pfx/.p12 do A1 (até 64 KB); a senha do certificado vai em pfx_senha.
   */
  salvar: (dados: {
    tribunal: string;
    endpoint: string;
    cpf: string;
    senha?: string;
    pfx_base64?: string;
    pfx_senha?: string;
    remover_senha?: boolean;
    remover_certificado?: boolean;
  }) => api<{ credencial: CredencialPje; aviso?: string }>('/api/mni/credenciais', { method: 'POST', body: dados }),
  remover: (id: number) => api<{ ok: boolean }>(`/api/mni/credenciais/${id}`, { method: 'DELETE' }),
  tribunais: () => api<{ tribunais: TribunalSistema[] }>('/api/tribunais/sistemas'),
  coletas: () => api<{ coletas: Coleta[] }>('/api/coletor'),
  /** roda no servidor com a credencial cadastrada aqui (sem o Rito Coletor) */
  iniciar: (tipo: 'teste' | 'coleta') =>
    api<{ coleta: Coleta; aviso: string | null }>('/api/coletor/coletas', { method: 'POST', body: { tipo, modo: 'servidor' } }),
  coleta: (id: number) => api<{ coleta: Coleta; itens: ItemColeta[]; log: LinhaLog[] }>(`/api/coletor/coletas/${id}`),
  cancelar: (id: number) => api<{ ok: boolean }>(`/api/coletor/coletas/${id}/cancelar`, { method: 'POST' }),
};

/** lê o arquivo do certificado como base64 (sem o prefixo data:) */
export function arquivoEmBase64(arquivo: File): Promise<string> {
  return new Promise((ok, falhou) => {
    const leitor = new FileReader();
    leitor.onload = () => ok(String(leitor.result).replace(/^data:[^,]*,/, ''));
    leitor.onerror = () => falhou(new Error('Não foi possível ler o arquivo.'));
    leitor.readAsDataURL(arquivo);
  });
}

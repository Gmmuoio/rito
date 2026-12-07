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
  };
}

export interface ItemRadar {
  id: string;
  tipo: string;
  urgencia: 'critica' | 'alta' | 'media' | 'baixa';
  motivo?: string;
  quando?: string | null;
  titulo: string;
  cliente?: { id: number; nome: string } | string | null;
  processo?: { id: number; numero_cnj: string } | string | null;
  responsavel?: { id: number; nome: string } | string | null;
}

export interface RespostaRadar {
  itens: ItemRadar[];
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
  listar: () => api<RespostaRadar>('/api/radar'),
};

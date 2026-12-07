import { useEffect, useState } from 'react';
import { AlertTriangle, Lock, RefreshCw, ShieldCheck } from 'lucide-react';
import { auditoriaApi, ErroApi, type RegistroAuditoria } from '../lib/api';

const ROTULO_ACAO: Record<string, string> = {
  'auth.cadastro': 'Escritório criado',
  'auth.entrar': 'Login no painel',
  'auth.sair': 'Logout',
  'cliente.criar': 'Cliente cadastrado',
  'cliente.editar': 'Cliente editado',
  'lead.virar_cliente': 'Contato convertido em cliente',
  'processo.criar': 'Processo cadastrado',
  'processo.arquivar': 'Processo arquivado',
  'prazo.criar': 'Prazo criado',
  'prazo.cumprir': 'Prazo cumprido',
  'prazo.adiar': 'Prazo adiado',
  'prazo.reabrir': 'Prazo reaberto',
  'documento.upload': 'Documento salvo no cofre',
  'documento.adendo': 'Adendo imutável anexado',
  'documento.download': 'Download de documento',
  'honorario.criar': 'Contrato de honorários criado',
  'honorario.editar': 'Honorário editado',
  'honorario.pagamento': 'Pagamento lançado',
  'lgpd.exportar_cliente': 'Exportação LGPD de cliente',
  'lgpd.anonimizar_cliente': 'Anonimização LGPD de cliente',
  'equipe.criar': 'Integrante adicionado',
};

function formatarDataHora(iso: string): string {
  try {
    return new Date(iso).toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export function PaginaAuditoria() {
  const [registros, setRegistros] = useState<RegistroAuditoria[]>([]);
  const [entidade, setEntidade] = useState('');
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);

  async function carregar() {
    setCarregando(true);
    setErro(null);
    try {
      const r = await auditoriaApi.listar(entidade);
      setRegistros(r.registros);
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao carregar trilha de auditoria.');
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => {
    void carregar();
  }, [entidade]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#1c2026]">Trilha de auditoria</h1>
          <p className="text-xs text-neutral-500 mt-0.5">
            Registro imutável (somente inclusão no banco) de quem fez o quê e quando — exclusivo do responsável
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#dff2ea] text-[#1e6a52] px-3 py-1.5 text-xs font-semibold">
            <Lock className="w-3.5 h-3.5" />
            Somente inclusão
          </span>
          <button
            type="button"
            onClick={() => void carregar()}
            disabled={carregando}
            className="inline-flex items-center gap-1.5 rounded-full bg-white border border-black/[0.07] px-3.5 py-2 text-xs font-medium text-neutral-700 hover:border-[#e07a5f] cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${carregando ? 'animate-spin' : ''}`} />
            Atualizar
          </button>
        </div>
      </div>

      {/* Filtros por módulo */}
      <div className="flex flex-wrap gap-2">
        {[
          ['', 'Tudo'],
          ['cliente', 'Clientes'],
          ['processo', 'Processos'],
          ['prazo', 'Prazos'],
          ['documento', 'Documentos'],
          ['honorario', 'Honorários'],
          ['sessao', 'Acessos'],
        ].map(([val, label]) => (
          <button
            key={val || 'tudo'}
            type="button"
            onClick={() => setEntidade(val)}
            className={`px-3.5 py-1.5 rounded-full text-xs font-medium transition cursor-pointer ${
              entidade === val
                ? 'bg-[#1c2026] text-white'
                : 'bg-white border border-black/[0.07] text-neutral-600 hover:border-[#e07a5f]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {erro && (
        <div className="flex items-start gap-2.5 rounded-2xl bg-red-50 border border-red-200 p-3.5 text-sm text-red-800">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{erro}</span>
        </div>
      )}

      <section className="card-superficie rounded-[26px] p-6">
        {!carregando && registros.length === 0 ? (
          <div className="py-12 text-center">
            <ShieldCheck className="w-8 h-8 mx-auto text-[#e07a5f] mb-2" />
            <p className="text-sm font-semibold text-[#1c2026]">Nenhum evento neste filtro</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-black/[0.06] text-[11px] uppercase tracking-wider text-neutral-400">
                  <th className="py-2.5 pr-3">Quando</th>
                  <th className="py-2.5 px-3">Quem</th>
                  <th className="py-2.5 px-3">Evento</th>
                  <th className="py-2.5 px-3">Módulo</th>
                  <th className="py-2.5 pl-3">Resumo</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.05]">
                {registros.map((r) => (
                  <tr key={r.id} className="hover:bg-[#faf9f7]">
                    <td className="py-3 pr-3 whitespace-nowrap text-neutral-500 tabular-nums">
                      {formatarDataHora(r.criado_em)}
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap font-medium text-[#1c2026]">
                      {r.usuario_nome || 'Sistema'}
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap font-semibold text-[#1c2026]">
                      {ROTULO_ACAO[r.acao] || r.acao}
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <span className="rounded-full bg-[#f3f1ec] px-2.5 py-0.5 text-[10px] font-semibold text-neutral-700 uppercase">
                        {r.entidade}
                      </span>
                    </td>
                    <td className="py-3 pl-3 text-neutral-600 max-w-[320px] truncate">
                      {r.depois ? JSON.stringify(r.depois) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

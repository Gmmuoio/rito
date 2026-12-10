import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Lock, RefreshCw, ShieldCheck } from 'lucide-react';
import { auditoriaApi, ErroApi, type RegistroAuditoria } from '../lib/api';

import { Botao, Busca, Paginado } from '../ui/kit';
const ROTULO_ACAO: Record<string, string> = {
  'auth.cadastro': 'Escritório criado',
  'auth.entrar': 'Login no painel',
  'auth.sair': 'Logout',
  'cliente.criar': 'Cliente cadastrado',
  'cliente.editar': 'Cliente editado',
  'lead.virar_cliente': 'Contato convertido em cliente',
  'processo.criar': 'Processo cadastrado',
  'processo.editar': 'Processo editado',
  'processo.arquivar': 'Processo arquivado',
  'processo.compartilhar': 'Processo compartilhado',
  'processo.descompartilhar': 'Compartilhamento removido',
  'prazo.criar': 'Prazo criado',
  'prazo.cumprir': 'Prazo cumprido',
  'prazo.adiar': 'Prazo adiado',
  'prazo.reabrir': 'Prazo reaberto',
  'prazo.perdido': 'Prazo marcado como perdido',
  'documento.upload': 'Documento salvo no cofre',
  'documento.adendo': 'Adendo imutável anexado',
  'documento.download': 'Download de documento',
  'honorario.criar': 'Contrato de honorários criado',
  'honorario.editar': 'Honorário editado',
  'honorario.pagamento': 'Pagamento lançado',
  'honorario.estorno': 'Pagamento estornado',
  'lgpd.exportar_cliente': 'Exportação LGPD de cliente',
  'lgpd.anonimizar_cliente': 'Anonimização LGPD de cliente',
  'equipe.criar': 'Integrante adicionado',
  'equipe.alterar_permissao': 'Permissão da equipe alterada',
  'equipe.alterar_faturamento': 'Permissão financeira alterada',
  'equipe.alterar_processos': 'Processos da equipe alterados',
  'ajustes.alterar': 'Ajustes do escritório alterados',
  // equipes do escritório (setores)
  'setor.membros': 'Integrantes da equipe alterados',
  'processo.equipe': 'Processo movido de equipe',
  // faturamento (#58): casos, cobrança, horas, despesas e faturas
  'caso.criar': 'Caso aberto',
  'caso.editar': 'Caso editado',
  'caso.ligar_processo': 'Processo ligado ao caso',
  'caso.soltar_processo': 'Processo desligado do caso',
  'caso.cobranca': 'Regime de cobrança do caso alterado',
  'caso.valores_profissional': 'Valor/hora por profissional no caso alterado',
  'categoria.criar': 'Categoria profissional criada',
  'categoria.editar': 'Categoria profissional editada',
  'tabela_honorarios.criar': 'Tabela de honorários criada',
  'tabela_honorarios.editar': 'Tabela de honorários editada',
  'tabela_honorarios.itens': 'Valores da tabela de honorários alterados',
  'faturamento.config': 'Configuração do faturamento alterada',
  'tipos_atividade.criar': 'Tipo de atividade criado',
  'tipos_atividade.editar': 'Tipo de atividade editado',
  'tipos_despesa.criar': 'Tipo de despesa criado',
  'tipos_despesa.editar': 'Tipo de despesa editado',
  'apontamento.criar': 'Horas lançadas',
  'apontamento.editar': 'Lançamento de horas editado',
  'apontamento.excluir': 'Lançamento de horas excluído',
  'apontamento.aprovar': 'Horas aprovadas',
  'apontamento.glosar': 'Horas glosadas',
  'apontamento.reabrir': 'Lançamento de horas reaberto',
  'despesa.criar': 'Despesa lançada',
  'despesa.editar': 'Despesa editada',
  'despesa.excluir': 'Despesa excluída',
  'despesa.aprovar': 'Despesa aprovada',
  'despesa.glosar': 'Despesa glosada',
  'despesa.reabrir': 'Despesa reaberta',
  'despesa.reembolsar': 'Reembolso de despesa pago',
  'despesa.desfazer_reembolso': 'Reembolso de despesa desfeito',
  'fatura.emitir': 'Fatura emitida',
  'fatura.cancelar': 'Fatura cancelada',
  // WhatsApp e conexões
  'whatsapp.config': 'Configuração do WhatsApp alterada',
  'whatsapp.ia': 'Provedor de IA do WhatsApp alterado',
  'whatsapp.assinatura': 'Assinatura da equipe no WhatsApp alterada',
  'whatsapp.setor_criar': 'Setor do atendimento criado',
  'whatsapp.setor_editar': 'Setor do atendimento editado',
  'whatsapp.conversa_atualizar': 'Conversa do WhatsApp atualizada',
  'whatsapp.conversa_puxar': 'Conversa do WhatsApp assumida',
  'whatsapp.conversa_soltar': 'Conversa do WhatsApp devolvida à fila',
  'whatsapp.nota_interna': 'Nota interna na conversa',
  'whatsapp.midia_enviar': 'Arquivo enviado pelo WhatsApp',
  'whatsapp.avisar_cliente': 'Cliente avisado pelo WhatsApp',
  'whatsapp.aviso_aprovar': 'Aviso ao cliente aprovado',
  'whatsapp.aviso_descartar': 'Aviso ao cliente descartado',
  'conexao.whatsapp_provedor': 'Provedor do WhatsApp alterado',
  'conexao.whatsapp_webhook_configurar': 'Webhook do WhatsApp configurado',
  'conexao.whatsapp_webhook_rotacionar': 'Segredo do webhook do WhatsApp trocado',
  'meta.configurar': 'Integração com a Meta configurada',
  // acervo e coletor do PJe
  'acervo.remover': 'Decisão removida do acervo',
  'coletor.parear': 'Coletor pareado',
  'coletor.remover': 'Coletor removido',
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

export function PaginaAuditoria({ alvoAcoes, alvoMeio }: { alvoAcoes?: HTMLElement | null; alvoMeio?: HTMLElement | null } = {}) {
  const [busca, setBusca] = useState('');
  const campoBusca = <Busca valor={busca} onChange={setBusca} placeholder="Pessoa, evento ou detalhe" />;
  const acoes = (n: ReactNode) => (alvoAcoes ? createPortal(n, alvoAcoes) : <div className="flex justify-end gap-2">{n}</div>);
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
      {alvoMeio ? createPortal(campoBusca, alvoMeio) : <div className="k-barra">{campoBusca}</div>}
      {acoes(
        <>
          <span className="k-pilula" data-tom="ok"><Lock className="w-3.5 h-3.5" /> Somente inclusão</span>
          <Botao icone={RefreshCw} onClick={() => void carregar()} disabled={carregando} className={carregando ? '[&_svg]:animate-spin' : ''}>Atualizar</Botao>
        </>,
      )}

      {/* Filtros por módulo */}
      <div className="k-chips">
        {[
          ['', 'Tudo'],
          ['cliente', 'Clientes'],
          ['processo', 'Processos'],
          ['prazo', 'Prazos'],
          ['documento', 'Documentos'],
          ['honorario', 'Honorários'],
          ['equipe', 'Equipe'],
          ['ajustes', 'Ajustes'],
          ['sessao', 'Acessos'],
        ].map(([val, label]) => (
          <button
            key={val || 'tudo'}
            type="button"
            onClick={() => setEntidade(val)}
            className="k-chip"
            data-ativo={entidade === val}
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

      <section className="rounded-[22px] bg-[var(--sl-interno)] p-5">
        {!carregando && registros.length === 0 ? (
          <div className="py-12 text-center">
            <ShieldCheck className="w-8 h-8 mx-auto text-neutral-400 mb-2" />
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
                <Paginado itens={registros.filter((r) => { const q = busca.trim().toLowerCase(); return !q || `${r.usuario_nome ?? 'sistema'} ${ROTULO_ACAO[r.acao] || r.acao} ${r.entidade} ${r.depois ? JSON.stringify(r.depois) : ''}`.toLowerCase().includes(q); })} rotulo="registros" tabela porPagina={20} reiniciarCom={busca}>{(visRegistros) => visRegistros.map((r) => (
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
                ))}</Paginado>
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

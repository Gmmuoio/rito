import { useEffect, useState, type FormEvent } from 'react';
import { AlertTriangle, CheckCircle2, Plus, Receipt, Wallet, X } from 'lucide-react';
import {
  clientesApi,
  ErroApi,
  honorariosApi,
  processosApi,
  type Cliente,
  type Honorario,
  type ProcessoResumo,
  type ResumoHonorarios,
} from '../lib/api';
import {
  formatarCentavosInput,
  formatarDataCurta,
  parseReaisParaCentavos,
  sugerirPagamentoCentavos,
} from '../lib/format';

import { Paginado } from '../ui/kit';
function formatarReais(centavos: number): string {
  return (centavos / 100).toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    maximumFractionDigits: centavos % 100 === 0 ? 0 : 2,
  });
}

const ROTULO_MODALIDADE: Record<Honorario['modalidade'], string> = {
  fixo: 'Fixo',
  parcelado: 'Parcelado',
  exito: 'Êxito',
  fatura: 'Fatura',
};

export function PaginaHonorarios() {
  const [honorarios, setHonorarios] = useState<Honorario[]>([]);
  const [resumo, setResumo] = useState<ResumoHonorarios>({
    combinado_centavos: 0,
    recebido_centavos: 0,
    em_aberto_centavos: 0,
    atrasado_centavos: 0,
    percentual_recebido: 0,
  });
  const [clientes, setClientes] = useState<Cliente[]>([]);
  const [processos, setProcessos] = useState<ProcessoResumo[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);

  // Modal novo contrato
  const [modalNovo, setModalNovo] = useState(false);
  const [clienteId, setClienteId] = useState('');
  const [processoId, setProcessoId] = useState('');
  const [descricao, setDescricao] = useState('');
  const [modalidade, setModalidade] = useState<'fixo' | 'parcelado' | 'exito'>('parcelado');
  const [valorStr, setValorStr] = useState('');
  const [parcelas, setParcelas] = useState('4');
  const [percentualExito, setPercentualExito] = useState('');
  const [vencimento, setVencimento] = useState('');
  const [salvando, setSalvando] = useState(false);

  // Modal pagamento
  const [contratoPg, setContratoPg] = useState<Honorario | null>(null);
  const [valorPgStr, setValorPgStr] = useState('');
  const [formaPg, setFormaPg] = useState<'pix' | 'transferencia' | 'boleto' | 'cartao' | 'dinheiro' | 'outro'>('pix');
  const [obsPg, setObsPg] = useState('');
  const [erroModal, setErroModal] = useState<string | null>(null);

  async function carregar() {
    setCarregando(true);
    setErro(null);
    try {
      const [h, c, p] = await Promise.all([
        honorariosApi.listar(),
        clientesApi.listar().catch(() => ({ clientes: [] })),
        processosApi.listar().catch(() => ({ processos: [] })),
      ]);
      setHonorarios(h.honorarios);
      setResumo(h.resumo);
      setClientes(c.clientes);
      setProcessos(p.processos);
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao carregar honorários.');
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => {
    void carregar();
  }, []);

  async function criarContrato(e: FormEvent) {
    e.preventDefault();
    if (!clienteId || !descricao.trim()) {
      setErroModal('Selecione o cliente e informe a descrição.');
      return;
    }
    const centavos =
      modalidade === 'exito' && !valorStr.trim() ? 0 : parseReaisParaCentavos(valorStr);
    if (centavos === null) {
      setErroModal('Informe um valor válido em reais (ex.: 1500,50).');
      return;
    }
    if (modalidade !== 'exito' && centavos <= 0) {
      setErroModal('Para contrato fixo ou parcelado, informe um valor maior que zero.');
      return;
    }
    setSalvando(true);
    setErroModal(null);
    setErro(null);
    try {
      await honorariosApi.criar({
        cliente_id: Number(clienteId),
        processo_id: processoId ? Number(processoId) : undefined,
        descricao: descricao.trim(),
        modalidade,
        valor_total_centavos: centavos,
        parcelas: modalidade === 'parcelado' ? Number(parcelas) || 1 : 1,
        percentual_exito: modalidade === 'exito' && percentualExito ? Number(percentualExito) : undefined,
        vencimento: vencimento || undefined,
      });
      setModalNovo(false);
      setDescricao('');
      setValorStr('');
      setVencimento('');
      setAviso('Contrato de honorários registrado.');
      await carregar();
    } catch (err) {
      setErroModal(err instanceof ErroApi ? err.message : 'Erro ao criar contrato.');
    } finally {
      setSalvando(false);
    }
  }

  async function lancarPagamento(e: FormEvent) {
    e.preventDefault();
    if (!contratoPg) return;
    const centavos = parseReaisParaCentavos(valorPgStr);
    if (centavos === null || centavos <= 0) {
      setErroModal('Informe um valor pago maior que zero (ex.: 1500,50).');
      return;
    }
    if (contratoPg.em_aberto_centavos > 0 && centavos > contratoPg.em_aberto_centavos) {
      setErroModal(`O valor pago excede o saldo em aberto (${formatarReais(contratoPg.em_aberto_centavos)}).`);
      return;
    }
    setSalvando(true);
    setErroModal(null);
    setErro(null);
    try {
      const res = await honorariosApi.registrarPagamento(contratoPg.id, {
        valor_centavos: centavos,
        forma: formaPg,
        observacoes: obsPg.trim() || undefined,
      });
      setContratoPg(null);
      setValorPgStr('');
      setObsPg('');
      setAviso(
        res.honorario.situacao === 'quitado'
          ? `Pagamento registrado — contrato de ${contratoPg.cliente_nome} quitado!`
          : 'Pagamento registrado com sucesso.',
      );
      await carregar();
    } catch (err) {
      setErroModal(err instanceof ErroApi ? err.message : 'Erro ao registrar pagamento.');
    } finally {
      setSalvando(false);
    }
  }

  const pctAberto = resumo.combinado_centavos > 0 ? Math.max(0, 100 - resumo.percentual_recebido) : 0;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#1c2026]">Honorários</h1>
          <p className="text-xs text-neutral-500 mt-0.5">
            Controle de contratos combinados, pagamentos recebidos e valores em aberto (restrito ao responsável)
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setErroModal(null);
            setModalNovo(true);
          }}
          className="inline-flex items-center gap-1.5 rounded-full bg-[#e07a5f] hover:bg-[#c46247] text-white px-4 py-2 text-xs font-medium transition cursor-pointer shadow-xs"
        >
          <Plus className="w-3.5 h-3.5" />
          Novo contrato
        </button>
      </div>

      {aviso && (
        <div className="flex items-center justify-between rounded-2xl bg-[#dff2ea] border border-[#bde3d3] px-4 py-3 text-xs font-medium text-[#174f3d]">
          <span>{aviso}</span>
          <button type="button" onClick={() => setAviso(null)} className="cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {erro && (
        <div className="flex items-start gap-2.5 rounded-2xl bg-red-50 border border-red-200 p-3.5 text-sm text-red-800">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{erro}</span>
        </div>
      )}

      {/* Bento financeiro conectado na API */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-5 rounded-[26px] border border-black/[0.06] bg-white [html.tema-escuro_&]:bg-white/[0.035] p-6 flex flex-col justify-between min-h-[216px]">
          <div className="flex items-start justify-between">
            <div>
              <div className="text-sm font-semibold text-[#1c2026]">Recebido</div>
              <div className="text-xs text-neutral-500">Contratos fixos, parcelas e êxito</div>
            </div>
            <span className="w-9 h-9 rounded-full bg-white border border-black/[0.07] flex items-center justify-center text-[#1c2026]">
              <Receipt className="w-4 h-4" />
            </span>
          </div>
          <div className="mt-6">
            <span className="inline-flex items-center rounded-full bg-emerald-100 text-emerald-800 px-2.5 py-0.5 text-[11px] font-semibold tabular-nums">
              {resumo.percentual_recebido}% recebido
            </span>
            <div className="text-4xl font-semibold tracking-tight tabular-nums text-[#1c2026] mt-2">
              {formatarReais(resumo.recebido_centavos)}
            </div>
            <div className="text-xs text-neutral-500 mt-1 tabular-nums">
              de {formatarReais(resumo.combinado_centavos)} combinados
              {resumo.atrasado_centavos > 0 && (
                <span className="text-red-600 font-medium">
                  {' '}· {formatarReais(resumo.atrasado_centavos)} atrasados
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="lg:col-span-7 card-superficie rounded-[26px] p-6 flex flex-col justify-between">
          <div className="flex items-center justify-between mb-4">
            <div>
              <div className="text-sm font-semibold text-[#1c2026]">Situação da carteira</div>
              <div className="text-xs text-neutral-500">Distribuição entre recebido e a receber</div>
            </div>
            <div className="flex items-center gap-3 text-[11px] text-neutral-500">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-sm bg-emerald-500" /> Recebido
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-sm bg-[#e07a5f]" /> Em aberto
              </span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4 items-end">
            <div className="space-y-2">
              <div className="text-3xl font-semibold tabular-nums text-[#1c2026]">
                {resumo.percentual_recebido}%
              </div>
              <div
                style={{ height: `${Math.max(48, Math.round((resumo.percentual_recebido / 100) * 108))}px` }}
                className="rounded-2xl bg-[var(--r-ok-tinta)] border-t-2 border-[var(--r-ok-texto)] flex items-end p-3 transition-all"
              >
                <span className="text-xs font-semibold text-emerald-800 tabular-nums">
                  {formatarReais(resumo.recebido_centavos)} recebidos
                </span>
              </div>
            </div>
            <div className="space-y-2">
              <div className="text-3xl font-semibold tabular-nums text-[#1c2026]">{pctAberto}%</div>
              <div
                style={{ height: `${Math.max(48, Math.round((pctAberto / 100) * 108))}px` }}
                className="rounded-2xl bg-[var(--r-sup-3)] border-t-2 border-[var(--r-tinta)] flex items-end p-3 transition-all"
              >
                <span className="text-xs font-semibold text-[#9a4a33] tabular-nums">
                  {formatarReais(resumo.em_aberto_centavos)} em aberto
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Tabela real de contratos */}
      <section className="card-superficie rounded-[26px] p-6">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-sm font-semibold text-[#1c2026]">Contratos de honorários ({honorarios.length})</h2>
        </div>

        {!carregando && honorarios.length === 0 ? (
          <div className="py-12 text-center">
            <Wallet className="w-8 h-8 mx-auto text-[#e07a5f] mb-2" />
            <p className="text-sm font-semibold text-[#1c2026]">Nenhum contrato lançado ainda</p>
            <p className="text-xs text-neutral-500 mt-1">
              Clique em &ldquo;Novo contrato&rdquo; para registrar honorários fixos, parcelados ou de êxito.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-black/[0.06] text-[11px] uppercase tracking-wider text-neutral-400">
                  <th className="py-2.5 pr-3">Cliente / Contrato</th>
                  <th className="py-2.5 px-3">Modalidade</th>
                  <th className="py-2.5 px-3">Combinado</th>
                  <th className="py-2.5 px-3">Recebido</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 pl-3 text-right">Ação</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.05]">
                <Paginado itens={honorarios} rotulo="contratos" tabela>{(visHonorarios) => visHonorarios.map((h) => (
                  <tr key={h.id} className="hover:bg-[#faf9f7] transition">
                    <td className="py-3 pr-3">
                      <div className="font-semibold text-[#1c2026]">{h.cliente_nome}</div>
                      <div className="text-xs text-neutral-500">
                        {h.descricao}
                        {h.vencimento ? ` · venc. ${formatarDataCurta(h.vencimento)}` : ''}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-xs text-neutral-600 whitespace-nowrap">
                      {ROTULO_MODALIDADE[h.modalidade]}
                      {h.modalidade === 'parcelado' && h.parcelas > 1 ? ` (${h.parcelas}x)` : ''}
                      {h.modalidade === 'exito' && h.percentual_exito != null ? ` (${h.percentual_exito}%)` : ''}
                    </td>
                    <td className="py-3 px-3 text-xs font-medium tabular-nums whitespace-nowrap">
                      {formatarReais(h.valor_total_centavos)}
                    </td>
                    <td className="py-3 px-3 text-xs font-semibold tabular-nums text-emerald-700 whitespace-nowrap">
                      {formatarReais(h.recebido_centavos)}
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                          h.situacao === 'quitado'
                            ? 'bg-[#dff2ea] text-[#1e6a52]'
                            : h.atrasado
                              ? 'bg-red-100 text-red-700'
                              : h.situacao === 'cancelado'
                                ? 'bg-neutral-100 text-neutral-500'
                                : 'bg-[var(--r-sup-3)] text-[var(--r-tinta)]'
                        }`}
                      >
                        {h.situacao === 'quitado'
                          ? 'Quitado'
                          : h.atrasado
                            ? 'Atrasado'
                            : h.situacao === 'cancelado'
                              ? 'Cancelado'
                              : 'Em aberto'}
                      </span>
                    </td>
                    <td className="py-3 pl-3 text-right whitespace-nowrap">
                      {h.situacao === 'aberto' ? (
                        <button
                          type="button"
                          onClick={() => {
                            setErroModal(null);
                            setContratoPg(h);
                            setValorPgStr(
                              formatarCentavosInput(sugerirPagamentoCentavos(h.em_aberto_centavos, h.parcelas)),
                            );
                          }}
                          className="inline-flex items-center gap-1 rounded-full bg-[#1c2026] hover:bg-[#e07a5f] text-white px-3 py-1.5 text-xs font-medium transition cursor-pointer"
                        >
                          <Plus className="w-3 h-3" />
                          Lançar pagamento
                        </button>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-xs text-emerald-700">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Liquidado
                        </span>
                      )}
                    </td>
                  </tr>
                ))}</Paginado>
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Modal: Novo contrato */}
      {modalNovo && (
        <div className="fixed inset-0 z-50 bg-black/35 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-[26px] bg-white p-6 shadow-xl border border-black/10 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-semibold text-[#1c2026]">Novo contrato de honorários</h3>
              <button type="button" onClick={() => setModalNovo(false)} className="p-1.5 rounded-full hover:bg-neutral-100 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={criarContrato} className="space-y-3.5">
              {erroModal && (
                <div role="alert" className="rounded-2xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-red-700">
                  {erroModal}
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-600 mb-1">Cliente</label>
                  <select
                    required
                    value={clienteId}
                    onChange={(e) => setClienteId(e.target.value)}
                    className="w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3 py-2.5 text-sm"
                  >
                    <option value="">Selecione</option>
                    {clientes.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.nome}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-600 mb-1">Processo (opcional)</label>
                  <select
                    value={processoId}
                    onChange={(e) => setProcessoId(e.target.value)}
                    className="w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3 py-2.5 text-sm"
                  >
                    <option value="">Nenhum</option>
                    {processos.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.numero_cnj}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-neutral-600 mb-1">Descrição do combinado</label>
                <input
                  required
                  value={descricao}
                  onChange={(e) => setDescricao(e.target.value)}
                  placeholder="Ex.: Honorários ação revisional"
                  className="w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3.5 py-2.5 text-sm"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-600 mb-1">Modalidade</label>
                  <select
                    value={modalidade}
                    onChange={(e) => setModalidade(e.target.value as 'fixo' | 'parcelado' | 'exito')}
                    className="w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3 py-2.5 text-sm"
                  >
                    <option value="fixo">Fixo</option>
                    <option value="parcelado">Parcelado</option>
                    <option value="exito">Êxito</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-600 mb-1">Valor combinado (R$)</label>
                  <input
                    required={modalidade !== 'exito'}
                    value={valorStr}
                    onChange={(e) => setValorStr(e.target.value)}
                    placeholder="8000,00"
                    className="w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3 py-2.5 text-sm"
                  />
                </div>
                {modalidade === 'parcelado' ? (
                  <div>
                    <label className="block text-xs font-medium text-neutral-600 mb-1">Parcelas</label>
                    <input
                      type="number"
                      min={1}
                      max={120}
                      value={parcelas}
                      onChange={(e) => setParcelas(e.target.value)}
                      className="w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3 py-2.5 text-sm"
                    />
                  </div>
                ) : modalidade === 'exito' ? (
                  <div>
                    <label className="block text-xs font-medium text-neutral-600 mb-1">% Êxito</label>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={percentualExito}
                      onChange={(e) => setPercentualExito(e.target.value)}
                      placeholder="20"
                      className="w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3 py-2.5 text-sm"
                    />
                  </div>
                ) : (
                  <div>
                    <label className="block text-xs font-medium text-neutral-600 mb-1">Vencimento</label>
                    <input
                      type="date"
                      value={vencimento}
                      onChange={(e) => setVencimento(e.target.value)}
                      className="w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3 py-2.5 text-sm"
                    />
                  </div>
                )}
              </div>
              {modalidade !== 'fixo' && (
                <div>
                  <label className="block text-xs font-medium text-neutral-600 mb-1">Próximo vencimento (opcional)</label>
                  <input
                    type="date"
                    value={vencimento}
                    onChange={(e) => setVencimento(e.target.value)}
                    className="w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3.5 py-2.5 text-sm"
                  />
                </div>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setModalNovo(false)} className="rounded-full border border-black/10 px-4 py-2 text-xs font-medium text-neutral-600 cursor-pointer">
                  Cancelar
                </button>
                <button type="submit" disabled={salvando} className="rounded-full bg-[#e07a5f] text-white px-5 py-2 text-xs font-medium cursor-pointer disabled:opacity-60">
                  {salvando ? 'Salvando...' : 'Salvar contrato'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Registrar pagamento */}
      {contratoPg && (
        <div className="fixed inset-0 z-50 bg-black/35 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-[26px] bg-white p-6 shadow-xl border border-black/10 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-lg font-semibold text-[#1c2026]">Lançar pagamento</h3>
                <p className="text-xs text-neutral-500">
                  {contratoPg.cliente_nome} · em aberto {formatarReais(contratoPg.em_aberto_centavos)}
                </p>
              </div>
              <button type="button" onClick={() => setContratoPg(null)} className="p-1.5 rounded-full hover:bg-neutral-100 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={lancarPagamento} className="space-y-3.5">
              {erroModal && (
                <div role="alert" className="rounded-2xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-red-700">
                  {erroModal}
                </div>
              )}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-600 mb-1">Valor recebido (R$)</label>
                  <input
                    required
                    value={valorPgStr}
                    onChange={(e) => setValorPgStr(e.target.value)}
                    placeholder="2000,00"
                    className="w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3.5 py-2.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-600 mb-1">Forma</label>
                  <select
                    value={formaPg}
                    onChange={(e) => setFormaPg(e.target.value as typeof formaPg)}
                    className="w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3 py-2.5 text-sm"
                  >
                    <option value="pix">Pix</option>
                    <option value="transferencia">Transferência</option>
                    <option value="boleto">Boleto</option>
                    <option value="cartao">Cartão</option>
                    <option value="dinheiro">Dinheiro</option>
                    <option value="outro">Outro</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-neutral-600 mb-1">Observação (opcional)</label>
                <input
                  value={obsPg}
                  onChange={(e) => setObsPg(e.target.value)}
                  placeholder="Ex.: Parcela 2/4"
                  className="w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3.5 py-2.5 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setContratoPg(null)} className="rounded-full border border-black/10 px-4 py-2 text-xs font-medium text-neutral-600 cursor-pointer">
                  Cancelar
                </button>
                <button type="submit" disabled={salvando} className="rounded-full bg-[#e07a5f] text-white px-5 py-2 text-xs font-medium cursor-pointer disabled:opacity-60">
                  {salvando ? 'Registrando...' : 'Confirmar recebimento'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

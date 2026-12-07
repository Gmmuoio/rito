import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Archive,
  Briefcase,
  Building2,
  Check,
  Download,
  FileText,
  Mail,
  Phone,
  Plus,
  ShieldAlert,
  User,
  UserCheck,
  UserPlus,
  X,
} from 'lucide-react';
import {
  clientesApi,
  ErroApi,
  leadsApi,
  lgpdApi,
  type Cliente,
  type FichaCliente,
  type Lead,
  type SessaoRito,
} from '../lib/api';
import { formatarCpfCnpj, formatarDataDiaMes, iniciais, tomAvatar } from '../lib/format';

interface Props {
  sessao: SessaoRito;
  buscaGlobal: string;
  onAtualizarResumo?: () => void;
}

const ROTULO_ORIGEM: Record<Lead['origem'], string> = {
  site: 'Landing page',
  whatsapp: 'WhatsApp',
  indicacao: 'Indicação',
  outro: 'Outro',
};

export function PaginaClientes({ sessao, buscaGlobal, onAtualizarResumo }: Props) {
  const [aba, setAba] = useState<'clientes' | 'leads'>('clientes');
  const [confirmarLgpd, setConfirmarLgpd] = useState(false);
  const [clientes, setClientes] = useState<Cliente[]>([]);
  const [leads, setLeads] = useState<Lead[]>([]);
  const [selecionadoId, setSelecionadoId] = useState<number | null>(null);
  const [ficha, setFicha] = useState<FichaCliente | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);

  // Modal novo cliente
  const [modalNovo, setModalNovo] = useState(false);
  const [nome, setNome] = useState('');
  const [tipoPessoa, setTipoPessoa] = useState<'PF' | 'PJ'>('PF');
  const [cpfCnpj, setCpfCnpj] = useState('');
  const [telefone, setTelefone] = useState('');
  const [email, setEmail] = useState('');
  const [observacoes, setObservacoes] = useState('');
  const [salvando, setSalvando] = useState(false);

  async function carregar() {
    setCarregando(true);
    setErro(null);
    try {
      const [cl, ld] = await Promise.all([
        clientesApi.listar(buscaGlobal),
        leadsApi.listar('abertos'),
      ]);
      setClientes(cl.clientes);
      setLeads(ld.leads);
      if (cl.clientes.length > 0 && selecionadoId === null) {
        setSelecionadoId(cl.clientes[0].id);
      }
      onAtualizarResumo?.();
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao carregar clientes e contatos.');
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => {
    void carregar();
  }, [buscaGlobal]);

  useEffect(() => {
    if (!selecionadoId) {
      setFicha(null);
      return;
    }
    clientesApi
      .ficha(selecionadoId)
      .then(setFicha)
      .catch(() => setFicha(null));
  }, [selecionadoId]);

  async function criarCliente(e: FormEvent) {
    e.preventDefault();
    setSalvando(true);
    setErro(null);
    try {
      const res = await clientesApi.criar({
        nome,
        tipo_pessoa: tipoPessoa,
        cpf_cnpj: cpfCnpj.trim() || undefined,
        telefone: telefone.trim() || undefined,
        email: email.trim() || undefined,
        observacoes: observacoes.trim() || undefined,
      });
      setModalNovo(false);
      setNome('');
      setCpfCnpj('');
      setTelefone('');
      setEmail('');
      setObservacoes('');
      await carregar();
      setSelecionadoId(res.cliente.id);
      setAba('clientes');
      setAviso(`Cliente ${res.cliente.nome} cadastrado.`);
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao cadastrar cliente.');
    } finally {
      setSalvando(false);
    }
  }

  async function converterLead(lead: Lead) {
    try {
      const res = await leadsApi.virarCliente(lead.id);
      setAviso(`${res.cliente.nome} agora está na lista de clientes.`);
      await carregar();
      setSelecionadoId(res.cliente.id);
      setAba('clientes');
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao converter contato em cliente.');
    }
  }

  async function arquivarLead(id: number) {
    try {
      await leadsApi.arquivar(id);
      await carregar();
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao arquivar contato.');
    }
  }

  async function exportarLgpd(cli: Cliente) {
    try {
      const dados = await lgpdApi.exportarCliente(cli.id);
      const blob = new Blob([JSON.stringify(dados, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `lgpd-cliente-${cli.id}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setAviso(`Dados de ${cli.nome} exportados (evento registrado na auditoria).`);
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao exportar dados do cliente.');
    }
  }

  async function anonimizarLgpd(cli: Cliente) {
    try {
      const r = await lgpdApi.anonimizarCliente(cli.id);
      setConfirmarLgpd(false);
      setSelecionadoId(null);
      setAviso(r.mensagem);
      await carregar();
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao anonimizar cliente.');
    }
  }

  return (
    <div className="space-y-5">
      {/* Cabeçalho + abas segmentadas (Ref 5) */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#1c2026]">Clientes & Contatos</h1>
          <p className="text-xs text-neutral-500 mt-0.5">
            Contatos vindos da landing viram clientes com 1 clique, com ficha unificada
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <div className="inline-flex rounded-full bg-white border border-black/[0.07] p-1 text-xs font-medium">
            <button
              type="button"
              onClick={() => setAba('clientes')}
              className={`px-3.5 py-1.5 rounded-full transition cursor-pointer ${
                aba === 'clientes' ? 'bg-[#1c2026] text-white' : 'text-neutral-600 hover:text-[#1c2026]'
              }`}
            >
              Clientes ({clientes.length})
            </button>
            <button
              type="button"
              onClick={() => setAba('leads')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full transition cursor-pointer ${
                aba === 'leads' ? 'bg-[#1c2026] text-white' : 'text-neutral-600 hover:text-[#1c2026]'
              }`}
            >
              Contatos da landing
              {leads.length > 0 && (
                <span className="rounded-full bg-[#e07a5f] text-white px-1.5 py-0.2 text-[10px] font-semibold">
                  {leads.length}
                </span>
              )}
            </button>
          </div>

          <button
            type="button"
            onClick={() => setModalNovo(true)}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#e07a5f] hover:bg-[#c46247] text-white px-4 py-2 text-xs font-medium transition cursor-pointer shadow-xs"
          >
            <Plus className="w-3.5 h-3.5" />
            Novo cliente
          </button>
        </div>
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

      {aba === 'leads' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {!carregando && leads.length === 0 && (
            <div className="md:col-span-2 lg:col-span-3 card-superficie rounded-[26px] p-12 text-center">
              <UserPlus className="w-8 h-8 mx-auto text-[#e07a5f] mb-2" />
              <p className="text-sm font-semibold text-[#1c2026]">Nenhum contato aguardando</p>
              <p className="text-xs text-neutral-500 mt-1">
                Quando alguém preencher o formulário &ldquo;Fale conosco&rdquo; na landing, o contato entra aqui.
              </p>
            </div>
          )}

          {leads.map((l) => (
            <div key={l.id} className="card-superficie rounded-[24px] p-5 flex flex-col justify-between gap-4">
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="rounded-full bg-[#f8eadc] text-[#9a4a33] px-2.5 py-0.5 text-[11px] font-semibold">
                    {ROTULO_ORIGEM[l.origem] || l.origem}
                  </span>
                  <span className="text-[11px] text-neutral-400">
                    {formatarDataDiaMes(l.ultima_entrada_em)}
                  </span>
                </div>
                <div>
                  <h3 className="text-base font-semibold text-[#1c2026]">
                    {l.nome || 'Contato sem nome'}
                  </h3>
                  <div className="mt-1 space-y-0.5 text-xs text-neutral-500">
                    {l.telefone && <div>{l.telefone}</div>}
                    {l.email && <div>{l.email}</div>}
                  </div>
                </div>
                {l.mensagem && (
                  <p className="rounded-2xl bg-[#faf9f7] p-3 text-xs text-neutral-600 leading-relaxed line-clamp-3">
                    &ldquo;{l.mensagem}&rdquo;
                  </p>
                )}
              </div>

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => void converterLead(l)}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-full bg-[#1c2026] hover:bg-[#e07a5f] text-white py-2 text-xs font-medium transition cursor-pointer"
                >
                  <UserCheck className="w-3.5 h-3.5" />
                  Virar cliente
                </button>
                <button
                  type="button"
                  onClick={() => void arquivarLead(l.id)}
                  title="Arquivar contato"
                  className="p-2 rounded-full border border-black/10 text-neutral-500 hover:text-red-600 hover:border-red-200 transition cursor-pointer"
                >
                  <Archive className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Lista de clientes */}
          <section className="lg:col-span-7 card-superficie rounded-[26px] p-5">
            {!carregando && clientes.length === 0 ? (
              <div className="py-12 text-center">
                <User className="w-8 h-8 mx-auto text-[#e07a5f] mb-2" />
                <p className="text-sm font-semibold text-[#1c2026]">Nenhum cliente encontrado</p>
                <p className="text-xs text-neutral-500 mt-1">
                  Cadastre o primeiro cliente ou converta um contato vindo da landing.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-black/[0.05]">
                {clientes.map((c) => {
                  const ativo = selecionadoId === c.id;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setSelecionadoId(c.id)}
                      className={`w-full text-left px-3.5 py-3.5 rounded-2xl flex items-center justify-between gap-3 transition cursor-pointer ${
                        ativo ? 'bg-[#f8eadc]/60' : 'hover:bg-[#faf9f7]'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          className={`w-10 h-10 rounded-full text-xs font-semibold flex items-center justify-center shrink-0 ${tomAvatar(c.nome)}`}
                        >
                          {iniciais(c.nome)}
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-sm text-[#1c2026] truncate">{c.nome}</span>
                            <span className="rounded-full bg-[#f3f1ec] px-2 py-0.5 text-[10px] font-semibold text-neutral-600">
                              {c.tipo_pessoa}
                            </span>
                          </div>
                          <div className="text-xs text-neutral-500 truncate mt-0.5">
                            {[formatarCpfCnpj(c.cpf_cnpj), c.telefone || c.email]
                              .filter((x) => x && x !== '—')
                              .join(' · ') || 'Sem documento/contato'}
                          </div>
                        </div>
                      </div>
                      <span className="text-xs font-medium text-neutral-400 shrink-0">Ficha →</span>
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          {/* Ficha do cliente (Ref 3 detail drawer) */}
          <aside className="lg:col-span-5 card-superficie rounded-[26px] p-6 space-y-5">
            {!ficha ? (
              <div className="py-16 text-center text-xs text-neutral-400">
                Selecione um cliente para abrir a ficha completa.
              </div>
            ) : (
              <>
                <div className="flex items-start gap-3.5 pb-4 border-b border-black/[0.06]">
                  <span
                    className={`w-12 h-12 rounded-2xl text-sm font-semibold flex items-center justify-center shrink-0 ${tomAvatar(ficha.cliente.nome)}`}
                  >
                    {ficha.cliente.tipo_pessoa === 'PJ' ? (
                      <Building2 className="w-5 h-5" />
                    ) : (
                      iniciais(ficha.cliente.nome)
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <h2 className="text-lg font-semibold text-[#1c2026] leading-tight">
                      {ficha.cliente.nome}
                    </h2>
                    <div className="text-xs text-neutral-500 mt-1 tabular-nums">
                      {ficha.cliente.tipo_pessoa} · {formatarCpfCnpj(ficha.cliente.cpf_cnpj)}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-2 text-xs text-neutral-600">
                  {ficha.cliente.telefone && (
                    <div className="flex items-center gap-2">
                      <Phone className="w-3.5 h-3.5 text-neutral-400" />
                      <span>{ficha.cliente.telefone}</span>
                    </div>
                  )}
                  {ficha.cliente.email && (
                    <div className="flex items-center gap-2">
                      <Mail className="w-3.5 h-3.5 text-neutral-400" />
                      <span>{ficha.cliente.email}</span>
                    </div>
                  )}
                  {ficha.cliente.observacoes && (
                    <div className="mt-1 rounded-2xl bg-[#faf9f7] p-3 text-xs text-neutral-600 leading-relaxed">
                      {ficha.cliente.observacoes}
                    </div>
                  )}
                </div>

                {/* Processos do cliente */}
                <div className="space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-[#1c2026]">
                    <Briefcase className="w-3.5 h-3.5 text-[#e07a5f]" />
                    Processos ({ficha.processos.length})
                  </div>
                  {ficha.processos.length === 0 ? (
                    <p className="text-xs text-neutral-400">Nenhum processo vinculado.</p>
                  ) : (
                    <ul className="space-y-1.5">
                      {ficha.processos.map((p) => (
                        <li
                          key={p.id}
                          className="rounded-xl bg-[#faf9f7] px-3 py-2 flex items-center justify-between text-xs"
                        >
                          <span className="font-mono font-medium text-[#1c2026]">{p.numero_cnj}</span>
                          <span className="rounded-full bg-[#dde9fb] text-[#28538e] px-2 py-0.5 text-[10px] font-semibold uppercase">
                            {p.tribunal || p.polo}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                {/* Documentos pendentes do cliente */}
                <div className="space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-[#1c2026]">
                    <FileText className="w-3.5 h-3.5 text-[#28538e]" />
                    Documentos solicitados ({ficha.documentos_pendentes.length})
                  </div>
                  {ficha.documentos_pendentes.length === 0 ? (
                    <p className="text-xs text-neutral-400">Nenhuma pendência documental.</p>
                  ) : (
                    <ul className="space-y-1.5">
                      {ficha.documentos_pendentes.map((d) => (
                        <li
                          key={d.id}
                          className="rounded-xl bg-[#faf9f7] px-3 py-2 flex items-center justify-between text-xs"
                        >
                          <span className="text-[#1c2026]">{d.descricao}</span>
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                              d.situacao === 'recebido'
                                ? 'bg-[#dff2ea] text-[#1e6a52]'
                                : 'bg-[#f8eadc] text-[#9a4a33]'
                            }`}
                          >
                            {d.situacao === 'recebido' ? (
                              <span className="inline-flex items-center gap-0.5">
                                <Check className="w-2.5 h-2.5" /> Recebido
                              </span>
                            ) : (
                              'Pendente'
                            )}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                {/* Ações LGPD (#30) */}
                <div className="pt-4 border-t border-black/[0.06] space-y-2.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-neutral-400">
                    Privacidade (LGPD)
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => void exportarLgpd(ficha.cliente)}
                      className="inline-flex items-center gap-1.5 rounded-full border border-black/10 bg-white hover:border-[#e07a5f] px-3 py-1.5 text-xs font-medium text-[#1c2026] transition cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Exportar dados (JSON)
                    </button>
                    {sessao.permissoes.admin && (
                      <button
                        type="button"
                        onClick={() => setConfirmarLgpd((v) => !v)}
                        className="inline-flex items-center gap-1.5 rounded-full border border-red-200 bg-red-50/70 hover:bg-red-100 px-3 py-1.5 text-xs font-medium text-red-700 transition cursor-pointer"
                      >
                        <ShieldAlert className="w-3.5 h-3.5" />
                        Anonimizar (LGPD)
                      </button>
                    )}
                  </div>
                  {confirmarLgpd && (
                    <div className="rounded-2xl bg-red-50 border border-red-200 p-3.5 space-y-2.5 text-xs text-red-900">
                      <p className="leading-relaxed">
                        Remove nome, CPF/CNPJ, telefone e e-mail de <strong>{ficha.cliente.nome}</strong> e desativa o cadastro (mantendo registros processuais por dever legal de guarda). Ação registrada na auditoria.
                      </p>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => void anonimizarLgpd(ficha.cliente)}
                          className="rounded-full bg-red-600 hover:bg-red-700 text-white px-3.5 py-1.5 font-medium cursor-pointer"
                        >
                          Confirmar anonimização
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmarLgpd(false)}
                          className="rounded-full border border-red-200 bg-white px-3 py-1.5 text-red-700 cursor-pointer"
                        >
                          Cancelar
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </>
            )}
          </aside>
        </div>
      )}

      {/* Modal: Novo cliente */}
      {modalNovo && (
        <div className="fixed inset-0 z-50 bg-black/35 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-[26px] bg-white p-6 shadow-xl border border-black/10 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-semibold text-[#1c2026]">Cadastrar cliente</h3>
              <button
                type="button"
                onClick={() => setModalNovo(false)}
                className="p-1.5 rounded-full hover:bg-neutral-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={criarCliente} className="space-y-3.5">
              <div className="inline-flex rounded-full bg-[#f3f1ec] p-1 text-xs font-medium">
                {(['PF', 'PJ'] as const).map((tp) => (
                  <button
                    key={tp}
                    type="button"
                    onClick={() => setTipoPessoa(tp)}
                    className={`px-3.5 py-1.5 rounded-full cursor-pointer ${
                      tipoPessoa === tp ? 'bg-[#1c2026] text-white' : 'text-neutral-600'
                    }`}
                  >
                    {tp === 'PF' ? 'Pessoa Física' : 'Pessoa Jurídica'}
                  </button>
                ))}
              </div>
              <div>
                <label className="block text-xs font-medium text-neutral-600 mb-1">Nome completo / Razão social</label>
                <input
                  required
                  value={nome}
                  onChange={(e) => setNome(e.target.value)}
                  placeholder="Ex.: Clara Mendes"
                  className="w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3.5 py-2.5 text-sm focus:outline-none focus:bg-white focus:border-[#e07a5f]"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-600 mb-1">
                    {tipoPessoa === 'PF' ? 'CPF (opcional)' : 'CNPJ (opcional)'}
                  </label>
                  <input
                    value={cpfCnpj}
                    onChange={(e) => setCpfCnpj(e.target.value)}
                    placeholder={tipoPessoa === 'PF' ? '000.000.000-00' : '00.000.000/0001-00'}
                    className="w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3.5 py-2.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-600 mb-1">Telefone</label>
                  <input
                    value={telefone}
                    onChange={(e) => setTelefone(e.target.value)}
                    placeholder="(11) 99999-0000"
                    className="w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3.5 py-2.5 text-sm"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-neutral-600 mb-1">E-mail</label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="cliente@exemplo.test"
                  className="w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3.5 py-2.5 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-neutral-600 mb-1">Observações</label>
                <textarea
                  rows={2}
                  value={observacoes}
                  onChange={(e) => setObservacoes(e.target.value)}
                  className="w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3.5 py-2.5 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalNovo(false)}
                  className="rounded-full border border-black/10 px-4 py-2 text-xs font-medium text-neutral-600 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={salvando}
                  className="rounded-full bg-[#e07a5f] hover:bg-[#c46247] text-white px-5 py-2 text-xs font-medium transition cursor-pointer disabled:opacity-60"
                >
                  {salvando ? 'Salvando...' : 'Salvar cliente'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

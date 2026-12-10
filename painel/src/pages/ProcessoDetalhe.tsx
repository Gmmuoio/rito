// Seções extras do detalhe do processo (capa, clientes, resumo ao cliente, equipe), modais de edição e importação
// e o card de monitoramento. Usadas por Processos.tsx.
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import {
  Activity,
  AlertTriangle,
  Archive,
  FileText,
  Gavel,
  Link2,
  Loader2,
  MessageCircle,
  Send,
  Share2,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import {
  equipeApi,
  ErroApi,
  type Cliente,
  type MembroEquipe,
  type ProcessoResumo,
  type SessaoRito,
} from '../lib/api';
import {
  processosExtraApi,
  type AcessoProcesso,
  type CapaProcesso,
  type ClienteDoProcesso,
  type EnvolvidosProcesso,
  type Polo,
  type ResultadoImportacao,
  type ResumoCliente,
  type SituacaoMonitoramento,
} from '../lib/api-processos-extra';
import { formatarDataCurta, formatarDataDiaMes, iniciais, tomAvatar } from '../lib/format';

const msgErro = (err: unknown, padrao: string) => (err instanceof ErroApi ? err.message : padrao);

const BTN_PRIMARIO =
  'inline-flex items-center gap-1.5 rounded-full bg-[#1c2026] hover:bg-black text-white px-4 py-2 text-xs font-medium transition cursor-pointer disabled:opacity-60';
const BTN_SECUNDARIO =
  'inline-flex items-center gap-1.5 rounded-full border border-black/10 px-3 py-1.5 text-xs font-medium text-neutral-700 hover:border-black/25 cursor-pointer disabled:opacity-60';
const INPUT =
  'w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3.5 py-2.5 text-sm focus:outline-none focus:bg-white focus:border-black/30';
const ROTULO_POLO: Record<string, string> = { ativo: 'Polo ativo', passivo: 'Polo passivo', terceiro: 'Terceiro' };

function Erro({ texto }: { texto: string | null }) {
  if (!texto) return null;
  return (
    <div className="flex items-start gap-2.5 rounded-2xl bg-red-50 border border-red-200 p-3 text-xs text-red-800">
      <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
      <span>{texto}</span>
    </div>
  );
}

function Sucesso({ texto, onFechar }: { texto: string | null; onFechar: () => void }) {
  if (!texto) return null;
  return (
    <div className="flex items-center justify-between gap-2 rounded-2xl bg-[#dff2ea] border border-[#bde3d3] px-3.5 py-2.5 text-xs font-medium text-[#174f3d]">
      <span>{texto}</span>
      <button type="button" onClick={onFechar} className="cursor-pointer">
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}

function Titulo({ icone, children, extra }: { icone: ReactNode; children: ReactNode; extra?: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <h3 className="flex items-center gap-1.5 text-sm font-semibold text-[#1c2026]">
        {icone}
        {children}
      </h3>
      {extra}
    </div>
  );
}

function Campo({ rotulo, valor }: { rotulo: string; valor: ReactNode }) {
  return (
    <div className="rounded-2xl bg-[#faf9f7] border border-black/[0.05] px-3.5 py-2.5">
      <div className="text-[10px] font-semibold uppercase tracking-wider text-neutral-400">{rotulo}</div>
      <div className="text-xs text-[#1c2026] mt-0.5 break-words">{valor || '—'}</div>
    </div>
  );
}

function Modal({ titulo, onFechar, children }: { titulo: string; onFechar: () => void; children: ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 bg-black/35 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-[26px] bg-white p-6 shadow-xl border border-black/10 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-lg font-semibold text-[#1c2026]">{titulo}</h3>
          <button type="button" onClick={onFechar} className="p-1.5 rounded-full hover:bg-neutral-100 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- Capa e envolvidos (exigirJuridico)
const ROTULO_SITUACAO: Record<CapaProcesso['situacao'], string> = {
  ativo: 'Ativo',
  arquivado: 'Arquivado',
  desconhecida: 'Desconhecida',
};

export function SecaoCapa({ processoId }: { processoId: number }) {
  const [capa, setCapa] = useState<CapaProcesso | null>(null);
  const [envolvidos, setEnvolvidos] = useState<EnvolvidosProcesso | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(true);

  useEffect(() => {
    let vivo = true;
    setCarregando(true);
    setErro(null);
    Promise.all([processosExtraApi.capa(processoId), processosExtraApi.envolvidos(processoId)])
      .then(([c, e]) => {
        if (!vivo) return;
        setCapa(c.capa);
        setEnvolvidos(e);
      })
      .catch((err) => vivo && setErro(msgErro(err, 'Erro ao carregar a capa do processo.')))
      .finally(() => vivo && setCarregando(false));
    return () => {
      vivo = false;
    };
  }, [processoId]);

  if (carregando) return <Carregando />;
  return (
    <div className="space-y-4">
      <Erro texto={erro} />
      {capa && (
        <div className="space-y-2.5">
          <Titulo icone={<Gavel className="w-4 h-4 text-neutral-500" />}>Capa</Titulo>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <Campo rotulo="Classe" valor={capa.classe ? `${capa.classe.nome}${capa.classe.codigo ? ` (${capa.classe.codigo})` : ''}` : null} />
            <Campo rotulo="Órgão julgador" valor={capa.orgao_julgador} />
            <Campo rotulo="Tribunal · segmento" valor={[capa.tribunal?.toUpperCase(), capa.segmento].filter(Boolean).join(' · ')} />
            <Campo rotulo="Grau · instâncias" valor={[capa.grau, capa.instancias.length ? capa.instancias.join(', ') : null].filter(Boolean).join(' · ')} />
            <Campo rotulo="Ajuizamento" valor={capa.data_ajuizamento ? formatarDataCurta(capa.data_ajuizamento) : null} />
            <Campo
              rotulo="Situação (estimada)"
              valor={`${ROTULO_SITUACAO[capa.situacao] ?? capa.situacao}${capa.segredo_justica ? ' · segredo de justiça' : ''}`}
            />
            <Campo rotulo="Sistema · formato" valor={[capa.sistema, capa.formato].filter(Boolean).join(' · ')} />
            <Campo
              rotulo="Movimentações · publicações DJEN"
              valor={`${capa.movimentacoes.quantidade}${capa.movimentacoes.ultima_em ? ` (última ${formatarDataDiaMes(capa.movimentacoes.ultima_em)})` : ''} · ${capa.publicacoes_djen.quantidade}${capa.publicacoes_djen.ultima_em ? ` (última ${formatarDataDiaMes(capa.publicacoes_djen.ultima_em)})` : ''}`}
            />
          </div>
          {capa.assuntos.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {capa.assuntos.map((a, i) => (
                <span key={`${a.codigo}-${i}`} className="rounded-full bg-[var(--r-sup-3)] text-[var(--r-tinta)] px-2.5 py-0.5 text-[11px] font-medium">
                  {a.nome}
                  {a.codigo ? ` · ${a.codigo}` : ''}
                </span>
              ))}
            </div>
          )}
          <p className="text-[11px] text-neutral-500">
            Fontes: {capa.fontes.join(', ')}. Não disponível nas fontes públicas: {capa.nao_disponivel.join(', ')}.
          </p>
        </div>
      )}

      {envolvidos && (
        <div className="space-y-2.5">
          <Titulo icone={<Users className="w-4 h-4 text-neutral-500" />}>Partes e advogados</Titulo>
          {envolvidos.aviso && (
            <div className="rounded-2xl border border-dashed border-black/10 p-4 text-center text-xs text-neutral-500">
              {envolvidos.aviso}
            </div>
          )}
          {envolvidos.partes.length > 0 && (
            <ul className="space-y-1.5">
              {envolvidos.partes.map((p, i) => (
                <li key={`${p.nome}-${i}`} className="flex items-center justify-between gap-2 rounded-2xl bg-[#faf9f7] border border-black/[0.05] px-3.5 py-2 text-xs">
                  <span className="font-medium text-[#1c2026] truncate">{p.nome}</span>
                  <span className="text-[11px] text-neutral-500 shrink-0">
                    {p.polo ? ROTULO_POLO[p.polo] ?? p.polo : 'Polo não informado'} · {p.publicacoes} publ.
                  </span>
                </li>
              ))}
            </ul>
          )}
          {envolvidos.advogados.length > 0 && (
            <ul className="space-y-1.5">
              {envolvidos.advogados.map((a, i) => (
                <li key={`${a.oab ?? a.nome}-${i}`} className="flex items-center justify-between gap-2 rounded-2xl border border-black/[0.06] px-3.5 py-2 text-xs">
                  <span className="text-[#1c2026] truncate">{a.nome || 'Advogado(a)'}</span>
                  <span className="text-[11px] text-neutral-500 shrink-0 font-mono">{a.oab ? `OAB ${a.oab}` : 'sem OAB'}</span>
                </li>
              ))}
            </ul>
          )}
          <p className="text-[11px] text-neutral-500">Fonte: {envolvidos.fonte}.</p>
        </div>
      )}
    </div>
  );
}

function Carregando() {
  return (
    <div className="py-8 flex items-center justify-center text-xs text-neutral-400 gap-2">
      <Loader2 className="w-4 h-4 animate-spin" /> Carregando...
    </div>
  );
}

// ---------------------------------------------------------------- Clientes do processo
export function SecaoClientes({
  processo,
  clientes,
  sessao,
  onAlterado,
}: {
  processo: ProcessoResumo;
  clientes: Cliente[];
  sessao: SessaoRito;
  onAlterado: () => void;
}) {
  const advogado = sessao.permissoes.advogado;
  const vinculados = processo.clientes as Array<ProcessoResumo['clientes'][number] & Partial<ClienteDoProcesso>>;
  const [clienteId, setClienteId] = useState('');
  const [polo, setPolo] = useState<Polo>('ativo');
  const [consulta, setConsulta] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);

  const disponiveis = clientes.filter((c) => c.ativo && !vinculados.some((v) => v.id === c.id));

  async function executar(acao: () => Promise<unknown>, sucesso: string, falha: string): Promise<boolean> {
    setOcupado(true);
    setErro(null);
    setAviso(null);
    try {
      await acao();
      setAviso(sucesso);
      onAlterado();
      return true;
    } catch (err) {
      setErro(msgErro(err, falha));
      return false;
    } finally {
      setOcupado(false);
    }
  }

  function vincular(e: FormEvent) {
    e.preventDefault();
    if (!clienteId) return;
    void executar(
      () =>
        processosExtraApi.vincularCliente(processo.id, {
          cliente_id: Number(clienteId),
          polo,
          ...(advogado ? { whatsapp_consulta: consulta } : {}),
        }),
      'Cliente vinculado ao processo.',
      'Erro ao vincular cliente.',
    ).then((ok) => {
      if (!ok) return;
      setClienteId('');
      setConsulta(false);
    });
  }

  return (
    <div className="space-y-3">
      <Titulo icone={<Users className="w-4 h-4 text-neutral-500" />}>Clientes do processo ({vinculados.length})</Titulo>
      <Sucesso texto={aviso} onFechar={() => setAviso(null)} />
      <Erro texto={erro} />

      {vinculados.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-black/10 p-4 text-center text-xs text-neutral-500">
          Nenhum cliente vinculado.
        </div>
      ) : (
        <ul className="space-y-2">
          {vinculados.map((c) => (
            <li key={c.id} className="rounded-2xl bg-[#faf9f7] border border-black/[0.05] px-3.5 py-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className={`w-7 h-7 rounded-full text-[10px] font-semibold flex items-center justify-center shrink-0 ${tomAvatar(c.nome)}`}>
                    {iniciais(c.nome)}
                  </span>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[#1c2026] truncate">{c.nome}</div>
                    <div className="text-[11px] text-neutral-500">
                      {ROTULO_POLO[c.polo] ?? c.polo}
                      {c.whatsapp_autorizado === false && ' · sem aceite do WhatsApp'}
                      {c.whatsapp_autorizado === true && ' · aceitou o WhatsApp'}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={ocupado}
                  title="Desvincular cliente"
                  onClick={() => {
                    if (!window.confirm(`Desvincular ${c.nome} deste processo?`)) return;
                    void executar(
                      () => processosExtraApi.desvincularCliente(processo.id, c.id),
                      'Cliente desvinculado.',
                      'Erro ao desvincular cliente.',
                    );
                  }}
                  className="p-1.5 rounded-full text-neutral-400 hover:text-red-700 hover:bg-red-50 cursor-pointer disabled:opacity-60"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
              {advogado ? (
                <label className="mt-2 flex items-center gap-2 text-[11px] text-neutral-600 cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={ocupado}
                    checked={!!c.whatsapp_consulta}
                    onChange={(e) =>
                      void executar(
                        () => processosExtraApi.atualizarCliente(processo.id, c.id, { whatsapp_consulta: e.target.checked }),
                        e.target.checked
                          ? `${c.nome} pode consultar este processo pelo WhatsApp.`
                          : `${c.nome} não consulta mais este processo pelo WhatsApp.`,
                        'Erro ao alterar a consulta pelo WhatsApp.',
                      )
                    }
                    className="accent-[#1c2026]"
                  />
                  Pode consultar este processo pelo WhatsApp
                </label>
              ) : (
                c.whatsapp_consulta && <div className="mt-1.5 text-[11px] text-[#174f3d]">Consulta pelo WhatsApp liberada</div>
              )}
            </li>
          ))}
        </ul>
      )}

      <form onSubmit={vincular} className="rounded-2xl border border-black/[0.06] p-3 space-y-2">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <select value={clienteId} onChange={(e) => setClienteId(e.target.value)} className="w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3 py-2 text-xs">
            <option value="">Escolha um cliente...</option>
            {disponiveis.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nome}
              </option>
            ))}
          </select>
          <select value={polo} onChange={(e) => setPolo(e.target.value as Polo)} className="w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3 py-2 text-xs">
            <option value="ativo">Polo ativo (autor)</option>
            <option value="passivo">Polo passivo (réu)</option>
            <option value="terceiro">Terceiro</option>
          </select>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          {advogado ? (
            <label className="flex items-center gap-2 text-[11px] text-neutral-600 cursor-pointer">
              <input type="checkbox" checked={consulta} onChange={(e) => setConsulta(e.target.checked)} className="accent-[#1c2026]" />
              Liberar consulta pelo WhatsApp
            </label>
          ) : (
            <span />
          )}
          <button type="submit" disabled={ocupado || !clienteId} className={BTN_PRIMARIO}>
            <Link2 className="w-3.5 h-3.5" />
            Vincular
          </button>
        </div>
      </form>
    </div>
  );
}

// ---------------------------------------------------------------- Resumo para o cliente (exigirAdvogado)
export function SecaoResumoCliente({ processoId }: { processoId: number }) {
  const [resumo, setResumo] = useState<ResumoCliente | null>(null);
  const [texto, setTexto] = useState('');
  const [clienteId, setClienteId] = useState('');
  const [gerando, setGerando] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [confirmando, setConfirmando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);

  useEffect(() => {
    setResumo(null);
    setTexto('');
    setClienteId('');
    setConfirmando(false);
    setErro(null);
    setAviso(null);
  }, [processoId]);

  async function gerar() {
    setGerando(true);
    setErro(null);
    setAviso(null);
    setConfirmando(false);
    try {
      const r = await processosExtraApi.resumoCliente(processoId);
      setResumo(r);
      setTexto(r.texto);
      const primeiro = r.clientes.find((c) => c.pode_enviar) ?? r.clientes[0];
      setClienteId(primeiro ? String(primeiro.id) : '');
    } catch (err) {
      setErro(msgErro(err, 'Erro ao gerar o resumo para o cliente.'));
    } finally {
      setGerando(false);
    }
  }

  async function enviar() {
    if (!clienteId || !texto.trim()) return;
    setEnviando(true);
    setErro(null);
    try {
      await processosExtraApi.avisarCliente(processoId, Number(clienteId), texto.trim());
      const nome = resumo?.clientes.find((c) => String(c.id) === clienteId)?.nome ?? 'o cliente';
      setAviso(`Mensagem enviada pelo WhatsApp para ${nome}.`);
      setConfirmando(false);
    } catch (err) {
      setErro(msgErro(err, 'Erro ao enviar pelo WhatsApp.'));
      setConfirmando(false);
    } finally {
      setEnviando(false);
    }
  }

  const escolhido = resumo?.clientes.find((c) => String(c.id) === clienteId);

  return (
    <div className="space-y-3">
      <Titulo
        icone={<MessageCircle className="w-4 h-4 text-neutral-500" />}
        extra={
          <button type="button" disabled={gerando} onClick={() => void gerar()} className={BTN_SECUNDARIO}>
            {gerando ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileText className="w-3.5 h-3.5" />}
            {resumo ? 'Gerar de novo' : 'Gerar resumo'}
          </button>
        }
      >
        Resumo para o cliente
      </Titulo>
      <p className="text-[11px] text-neutral-500">
        Rascunho em linguagem simples com os fatos do DataJud e do DJEN. Revise antes de enviar. O envio pelo WhatsApp só
        funciona se o cliente deu o aceite (marcado no cadastro dele) e o WhatsApp do escritório estiver conectado.
      </p>
      <Sucesso texto={aviso} onFechar={() => setAviso(null)} />
      <Erro texto={erro} />

      {resumo && (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${
                resumo.fonte === 'ia' ? 'bg-[var(--r-sup-3)] text-[var(--r-tinta)]' : 'bg-[#f1efe9] text-neutral-600'
              }`}
            >
              {resumo.fonte === 'ia' ? 'Reescrito pela IA' : 'Texto-modelo (sem IA)'}
            </span>
            {resumo.sigilo && (
              <span className="rounded-full bg-[#f3f1ec] text-[var(--r-acento)] px-2.5 py-0.5 text-[10px] font-semibold">
                Segredo de justiça
              </span>
            )}
          </div>
          <div className={`rounded-2xl px-3.5 py-2.5 text-xs ${resumo.sigilo ? 'bg-red-50 border border-red-200 text-red-800' : 'bg-[#f8eadc]/60 text-[var(--r-acento)]'}`}>
            {resumo.aviso}
          </div>
          <textarea rows={8} value={texto} onChange={(e) => setTexto(e.target.value)} className={INPUT} />

          {resumo.clientes.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-black/10 p-3 text-center text-xs text-neutral-500">
              Vincule um cliente ao processo para poder enviar.
            </div>
          ) : (
            <div className="space-y-2">
              <select
                value={clienteId}
                onChange={(e) => {
                  setClienteId(e.target.value);
                  setConfirmando(false);
                }}
                className="w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3 py-2 text-xs"
              >
                {resumo.clientes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nome}
                    {c.pode_enviar ? '' : ` (${c.motivo ?? 'não pode receber'})`}
                  </option>
                ))}
              </select>
              {escolhido && !escolhido.pode_enviar && (
                <p className="text-[11px] text-[var(--r-acento)]">
                  Envio provavelmente recusado: {escolhido.motivo ?? 'cliente não pode receber'}.
                </p>
              )}
              {!confirmando ? (
                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={!clienteId || !texto.trim()}
                    onClick={() => setConfirmando(true)}
                    className={BTN_PRIMARIO}
                  >
                    <Send className="w-3.5 h-3.5" />
                    Enviar pelo WhatsApp
                  </button>
                </div>
              ) : (
                <div className="rounded-2xl border border-black/20 bg-[#f8eadc]/45 p-3 space-y-2">
                  <p className="text-xs text-[#1c2026]">
                    Enviar este texto agora para <strong>{escolhido?.nome}</strong> pelo WhatsApp do escritório? A mensagem
                    não pode ser desfeita depois de enviada.
                  </p>
                  <div className="flex justify-end gap-2">
                    <button type="button" onClick={() => setConfirmando(false)} className={BTN_SECUNDARIO}>
                      Cancelar
                    </button>
                    <button type="button" disabled={enviando} onClick={() => void enviar()} className={BTN_PRIMARIO}>
                      {enviando ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                      Confirmar envio
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- Equipe: quem vê + compartilhar
const ROTULO_MOTIVO: Record<string, string> = {
  responsavel: 'Responsável',
  todos: 'Vê todos os processos',
  compartilhado: 'Compartilhado',
  selecao: 'Liberado pelo responsável do escritório',
};

export function SecaoEquipe({ processoId, sessao }: { processoId: number; sessao: SessaoRito }) {
  const advogado = sessao.permissoes.advogado;
  const [acessos, setAcessos] = useState<AcessoProcesso[]>([]);
  const [equipe, setEquipe] = useState<MembroEquipe[]>([]);
  const [usuarioId, setUsuarioId] = useState('');
  const [mensagem, setMensagem] = useState('');
  const [carregando, setCarregando] = useState(true);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);

  async function carregar() {
    setErro(null);
    try {
      const [a, e] = await Promise.all([
        processosExtraApi.acessos(processoId),
        advogado ? equipeApi.listar().catch(() => ({ equipe: [] as MembroEquipe[] })) : Promise.resolve({ equipe: [] as MembroEquipe[] }),
      ]);
      setAcessos(a.acessos);
      setEquipe(e.equipe);
    } catch (err) {
      setErro(msgErro(err, 'Erro ao carregar quem vê o processo.'));
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => {
    setCarregando(true);
    setAviso(null);
    void carregar();
  }, [processoId]);

  // a API só aceita compartilhar com advogado/dono ativo, e não consigo mesmo
  const alvos = equipe.filter(
    (m) => m.ativo && (m.papel === 'dono' || m.papel === 'advogado') && m.id !== sessao.usuario.id && !acessos.some((a) => a.id === m.id),
  );

  async function compartilhar(e: FormEvent) {
    e.preventDefault();
    if (!usuarioId) return;
    setOcupado(true);
    setErro(null);
    try {
      await processosExtraApi.compartilhar(processoId, Number(usuarioId), mensagem.trim());
      setAviso('Processo compartilhado. Aparece no Radar de quem recebeu.');
      setUsuarioId('');
      setMensagem('');
      await carregar();
    } catch (err) {
      setErro(msgErro(err, 'Erro ao compartilhar o processo.'));
    } finally {
      setOcupado(false);
    }
  }

  async function desfazer(a: AcessoProcesso) {
    if (!window.confirm(`Desfazer o compartilhamento com ${a.nome}?`)) return;
    setOcupado(true);
    setErro(null);
    try {
      await processosExtraApi.descompartilhar(processoId, a.id);
      setAviso('Compartilhamento desfeito.');
      await carregar();
    } catch (err) {
      setErro(msgErro(err, 'Erro ao desfazer o compartilhamento.'));
    } finally {
      setOcupado(false);
    }
  }

  if (carregando) return <Carregando />;
  return (
    <div className="space-y-3">
      <Titulo icone={<Share2 className="w-4 h-4 text-neutral-500" />}>Quem vê este processo</Titulo>
      <Sucesso texto={aviso} onFechar={() => setAviso(null)} />
      <Erro texto={erro} />
      <ul className="space-y-1.5">
        {acessos.map((a) => {
          const podeDesfazer =
            advogado &&
            a.motivo === 'compartilhado' &&
            (sessao.usuario.papel === 'dono' || a.concedido_por === sessao.usuario.id || a.id === sessao.usuario.id);
          return (
            <li key={a.id} className="flex items-center justify-between gap-2 rounded-2xl bg-[#faf9f7] border border-black/[0.05] px-3.5 py-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className={`w-7 h-7 rounded-full text-[10px] font-semibold flex items-center justify-center shrink-0 ${tomAvatar(a.nome)}`}>
                  {iniciais(a.nome)}
                </span>
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-[#1c2026] truncate">{a.nome}</div>
                  <div className="text-[11px] text-neutral-500 truncate">
                    {ROTULO_MOTIVO[a.motivo ?? ''] ?? a.motivo ?? '—'}
                    {a.concedido_por_nome && ` por ${a.concedido_por_nome}`}
                    {a.mensagem && ` · "${a.mensagem}"`}
                  </div>
                </div>
              </div>
              {podeDesfazer && (
                <button type="button" disabled={ocupado} onClick={() => void desfazer(a)} className={BTN_SECUNDARIO}>
                  Desfazer
                </button>
              )}
            </li>
          );
        })}
      </ul>

      {advogado && (
        <form onSubmit={compartilhar} className="rounded-2xl border border-black/[0.06] p-3 space-y-2">
          <div className="text-xs font-medium text-neutral-600">Compartilhar com um advogado da equipe</div>
          {alvos.length === 0 ? (
            <p className="text-[11px] text-neutral-500">
              Nenhum outro advogado disponível. Estagiários são liberados pelo responsável do escritório em Equipe.
            </p>
          ) : (
            <>
              <select value={usuarioId} onChange={(e) => setUsuarioId(e.target.value)} className="w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3 py-2 text-xs">
                <option value="">Escolha um advogado...</option>
                {alvos.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.nome} ({m.papel_rotulo})
                  </option>
                ))}
              </select>
              <input
                value={mensagem}
                maxLength={500}
                onChange={(e) => setMensagem(e.target.value)}
                placeholder="Mensagem (opcional)"
                className="w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3 py-2 text-xs focus:outline-none focus:bg-white focus:border-black/30"
              />
              <div className="flex justify-end">
                <button type="submit" disabled={ocupado || !usuarioId} className={BTN_PRIMARIO}>
                  <Share2 className="w-3.5 h-3.5" />
                  Compartilhar
                </button>
              </div>
            </>
          )}
        </form>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- Editar / arquivar (exigirAdvogado)
export function ModalEditarProcesso({
  processo,
  onFechar,
  onSalvo,
  onArquivado,
}: {
  processo: ProcessoResumo;
  onFechar: () => void;
  onSalvo: (mensagem: string) => void;
  onArquivado: (mensagem: string) => void;
}) {
  const [equipe, setEquipe] = useState<MembroEquipe[]>([]);
  const [monitorar, setMonitorar] = useState(!!processo.monitoramento?.ligado);
  const [responsavelId, setResponsavelId] = useState(processo.responsavel ? String(processo.responsavel.id) : '');
  const [anotacoes, setAnotacoes] = useState(processo.anotacoes ?? '');
  const [salvando, setSalvando] = useState(false);
  const [confirmarArquivo, setConfirmarArquivo] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    equipeApi
      .listar()
      .then((r) => setEquipe(r.equipe.filter((m) => m.ativo)))
      .catch((err) => setErro(msgErro(err, 'Erro ao carregar a equipe.')));
  }, []);

  async function salvar(e: FormEvent) {
    e.preventDefault();
    const dados: { anotacoes?: string | null; responsavel_id?: number; monitorar?: boolean } = {};
    if (monitorar !== !!processo.monitoramento?.ligado) dados.monitorar = monitorar;
    if (responsavelId && Number(responsavelId) !== processo.responsavel?.id) dados.responsavel_id = Number(responsavelId);
    if (anotacoes !== (processo.anotacoes ?? '')) dados.anotacoes = anotacoes.trim() || null;
    if (Object.keys(dados).length === 0) {
      onFechar();
      return;
    }
    setSalvando(true);
    setErro(null);
    try {
      await processosExtraApi.editar(processo.id, dados);
      onSalvo('Processo atualizado.');
    } catch (err) {
      setErro(msgErro(err, 'Erro ao salvar o processo.'));
    } finally {
      setSalvando(false);
    }
  }

  async function arquivar() {
    setSalvando(true);
    setErro(null);
    try {
      await processosExtraApi.arquivar(processo.id);
      onArquivado(`Processo ${processo.numero_cnj} arquivado. O monitoramento parou e o histórico foi guardado.`);
    } catch (err) {
      setErro(msgErro(err, 'Erro ao arquivar o processo.'));
      setSalvando(false);
    }
  }

  return (
    <Modal titulo="Editar processo" onFechar={onFechar}>
      <p className="font-mono text-sm font-semibold text-[#1c2026]">{processo.numero_cnj}</p>
      <Erro texto={erro} />
      <form onSubmit={salvar} className="space-y-3.5">
        <label className={`flex items-start gap-2.5 rounded-2xl border border-black/10 bg-[#faf9f7] p-3 ${processo.tribunal ? 'cursor-pointer' : 'opacity-60'}`}>
          <input
            type="checkbox"
            checked={monitorar}
            disabled={!processo.tribunal && !monitorar}
            onChange={(e) => setMonitorar(e.target.checked)}
            className="mt-0.5 accent-[#1c2026]"
          />
          <span>
            <span className="block text-xs font-medium text-[#1c2026]">Monitorar no DataJud</span>
            <span className="block text-[11px] text-neutral-500">
              {processo.tribunal
                ? 'A rotina consulta o processo 1 a 2 vezes por dia e avisa as novidades no Radar.'
                : 'Este tribunal não está na API pública do DataJud.'}
            </span>
          </span>
        </label>

        <div>
          <label className="block text-xs font-medium text-neutral-600 mb-1">Responsável</label>
          <select value={responsavelId} onChange={(e) => setResponsavelId(e.target.value)} className="w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3 py-2.5 text-sm">
            {!processo.responsavel && <option value="">Sem responsável</option>}
            {processo.responsavel && !equipe.some((m) => m.id === processo.responsavel?.id) && (
              <option value={processo.responsavel.id}>{processo.responsavel.nome}</option>
            )}
            {equipe.map((m) => (
              <option key={m.id} value={m.id}>
                {m.nome} ({m.papel_rotulo})
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs font-medium text-neutral-600 mb-1">Anotações do escritório</label>
          <textarea rows={4} maxLength={5000} value={anotacoes} onChange={(e) => setAnotacoes(e.target.value)} className={INPUT} />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
          <button
            type="button"
            disabled={salvando}
            onClick={() => setConfirmarArquivo(true)}
            className="inline-flex items-center gap-1.5 rounded-full border border-red-200 px-3.5 py-2 text-xs font-medium text-red-700 hover:bg-red-50 cursor-pointer disabled:opacity-60"
          >
            <Archive className="w-3.5 h-3.5" />
            Arquivar
          </button>
          <div className="flex gap-2">
            <button type="button" onClick={onFechar} className="rounded-full border border-black/10 px-4 py-2 text-xs font-medium text-neutral-600 cursor-pointer">
              Cancelar
            </button>
            <button type="submit" disabled={salvando} className={BTN_PRIMARIO}>
              {salvando ? 'Salvando...' : 'Salvar'}
            </button>
          </div>
        </div>
      </form>

      {confirmarArquivo && (
        <div className="rounded-2xl bg-red-50 border border-red-200 p-3.5 space-y-2.5">
          <p className="text-xs text-red-800">
            Arquivar este processo? Ele sai da lista e para de ser monitorado no DataJud e no DJEN. Movimentações,
            prazos e clientes ficam guardados no histórico.
          </p>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setConfirmarArquivo(false)} className={BTN_SECUNDARIO}>
              Voltar
            </button>
            <button
              type="button"
              disabled={salvando}
              onClick={() => void arquivar()}
              className="inline-flex items-center gap-1.5 rounded-full bg-red-700 hover:bg-red-800 text-white px-4 py-2 text-xs font-medium cursor-pointer disabled:opacity-60"
            >
              <Archive className="w-3.5 h-3.5" />
              Sim, arquivar
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------- Importar vários (exigirAdvogado)
export function ModalImportar({ onFechar, onImportado }: { onFechar: () => void; onImportado: () => void }) {
  const [texto, setTexto] = useState('');
  const [resultado, setResultado] = useState<ResultadoImportacao | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const numeros = texto
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  async function importar(e: FormEvent) {
    e.preventDefault();
    if (!numeros.length) return;
    setEnviando(true);
    setErro(null);
    try {
      const r = await processosExtraApi.importar(numeros);
      setResultado(r);
      if (r.cadastrados.length) onImportado();
    } catch (err) {
      setErro(msgErro(err, 'Erro ao importar processos.'));
    } finally {
      setEnviando(false);
    }
  }

  return (
    <Modal titulo="Importar vários processos" onFechar={onFechar}>
      <Erro texto={erro} />
      {!resultado ? (
        <form onSubmit={importar} className="space-y-3.5">
          <div>
            <label className="block text-xs font-medium text-neutral-600 mb-1">
              Um número CNJ por linha (até 500). A rotina de monitoramento faz a primeira consulta de cada um.
            </label>
            <textarea
              rows={9}
              value={texto}
              onChange={(e) => setTexto(e.target.value)}
              placeholder={'0000000-00.0000.8.26.0100\n0000000-00.0000.5.02.0001'}
              className={`${INPUT} font-mono`}
            />
            <div className="text-[11px] text-neutral-500 mt-1">{numeros.length} {numeros.length === 1 ? 'linha' : 'linhas'}</div>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={onFechar} className="rounded-full border border-black/10 px-4 py-2 text-xs font-medium text-neutral-600 cursor-pointer">
              Cancelar
            </button>
            <button type="submit" disabled={enviando || !numeros.length || numeros.length > 500} className={BTN_PRIMARIO}>
              <Upload className="w-3.5 h-3.5" />
              {enviando ? 'Importando...' : 'Importar'}
            </button>
          </div>
        </form>
      ) : (
        <div className="space-y-3">
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="rounded-2xl bg-[#dff2ea] text-[#174f3d] p-3">
              <div className="text-xl font-semibold tabular-nums">{resultado.cadastrados.length}</div>
              <div className="text-[11px]">cadastrados</div>
            </div>
            <div className="rounded-2xl bg-[#f1efe9] text-neutral-700 p-3">
              <div className="text-xl font-semibold tabular-nums">{resultado.repetidos.length}</div>
              <div className="text-[11px]">já existiam</div>
            </div>
            <div className="rounded-2xl bg-red-50 text-red-800 p-3">
              <div className="text-xl font-semibold tabular-nums">{resultado.invalidos.length}</div>
              <div className="text-[11px]">inválidos</div>
            </div>
          </div>
          <ListaImportacao titulo="Cadastrados" itens={resultado.cadastrados.map((c) => ({ numero: c.numero, extra: c.monitorado ? 'monitorado' : 'sem DataJud' }))} />
          <ListaImportacao titulo="Já cadastrados" itens={resultado.repetidos.map((c) => ({ numero: c.numero }))} />
          <ListaImportacao titulo="Inválidos" erro itens={resultado.invalidos.map((c) => ({ numero: c.numero, extra: c.erro }))} />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setResultado(null)} className={BTN_SECUNDARIO}>
              Importar mais
            </button>
            <button type="button" onClick={onFechar} className={BTN_PRIMARIO}>
              Concluir
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}

function ListaImportacao({ titulo, itens, erro }: { titulo: string; itens: Array<{ numero: string; extra?: string }>; erro?: boolean }) {
  if (!itens.length) return null;
  return (
    <div>
      <div className="text-[10px] font-semibold uppercase tracking-wider text-neutral-400 mb-1">{titulo}</div>
      <ul className="max-h-40 overflow-y-auto space-y-1">
        {itens.map((i, idx) => (
          <li key={`${i.numero}-${idx}`} className={`rounded-xl px-3 py-1.5 text-[11px] ${erro ? 'bg-red-50 text-red-800' : 'bg-[#faf9f7] text-neutral-700'}`}>
            <span className="font-mono">{i.numero}</span>
            {i.extra && <span className="ml-1.5">· {i.extra}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------- Card de monitoramento (exigirJuridico)
const dataHora = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—';

export function CardMonitoramento({ atualizarEm }: { atualizarEm: number }) {
  const [dados, setDados] = useState<SituacaoMonitoramento | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [abrirFalhas, setAbrirFalhas] = useState(false);

  useEffect(() => {
    processosExtraApi
      .monitoramento()
      .then((r) => {
        setDados(r);
        setErro(null);
      })
      .catch((err) => setErro(msgErro(err, 'Erro ao carregar o monitoramento.')));
  }, [atualizarEm]);

  if (erro) return <Erro texto={erro} />;
  if (!dados) return null;
  const n = dados.escritorio;
  const comFalha = Number(n.com_falha || 0);

  return (
    <div className="card-superficie rounded-[26px] p-4 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="w-9 h-9 rounded-2xl bg-[#dff2ea] text-[#174f3d] flex items-center justify-center">
            <Activity className={`w-4 h-4 ${dados.rotina.rodando ? 'animate-pulse' : ''}`} />
          </span>
          <div>
            <div className="text-xs font-semibold text-[#1c2026]">
              Rotina de monitoramento {dados.rotina.rodando ? '· rodando agora' : ''}
            </div>
            <div className="text-[11px] text-neutral-500">
              Última rodada {dataHora(dados.rotina.ultima_rodada)} · próxima {dataHora(dados.rotina.proxima_rodada)} · última
              sincronização {dataHora(n.ultima_sincronizacao)}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5 text-[11px] font-medium">
          <span className="rounded-full bg-[var(--r-sup-3)] text-[var(--r-tinta)] px-2.5 py-0.5">{Number(n.monitorados)} monitorados</span>
          <span className="rounded-full bg-[#f1efe9] text-neutral-600 px-2.5 py-0.5">{Number(n.na_fila)} na fila</span>
          {Number(n.nao_encontrados) > 0 && (
            <span className="rounded-full bg-[#f8eadc] text-[var(--r-acento)] px-2.5 py-0.5">{Number(n.nao_encontrados)} fora do DataJud</span>
          )}
          {Number(n.sem_datajud) > 0 && (
            <span className="rounded-full bg-[#f1efe9] text-neutral-600 px-2.5 py-0.5">{Number(n.sem_datajud)} sem DataJud</span>
          )}
          {comFalha > 0 && (
            <button
              type="button"
              onClick={() => setAbrirFalhas((v) => !v)}
              className="rounded-full bg-[#f3f1ec] text-[var(--r-acento)] px-2.5 py-0.5 cursor-pointer"
            >
              {comFalha} com falha
            </button>
          )}
        </div>
      </div>
      {abrirFalhas && dados.falhas.length > 0 && (
        <ul className="space-y-1">
          {dados.falhas.map((f) => (
            <li key={f.id} className="rounded-xl bg-red-50 border border-red-200 px-3 py-1.5 text-[11px] text-red-800">
              <span className="font-mono">{f.numero_cnj}</span> · {f.falhas_seguidas} falhas seguidas
              {f.ultimo_erro && ` · ${f.ultimo_erro}`} · nova tentativa {dataHora(f.proxima_sincronizacao)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  FileCheck2,
  FilePlus2,
  GitBranchPlus,
  Lock,
  MessageSquareText,
  Plus,
  Upload,
  X,
} from 'lucide-react';
import {
  arquivosApi,
  clientesApi,
  documentosApi,
  ErroApi,
  processosApi,
  type Cliente,
  type DocumentoArquivo,
  type DocumentoPendente,
  type ProcessoResumo,
} from '../lib/api';
import { formatarDataCurta } from '../lib/format';

function lerArquivoBase64(file: File): Promise<string> {
  return new Promise((ok, erro) => {
    const reader = new FileReader();
    reader.onload = () => ok(String(reader.result || ''));
    reader.onerror = () => erro(new Error('Falha ao ler arquivo.'));
    reader.readAsDataURL(file);
  });
}

function formatarTamanho(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function PaginaDocumentos() {
  const [aba, setAba] = useState<'cofre' | 'pendentes'>('cofre');
  const [arquivos, setArquivos] = useState<DocumentoArquivo[]>([]);
  const [docs, setDocs] = useState<DocumentoPendente[]>([]);
  const [clientes, setClientes] = useState<Cliente[]>([]);
  const [processos, setProcessos] = useState<ProcessoResumo[]>([]);
  const [filtro, setFiltro] = useState<'pendente' | 'recebido' | 'todos'>('pendente');
  const [mensagemCobranca, setMensagemCobranca] = useState<string | null>(null);
  const [copiado, setCopiado] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  // Modal upload / adendo
  const [modalUpload, setModalUpload] = useState(false);
  const [paiAdendo, setPaiAdendo] = useState<DocumentoArquivo | null>(null);
  const [tituloArq, setTituloArq] = useState('');
  const [clienteArq, setClienteArq] = useState('');
  const [processoArq, setProcessoArq] = useState('');
  const [assinadoArq, setAssinadoArq] = useState(true);
  const [fileSel, setFileSel] = useState<File | null>(null);
  const [salvando, setSalvando] = useState(false);

  // Modal solicitar pendente
  const [modalNovo, setModalNovo] = useState(false);
  const [clienteId, setClienteId] = useState('');
  const [descricao, setDescricao] = useState('');
  const [ate, setAte] = useState('');

  async function carregar() {
    setErro(null);
    try {
      const [arqs, d, c, p] = await Promise.all([
        arquivosApi.listar(),
        documentosApi.listarPendentes(filtro),
        clientesApi.listar().catch(() => ({ clientes: [] })),
        processosApi.listar().catch(() => ({ processos: [] })),
      ]);
      setArquivos(arqs.documentos);
      setDocs(d.documentos);
      setClientes(c.clientes);
      setProcessos(p.processos);
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao carregar documentos.');
    }
  }

  useEffect(() => {
    void carregar();
  }, [filtro]);

  const agrupados = useMemo(() => {
    const originais = arquivos.filter((a) => !a.documento_pai_id);
    const adendosPorPai = new Map<number, DocumentoArquivo[]>();
    for (const a of arquivos) {
      if (a.documento_pai_id) {
        const list = adendosPorPai.get(a.documento_pai_id) || [];
        list.push(a);
        adendosPorPai.set(a.documento_pai_id, list);
      }
    }
    return originais.map((orig) => ({ orig, adendos: adendosPorPai.get(orig.id) || [] }));
  }, [arquivos]);

  async function enviarArquivo(e: FormEvent) {
    e.preventDefault();
    if (!fileSel || !tituloArq.trim()) return;
    setSalvando(true);
    setErro(null);
    try {
      const b64 = await lerArquivoBase64(fileSel);
      await arquivosApi.enviar({
        documento_pai_id: paiAdendo?.id,
        cliente_id: !paiAdendo && clienteArq ? Number(clienteArq) : undefined,
        processo_id: !paiAdendo && processoArq ? Number(processoArq) : undefined,
        titulo: tituloArq.trim(),
        nome_arquivo: fileSel.name,
        conteudo_base64: b64,
        assinado: assinadoArq,
      });
      setModalUpload(false);
      setPaiAdendo(null);
      setTituloArq('');
      setFileSel(null);
      setAviso(paiAdendo ? 'Adendo imutável anexado ao documento original.' : 'Documento salvo no cofre privado.');
      await carregar();
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao enviar arquivo.');
    } finally {
      setSalvando(false);
    }
  }

  async function solicitarDocumento(e: FormEvent) {
    e.preventDefault();
    if (!clienteId || !descricao.trim()) return;
    setSalvando(true);
    try {
      await documentosApi.criarPendente({
        cliente_id: Number(clienteId),
        descricao: descricao.trim(),
        ate: ate || undefined,
      });
      setModalNovo(false);
      setDescricao('');
      setAte('');
      await carregar();
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao solicitar documento.');
    } finally {
      setSalvando(false);
    }
  }

  async function marcarRecebido(id: number) {
    try {
      await documentosApi.recebido(id);
      await carregar();
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao marcar como recebido.');
    }
  }

  async function gerarCobranca(id: number) {
    try {
      const r = await documentosApi.cobrar(id);
      setMensagemCobranca(r.mensagem_sugerida);
      setCopiado(false);
      await carregar();
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao gerar mensagem de cobrança.');
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#1c2026]">Documentos</h1>
          <p className="text-xs text-neutral-500 mt-0.5">
            Cofre privado com adendos imutáveis (download autenticado via RLS) e controle de pendências do cliente
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <div className="inline-flex rounded-full bg-white border border-black/[0.07] p-1 text-xs font-medium">
            <button
              type="button"
              onClick={() => setAba('cofre')}
              className={`px-3.5 py-1.5 rounded-full transition cursor-pointer ${
                aba === 'cofre' ? 'bg-[#1c2026] text-white' : 'text-neutral-600'
              }`}
            >
              Cofre & Adendos ({arquivos.length})
            </button>
            <button
              type="button"
              onClick={() => setAba('pendentes')}
              className={`px-3.5 py-1.5 rounded-full transition cursor-pointer ${
                aba === 'pendentes' ? 'bg-[#1c2026] text-white' : 'text-neutral-600'
              }`}
            >
              Solicitações ({docs.length})
            </button>
          </div>

          {aba === 'cofre' ? (
            <button
              type="button"
              onClick={() => {
                setPaiAdendo(null);
                setModalUpload(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#e07a5f] hover:bg-[#c46247] text-white px-4 py-2 text-xs font-medium transition cursor-pointer shadow-xs"
            >
              <Upload className="w-3.5 h-3.5" />
              Subir documento
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setModalNovo(true)}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#e07a5f] hover:bg-[#c46247] text-white px-4 py-2 text-xs font-medium transition cursor-pointer shadow-xs"
            >
              <Plus className="w-3.5 h-3.5" />
              Solicitar ao cliente
            </button>
          )}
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

      {mensagemCobranca && (
        <div className="card-superficie rounded-[24px] p-5 border-[#e07a5f]/40 bg-[#f8eadc]/35 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[#9a4a33]">Mensagem pronta para enviar ao cliente</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(mensagemCobranca);
                  setCopiado(true);
                }}
                className="inline-flex items-center gap-1 rounded-full bg-[#1c2026] text-white px-3 py-1 text-xs font-medium cursor-pointer"
              >
                <Copy className="w-3 h-3" />
                {copiado ? 'Copiado!' : 'Copiar'}
              </button>
              <button type="button" onClick={() => setMensagemCobranca(null)} className="cursor-pointer">
                <X className="w-4 h-4 text-neutral-500" />
              </button>
            </div>
          </div>
          <pre className="whitespace-pre-wrap font-sans text-xs text-[#1c2026] bg-white/80 rounded-2xl p-3.5 border border-black/[0.06]">
            {mensagemCobranca}
          </pre>
        </div>
      )}

      {aba === 'cofre' ? (
        <section className="card-superficie rounded-[26px] p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#1c2026]">
              <Lock className="w-4 h-4 text-[#e07a5f]" />
              Arquivos privados do escritório
            </span>
            <span className="text-xs text-neutral-400">
              Documento assinado nunca é sobrescrito — correções entram como adendo ligado ao original
            </span>
          </div>

          {agrupados.length === 0 ? (
            <div className="py-14 text-center">
              <FilePlus2 className="w-8 h-8 mx-auto text-[#e07a5f] mb-2" />
              <p className="text-sm font-semibold text-[#1c2026]">Nenhum arquivo no cofre ainda</p>
              <p className="text-xs text-neutral-500 mt-1">
                Suba contratos, procurações ou comprovantes (PDF, PNG, JPG, DOCX ou TXT — até 5 MB).
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {agrupados.map(({ orig, adendos }) => (
                <div key={orig.id} className="rounded-2xl bg-[#faf9f7] border border-black/[0.06] p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-sm text-[#1c2026]">{orig.titulo}</span>
                        {orig.assinado && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[#dff2ea] text-[#1e6a52] px-2 py-0.5 text-[10px] font-semibold">
                            <Lock className="w-2.5 h-2.5" /> Assinado · imutável
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-neutral-500 mt-0.5">
                        {[orig.cliente_nome, orig.numero_cnj, orig.nome_arquivo, formatarTamanho(orig.tamanho_bytes)]
                          .filter(Boolean)
                          .join(' · ')}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setPaiAdendo(orig);
                          setTituloArq(`Adendo — ${orig.titulo}`);
                          setModalUpload(true);
                        }}
                        className="inline-flex items-center gap-1 rounded-full border border-black/10 bg-white hover:border-[#e07a5f] px-3 py-1.5 text-xs font-medium text-[#1c2026] transition cursor-pointer"
                      >
                        <GitBranchPlus className="w-3.5 h-3.5" />
                        Anexar adendo
                      </button>
                      <a
                        href={arquivosApi.urlDownload(orig.id)}
                        className="inline-flex items-center gap-1 rounded-full bg-[#1c2026] hover:bg-[#e07a5f] text-white px-3 py-1.5 text-xs font-medium transition"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Baixar
                      </a>
                    </div>
                  </div>

                  {adendos.length > 0 && (
                    <div className="pl-4 border-l-2 border-[#e07a5f]/40 space-y-2">
                      {adendos.map((ad) => (
                        <div
                          key={ad.id}
                          className="rounded-xl bg-white border border-black/[0.05] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2"
                        >
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="rounded-full bg-[#f8eadc] text-[#9a4a33] px-2 py-0.5 text-[10px] font-semibold">
                                Adendo
                              </span>
                              <span className="text-xs font-semibold text-[#1c2026]">{ad.titulo}</span>
                            </div>
                            <div className="text-[11px] text-neutral-400 mt-0.5">
                              {ad.nome_arquivo} · {formatarTamanho(ad.tamanho_bytes)} · {formatarDataCurta(ad.criado_em)}
                            </div>
                          </div>
                          <a
                            href={arquivosApi.urlDownload(ad.id)}
                            className="inline-flex items-center gap-1 rounded-full border border-black/10 px-2.5 py-1 text-[11px] font-medium text-[#1c2026] hover:border-[#e07a5f]"
                          >
                            <Download className="w-3 h-3" />
                            Baixar
                          </a>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      ) : (
        <section className="card-superficie rounded-[26px] p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-[#1c2026]">Solicitações ao cliente</h2>
            <div className="inline-flex rounded-full bg-[#f3f1ec] p-1 text-xs font-medium">
              {(['pendente', 'recebido', 'todos'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setFiltro(f)}
                  className={`px-3 py-1 rounded-full cursor-pointer ${
                    filtro === f ? 'bg-[#1c2026] text-white' : 'text-neutral-600'
                  }`}
                >
                  {f === 'pendente' ? 'Pendentes' : f === 'recebido' ? 'Recebidos' : 'Todos'}
                </button>
              ))}
            </div>
          </div>

          {docs.length === 0 ? (
            <div className="py-12 text-center text-xs text-neutral-400">
              <FileCheck2 className="w-7 h-7 mx-auto mb-2 text-[#e07a5f]" />
              Nenhuma pendência neste filtro.
            </div>
          ) : (
            <div className="space-y-2.5">
              {docs.map((d) => (
                <div
                  key={d.id}
                  className="rounded-2xl bg-[#faf9f7] border border-black/[0.05] p-4 flex flex-wrap items-center justify-between gap-3"
                >
                  <div>
                    <div className="font-semibold text-sm text-[#1c2026]">{d.descricao}</div>
                    <div className="text-xs text-neutral-500 mt-0.5">
                      {d.cliente_nome}
                      {d.ate ? ` · entregar até ${formatarDataCurta(d.ate)}` : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {d.situacao === 'pendente' ? (
                      <>
                        <button
                          type="button"
                          onClick={() => void gerarCobranca(d.id)}
                          className="inline-flex items-center gap-1 rounded-full border border-black/10 bg-white px-3 py-1.5 text-xs font-medium text-neutral-700 hover:border-[#e07a5f] cursor-pointer"
                        >
                          <MessageSquareText className="w-3.5 h-3.5" />
                          Cobrar
                        </button>
                        <button
                          type="button"
                          onClick={() => void marcarRecebido(d.id)}
                          className="inline-flex items-center gap-1 rounded-full bg-[#1c2026] hover:bg-[#e07a5f] text-white px-3 py-1.5 text-xs font-medium transition cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                          Recebido
                        </button>
                      </>
                    ) : (
                      <span className="rounded-full bg-[#dff2ea] text-[#1e6a52] px-2.5 py-1 text-xs font-semibold">
                        Recebido
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Modal: Upload ou Adendo */}
      {modalUpload && (
        <div className="fixed inset-0 z-50 bg-black/35 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-[26px] bg-white p-6 shadow-xl border border-black/10 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-semibold text-[#1c2026]">
                {paiAdendo ? 'Anexar adendo imutável' : 'Subir documento privado'}
              </h3>
              <button type="button" onClick={() => setModalUpload(false)} className="p-1 rounded-full hover:bg-neutral-100 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            {paiAdendo && (
              <div className="rounded-2xl bg-[#f8eadc]/60 px-3.5 py-2.5 text-xs text-[#6f351e]">
                Ligado ao original: <strong>{paiAdendo.titulo}</strong> (o documento original permanece intacto).
              </div>
            )}
            <form onSubmit={enviarArquivo} className="space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-neutral-600 mb-1">Título</label>
                <input
                  required
                  value={tituloArq}
                  onChange={(e) => setTituloArq(e.target.value)}
                  placeholder="Ex.: Contrato de honorários assinado"
                  className="w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3.5 py-2.5 text-sm"
                />
              </div>
              {!paiAdendo && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-neutral-600 mb-1">Cliente</label>
                    <select
                      value={clienteArq}
                      onChange={(e) => setClienteArq(e.target.value)}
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
                      value={processoArq}
                      onChange={(e) => setProcessoArq(e.target.value)}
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
              )}
              <div>
                <label className="block text-xs font-medium text-neutral-600 mb-1">
                  Arquivo (PDF, PNG, JPG, WEBP, DOCX ou TXT · máx. 5 MB)
                </label>
                <input
                  type="file"
                  required
                  accept=".pdf,.png,.jpg,.jpeg,.webp,.docx,.txt"
                  onChange={(e) => setFileSel(e.target.files?.[0] || null)}
                  className="w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3 py-2 text-xs"
                />
              </div>
              {!paiAdendo && (
                <label className="flex items-center gap-2 text-xs text-neutral-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={assinadoArq}
                    onChange={(e) => setAssinadoArq(e.target.checked)}
                    className="accent-[#e07a5f]"
                  />
                  Documento assinado (trava imutável: não pode ser sobrescrito nem excluído)
                </label>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setModalUpload(false)} className="rounded-full border border-black/10 px-4 py-2 text-xs font-medium text-neutral-600 cursor-pointer">
                  Cancelar
                </button>
                <button type="submit" disabled={salvando} className="rounded-full bg-[#e07a5f] text-white px-5 py-2 text-xs font-medium cursor-pointer disabled:opacity-60">
                  {salvando ? 'Enviando...' : 'Salvar no cofre'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Solicitar pendente */}
      {modalNovo && (
        <div className="fixed inset-0 z-50 bg-black/35 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-[26px] bg-white p-6 shadow-xl border border-black/10 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-semibold text-[#1c2026]">Solicitar documento ao cliente</h3>
              <button type="button" onClick={() => setModalNovo(false)} className="p-1 rounded-full hover:bg-neutral-100 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={solicitarDocumento} className="space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-neutral-600 mb-1">Cliente</label>
                <select
                  required
                  value={clienteId}
                  onChange={(e) => setClienteId(e.target.value)}
                  className="w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3.5 py-2.5 text-sm"
                >
                  <option value="">Selecione o cliente</option>
                  {clientes.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.nome}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-neutral-600 mb-1">Documento</label>
                <input
                  required
                  value={descricao}
                  onChange={(e) => setDescricao(e.target.value)}
                  placeholder="Ex.: Procuração assinada"
                  className="w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3.5 py-2.5 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-neutral-600 mb-1">Data limite (opcional)</label>
                <input
                  type="date"
                  value={ate}
                  onChange={(e) => setAte(e.target.value)}
                  className="w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3.5 py-2.5 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setModalNovo(false)} className="rounded-full border border-black/10 px-4 py-2 text-xs font-medium text-neutral-600 cursor-pointer">
                  Cancelar
                </button>
                <button type="submit" disabled={salvando} className="rounded-full bg-[#e07a5f] text-white px-5 py-2 text-xs font-medium cursor-pointer">
                  {salvando ? 'Salvando...' : 'Salvar'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

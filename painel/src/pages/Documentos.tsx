import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  Eye,
  FileText,
  FileCheck2,
  FilePlus2,
  GitBranchPlus,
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

import { Avatar, Botao, Busca, Chips, Grupo, Pilula, Tabela, Vazio, type Coluna } from '../ui/kit';
import { VerDocumento } from '../components/VerDocumento';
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
  const [busca, setBusca] = useState('');
  const [vendo, setVendo] = useState<DocumentoArquivo | null>(null);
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
  const [erroModal, setErroModal] = useState<string | null>(null);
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
    if (!fileSel || !tituloArq.trim()) {
      setErroModal('Informe o título e selecione um arquivo.');
      return;
    }
    setSalvando(true);
    setErroModal(null);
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
      setErroModal(err instanceof ErroApi ? err.message : 'Erro ao enviar arquivo.');
    } finally {
      setSalvando(false);
    }
  }

  async function solicitarDocumento(e: FormEvent) {
    e.preventDefault();
    if (!clienteId || !descricao.trim()) {
      setErroModal('Selecione o cliente e descreva o documento.');
      return;
    }
    setSalvando(true);
    setErroModal(null);
    setErro(null);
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
      setErroModal(err instanceof ErroApi ? err.message : 'Erro ao solicitar documento.');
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

  const termo = busca.trim().toLowerCase();
  const casa = (...v: Array<string | null | undefined>) => !termo || v.some((x) => (x || '').toLowerCase().includes(termo));
  const linhasArq = agrupados.filter(({ orig, adendos }) => casa(orig.titulo, orig.cliente_nome, orig.numero_cnj, orig.nome_arquivo, ...adendos.map((d) => d.titulo)));
  const linhasPed = docs.filter((d) => casa(d.descricao, d.cliente_nome));

  const abrirUpload = (pai: DocumentoArquivo | null) => {
    setErroModal(null); setPaiAdendo(pai); setTituloArq(pai ? `Adendo — ${pai.titulo}` : ''); setFileSel(null); setModalUpload(true);
  };

  const colArq: Coluna<(typeof agrupados)[number]>[] = [
    { id: 'doc', titulo: 'Documento', ordem: (l) => l.orig.titulo.toLowerCase(), celula: ({ orig, adendos }) => (
      <button type="button" className="k-doc" onClick={() => setVendo(orig)}>
        <span className="k-doc-icone" data-tipo={orig.mime === 'application/pdf' ? 'pdf' : orig.mime.startsWith('image/') ? 'img' : 'outro'}>
          {orig.mime === 'application/pdf' ? 'PDF' : orig.mime.startsWith('image/') ? 'IMG' : (orig.nome_arquivo.split('.').pop() || 'ARQ').slice(0, 4).toUpperCase()}
        </span>
        <span className="min-w-0">
          <b className="truncate block">{orig.titulo}</b>
          <small className="truncate block">{orig.assinado ? 'Assinado · ' : ''}{orig.nome_arquivo} · {formatarTamanho(orig.tamanho_bytes)}{adendos.length ? ` · ${adendos.length} adendo${adendos.length > 1 ? 's' : ''}` : ''}</small>
        </span>
      </button>
    ) },
    { id: 'cli', titulo: 'Cliente e processo', ordem: (l) => (l.orig.cliente_nome || '').toLowerCase(), celula: ({ orig }) => (
      <span className="k-celula-nome">
        <Avatar nome={orig.cliente_nome || '?'} tamanho={26} />
        <span className="min-w-0"><span className="truncate block max-w-[220px]">{orig.cliente_nome || 'Sem cliente'}</span><small className="k-mono k-suave block">{orig.numero_cnj || 'sem processo'}</small></span>
      </span>
    ) },
    { id: 'data', titulo: 'Data', classe: 'k-num', ordem: (l) => l.orig.criado_em, celula: ({ orig }) => <span className="k-suave">{formatarDataCurta(orig.criado_em)}</span> },
    { id: 'acao', titulo: '', classe: 'k-acao', celula: ({ orig }) => (
      <div className="flex gap-1.5 justify-end">
        <button type="button" className="sl-btn-escuro sl-btn-mini" onClick={() => setVendo(orig)}><Eye className="w-3.5 h-3.5" /> Ver</button>
        <button type="button" className="sl-icone-btn k-icone-borda" title="Anexar adendo" aria-label="Anexar adendo" onClick={() => abrirUpload(orig)}><GitBranchPlus className="w-3.5 h-3.5" /></button>
        <a className="sl-icone-btn k-icone-borda" title="Baixar" aria-label="Baixar" href={arquivosApi.urlDownload(orig.id)}><Download className="w-3.5 h-3.5" /></a>
      </div>
    ) },
  ];

  const colPed: Coluna<DocumentoPendente>[] = [
    { id: 'desc', titulo: 'O que foi pedido', ordem: (d) => d.descricao.toLowerCase(), celula: (d) => <b className="font-medium">{d.descricao}</b> },
    { id: 'cli', titulo: 'Cliente', ordem: (d) => (d.cliente_nome || '').toLowerCase(), celula: (d) => d.cliente_nome
      ? <span className="k-celula-nome"><Avatar nome={d.cliente_nome} tamanho={26} /><span className="truncate max-w-[180px]">{d.cliente_nome}</span></span>
      : <span className="k-suave">—</span> },
    { id: 'ate', titulo: 'Entregar até', classe: 'k-num', ordem: (d) => d.ate || '9999', celula: (d) => <span className="k-suave">{d.ate ? formatarDataCurta(d.ate) : '—'}</span> },
    { id: 'sit', titulo: 'Situação', celula: (d) => d.situacao === 'pendente' ? <Pilula tom="alerta">Esperando</Pilula> : <Pilula tom="ok">Recebido</Pilula> },
    { id: 'acao', titulo: '', classe: 'k-acao', celula: (d) => d.situacao === 'pendente' ? (
      <div className="flex gap-1.5 justify-end">
        <button type="button" className="sl-icone-btn k-icone-borda" title="Gerar mensagem de cobrança" aria-label="Cobrar" onClick={() => void gerarCobranca(d.id)}><MessageSquareText className="w-3.5 h-3.5" /></button>
        <button type="button" className="sl-btn-escuro sl-btn-mini" onClick={() => void marcarRecebido(d.id)}><Check className="w-3.5 h-3.5" /> Recebido</button>
      </div>
    ) : null },
  ];

  return (
    <div className="space-y-4">
      {aviso && (
        <div className="k-aviso-linha flex items-center justify-between rounded-2xl">
          <span>{aviso}</span>
          <button type="button" onClick={() => setAviso(null)} className="cursor-pointer" aria-label="Fechar"><X className="w-3.5 h-3.5" /></button>
        </div>
      )}
      {erro && <div className="k-aviso" data-tom="urgente"><AlertTriangle className="w-4 h-4 mt-0.5" />{erro}</div>}
      {mensagemCobranca && (
        <div className="rounded-[24px] p-5 bg-[var(--sl-interno)] space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[13px] font-medium">Mensagem pronta para enviar ao cliente</span>
            <div className="flex items-center gap-2">
              <button type="button" className="sl-btn-escuro sl-btn-mini" onClick={() => { void navigator.clipboard.writeText(mensagemCobranca); setCopiado(true); }}>
                <Copy className="w-3 h-3" /> {copiado ? 'Copiado!' : 'Copiar'}
              </button>
              <button type="button" onClick={() => setMensagemCobranca(null)} className="sl-icone-btn" aria-label="Fechar"><X className="w-4 h-4" /></button>
            </div>
          </div>
          <pre className="whitespace-pre-wrap font-sans text-[13px] bg-[var(--k-campo)] rounded-2xl p-3.5">{mensagemCobranca}</pre>
        </div>
      )}
      <Grupo pasta icone={FileText} titulo="Arquivos e pedidos"
        meio={<Busca valor={busca} onChange={setBusca} placeholder={aba === 'cofre' ? 'Título, cliente, processo ou arquivo' : 'Pedido ou cliente'} />}
        extra={<>
          <div className="k-abas">
            <button type="button" data-ativo={aba === 'cofre'} onClick={() => setAba('cofre')}>Arquivos <span className="k-abas-n">{agrupados.length}</span></button>
            <button type="button" data-ativo={aba === 'pendentes'} onClick={() => setAba('pendentes')}>Pedidos ao cliente <span className="k-abas-n">{docs.length}</span></button>
          </div>
          {aba === 'cofre'
            ? <Botao escuro icone={Upload} onClick={() => abrirUpload(null)}>Subir documento</Botao>
            : <Botao escuro icone={Plus} onClick={() => { setErroModal(null); setModalNovo(true); }}>Pedir ao cliente</Botao>}
        </>}>
        {aba === 'pendentes' && (
          <div className="k-barra mb-2">
            <Chips valor={filtro} onChange={setFiltro} opcoes={[{ id: 'pendente', rotulo: 'Esperando' }, { id: 'recebido', rotulo: 'Recebidos' }, { id: 'todos', rotulo: 'Todos' }]} />
          </div>
        )}
        {aba === 'cofre' ? (
          <Tabela colunas={colArq} linhas={linhasArq} chave={(l) => l.orig.id} rotulo="documentos" reiniciarCom={termo}
            vazio={<Vazio icone={FilePlus2} titulo={termo ? 'Nada encontrado' : 'Nenhum arquivo ainda'}>{termo ? 'Tente outro termo.' : 'Suba contratos, procurações ou comprovantes (PDF, imagem, DOCX ou TXT, até 5 MB).'}</Vazio>} />
        ) : (
          <Tabela colunas={colPed} linhas={linhasPed} chave={(d) => d.id} rotulo="pedidos" reiniciarCom={termo + filtro}
            vazio={<Vazio icone={FileCheck2} titulo="Nenhum pedido neste filtro" />} />
        )}
      </Grupo>

      {vendo && <VerDocumento doc={vendo} onFechar={() => setVendo(null)} />}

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
              <div className="rounded-2xl bg-[#f3f1ec]/60 px-3.5 py-2.5 text-xs text-[#6f351e]">
                Ligado ao original: <strong>{paiAdendo.titulo}</strong> (o documento original permanece intacto).
              </div>
            )}
            <form onSubmit={enviarArquivo} className="space-y-3.5">
              {erroModal && (
                <div role="alert" className="rounded-2xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-red-700">
                  {erroModal}
                </div>
              )}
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
                    className="accent-[#1c2026]"
                  />
                  Documento assinado (trava imutável: não pode ser sobrescrito nem excluído)
                </label>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setModalUpload(false)} className="rounded-full border border-black/10 px-4 py-2 text-xs font-medium text-neutral-600 cursor-pointer">
                  Cancelar
                </button>
                <button type="submit" disabled={salvando} className="rounded-full bg-[#1c2026] text-white px-5 py-2 text-xs font-medium cursor-pointer disabled:opacity-60">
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
              {erroModal && (
                <div role="alert" className="rounded-2xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-red-700">
                  {erroModal}
                </div>
              )}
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
                <button type="submit" disabled={salvando} className="rounded-full bg-[#1c2026] text-white px-5 py-2 text-xs font-medium cursor-pointer">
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

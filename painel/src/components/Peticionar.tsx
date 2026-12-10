// Peticionar pelo Rito (api/src/rotas-peticoes.js): monta a petição com os anexos em PDF (e edita o rascunho), liga a
// um prazo do processo, confere e protocola no PJe pelo MNI, assinando com o certificado A1 do advogado. Protocolo e
// recibo do tribunal ficam no processo; o prazo ligado vira cumprido no protocolo.
// O estagiário pode montar o rascunho; só advogado protocola. Peças reaproveitadas na fila (pages/Peticoes.tsx).
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { AlertTriangle, ArrowDown, ArrowUp, CalendarClock, CheckCircle2, FileText, Landmark, Loader2, Paperclip, Pencil, Plus, Send, ShieldCheck, Trash2, X } from 'lucide-react';
import { ErroApi } from '../lib/api';
import { arquivoEmBase64 } from '../lib/api-pje';
import { abrirPdf, peticoesApi, type ArquivoEnvio, type Peticao, type Preparo, type PrazoAberto, type SituacaoPeticao, type TipoDocumento } from '../lib/api-peticoes';

const mensagem = (e: unknown, padrao: string) => (e instanceof ErroApi || e instanceof Error ? e.message : padrao);
const dataHora = (iso: string | null) => (iso ? new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '');
export const dataCurta = (d: string | null | undefined) => (d ? d.slice(0, 10).split('-').reverse().join('/') : '');
const tamanho = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const LIMITE = 5 * 1024 * 1024;
const hojeIso = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);

export const SITUACAO: Record<SituacaoPeticao, [string, string]> = {
  rascunho: ['Rascunho', 'bg-[#f3f1ec] text-neutral-600'],
  enviando: ['Enviando', 'bg-[var(--r-sup-3)] text-[var(--r-tinta)]'],
  protocolada: ['Protocolada', 'bg-[#dff2ea] text-[#174f3d]'],
  recusada: ['Recusada', 'bg-[#f3f1ec] text-[var(--r-acento)]'],
  incerta: ['Conferir no PJe', 'bg-[#f3f1ec] text-neutral-600'],
};
export const botaoSec = 'inline-flex items-center gap-1.5 rounded-full border border-black/10 bg-white px-3 py-1.5 text-xs font-medium text-neutral-700 hover:border-black/25 transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';
const botaoPri = 'inline-flex items-center gap-1.5 rounded-full bg-[#1c2026] px-4 py-2 text-xs font-semibold text-white hover:bg-black transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';
const campo = 'w-full rounded-xl border border-black/10 bg-white px-3 py-2 text-xs outline-none focus:border-black/30';
const icone = 'rounded-full p-1 text-neutral-400 hover:bg-black/5 hover:text-neutral-700 cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed';

function SeletorTipo({ valor, tipos, onMudar }: { valor: string; tipos: TipoDocumento[]; onMudar: (v: string) => void }) {
  const conhecido = tipos.some((t) => t.codigo === valor);
  const [livre, setLivre] = useState(!conhecido && !!valor);
  useEffect(() => { if (conhecido) setLivre(false); }, [conhecido]);
  return (
    <div className="flex gap-1.5">
      <select aria-label="Tipo de documento" className={campo} value={livre ? '__outro' : valor}
        onChange={(e) => { if (e.target.value === '__outro') { setLivre(true); onMudar(''); } else { setLivre(false); onMudar(e.target.value); } }}>
        <option value="">Tipo de documento…</option>
        {tipos.map((t) => <option key={t.codigo} value={t.codigo}>{t.descricao || 'Sem nome'} ({t.codigo})</option>)}
        <option value="__outro">Outro código do PJe…</option>
      </select>
      {livre && <input aria-label="Código do tipo no PJe" className={`${campo} w-28`} placeholder="Código" value={valor} onChange={(e) => onMudar(e.target.value.trim())} />}
    </div>
  );
}

interface Linha {
  chave: string;
  /** arquivo novo, ou a ordem dele no rascunho já salvo */
  origem: { arquivo: File } | { de: number };
  nome: string;
  tamanho: number;
  paginas: number | null;
  avisos: string[];
  descricao: string;
  tipo: string;
}

/** cria (sem `peticao`) ou edita um rascunho */
export function EditorPeticao({ processoId, peticao, onSalva, onFechar }: { processoId: number; peticao?: Peticao; onSalva: (p: Peticao) => void; onFechar: () => void }) {
  const [titulo, setTitulo] = useState(peticao?.titulo ?? '');
  const [prazoId, setPrazoId] = useState<number | null>(peticao?.prazo?.id ?? null);
  const [prazos, setPrazos] = useState<PrazoAberto[]>([]);
  const [linhas, setLinhas] = useState<Linha[]>(() => (peticao?.arquivos ?? []).map((a) => ({
    chave: `s${a.ordem}`, origem: { de: a.ordem }, nome: a.nome, tamanho: a.tamanho, paginas: a.paginas, avisos: a.avisos ?? [], descricao: a.descricao, tipo: a.tipo_documento,
  })));
  const [tipos, setTipos] = useState<TipoDocumento[]>([]);
  const [avisoTipos, setAvisoTipos] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const entrada = useRef<HTMLInputElement>(null);
  const seq = useRef(0);

  useEffect(() => {
    peticoesApi.tipos(processoId).then((r) => { setTipos(r.tipos); setAvisoTipos(r.aviso); }).catch(() => setTipos([]));
    peticoesApi.listar(processoId).then((r) => {
      const atual = peticao?.prazo;
      setPrazos(atual && !r.prazos.some((z) => z.id === atual.id) ? [{ id: atual.id, descricao: atual.descricao, vencimento: atual.vencimento ?? '' }, ...r.prazos] : r.prazos);
    }).catch(() => setPrazos([]));
  }, [processoId, peticao?.prazo]);

  // sugestão: petição para o 1º arquivo e "documento" para os anexos, pelo nome que o tribunal usa
  const sugerir = (principal: boolean) => {
    const re = principal ? /^peti[cç][aã]o/i : /^(documento|outros|anexo)/i;
    return tipos.find((t) => re.test(t.descricao || ''))?.codigo ?? '';
  };

  function adicionar(arquivos: FileList | null) {
    if (!arquivos) return;
    setErro(null);
    const novos: Linha[] = [];
    for (const f of Array.from(arquivos)) {
      if (!/\.pdf$/i.test(f.name) && f.type !== 'application/pdf') { setErro(`"${f.name}" não é PDF: o PJe recebe petição e anexos em PDF.`); continue; }
      if (f.size > LIMITE) { setErro(`"${f.name}" passa de 5 MB: divida o arquivo ou reduza a resolução das imagens.`); continue; }
      novos.push({ chave: `n${++seq.current}`, origem: { arquivo: f }, nome: f.name, tamanho: f.size, paginas: null, avisos: [], descricao: f.name.replace(/\.pdf$/i, ''), tipo: '' });
    }
    setLinhas((l) => [...l, ...novos].map((x, i) => ({ ...x, tipo: x.tipo || sugerir(i === 0) })));
    if (entrada.current) entrada.current.value = '';
  }
  const mover = (i: number, d: -1 | 1) => setLinhas((l) => { const n = [...l]; [n[i], n[i + d]] = [n[i + d], n[i]]; return n; });
  const mudar = (i: number, m: Partial<Linha>) => setLinhas((x) => x.map((y, k) => (k === i ? { ...y, ...m } : y)));

  async function salvar(e: FormEvent) {
    e.preventDefault();
    if (!titulo.trim()) { setErro('Dê um título à petição.'); return; }
    if (!linhas.length) { setErro('Anexe a petição em PDF.'); return; }
    if (linhas.some((l) => !l.tipo)) { setErro('Escolha o tipo de documento de cada arquivo.'); return; }
    setSalvando(true);
    setErro(null);
    try {
      const arquivos: ArquivoEnvio[] = await Promise.all(linhas.map(async (l) => (
        'de' in l.origem
          ? { de: l.origem.de, descricao: l.descricao.trim() || l.nome, tipo_documento: l.tipo }
          : { nome: l.nome, descricao: l.descricao.trim() || l.nome, tipo_documento: l.tipo, conteudo_base64: await arquivoEmBase64(l.origem.arquivo) })));
      const r = peticao
        ? await peticoesApi.editar(peticao.id, { titulo: titulo.trim(), prazo_id: prazoId, arquivos })
        : await peticoesApi.criar(processoId, { titulo: titulo.trim(), prazo_id: prazoId, arquivos });
      onSalva(r.peticao);
    } catch (e2) {
      setErro(mensagem(e2, 'Não foi possível salvar a petição.'));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <form onSubmit={salvar} className="space-y-3 rounded-2xl border border-black/[0.06] bg-[#faf9f7] p-3">
      <div className="flex items-center justify-between">
        <p className="text-xs font-semibold text-[#1c2026]">{peticao ? 'Editar petição' : 'Nova petição'}</p>
        <button type="button" onClick={onFechar} aria-label="Fechar" className={icone}><X className="h-3.5 w-3.5" /></button>
      </div>
      <input className={campo} placeholder="Título (ex.: Manifestação sobre o laudo)" value={titulo} onChange={(e) => setTitulo(e.target.value)} maxLength={200} />
      <label className="block space-y-1">
        <span className="flex items-center gap-1.5 text-[11px] font-medium text-neutral-600"><CalendarClock className="h-3.5 w-3.5" /> Cumpre o prazo</span>
        <select className={campo} value={prazoId ?? ''} onChange={(e) => setPrazoId(e.target.value ? Number(e.target.value) : null)}>
          <option value="">Nenhum prazo</option>
          {prazos.map((z) => <option key={z.id} value={z.id}>{z.descricao}{z.vencimento ? ` (vence ${dataCurta(z.vencimento)})` : ''}</option>)}
        </select>
        {prazoId && <span className="block text-[11px] text-neutral-400">Protocolada a petição, o prazo é marcado como cumprido na data do protocolo.</span>}
      </label>
      {linhas.map((l, i) => (
        <div key={l.chave} className="space-y-1.5 rounded-xl bg-white p-2.5 ring-1 ring-black/[0.05]">
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="flex min-w-0 items-center gap-1.5 font-medium text-[#1c2026]">
              {i === 0 ? <FileText className="h-3.5 w-3.5 shrink-0 text-neutral-500" /> : <Paperclip className="h-3.5 w-3.5 shrink-0 text-neutral-400" />}
              <span className="truncate">{i === 0 ? 'Petição' : `Anexo ${i}`} · {l.nome}</span>
            </span>
            <span className="flex shrink-0 items-center gap-0.5 text-neutral-400">
              <span className="mr-1">{tamanho(l.tamanho)}{l.paginas ? ` · ${l.paginas} pág.` : ''}</span>
              <button type="button" aria-label="Subir" disabled={i === 0} onClick={() => mover(i, -1)} className={icone}><ArrowUp className="h-3.5 w-3.5" /></button>
              <button type="button" aria-label="Descer" disabled={i === linhas.length - 1} onClick={() => mover(i, 1)} className={icone}><ArrowDown className="h-3.5 w-3.5" /></button>
              <button type="button" aria-label="Tirar arquivo" onClick={() => setLinhas((x) => x.filter((_, k) => k !== i))} className={icone}><X className="h-3.5 w-3.5" /></button>
            </span>
          </div>
          <input className={campo} placeholder="Descrição que aparece nos autos" value={l.descricao} maxLength={200} onChange={(e) => mudar(i, { descricao: e.target.value })} />
          <SeletorTipo valor={l.tipo} tipos={tipos} onMudar={(v) => mudar(i, { tipo: v })} />
          {l.avisos.map((a) => <p key={a} className="flex gap-1 text-[11px] text-neutral-600"><AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" /> {a}</p>)}
        </div>
      ))}
      <input ref={entrada} type="file" accept="application/pdf,.pdf" multiple className="hidden" onChange={(e) => adicionar(e.target.files)} />
      <button type="button" onClick={() => entrada.current?.click()} className={`${botaoSec} w-full justify-center`}>
        <Plus className="h-3.5 w-3.5" /> {linhas.length ? 'Adicionar anexos (PDF)' : 'Escolher a petição em PDF'}
      </button>
      {avisoTipos && <p className="text-[11px] text-neutral-600">{avisoTipos}</p>}
      <p className="text-[11px] text-neutral-400">PDF de até 5 MB cada, 15 MB no total. O primeiro arquivo é a petição; os outros vão como anexos dela, nesta ordem. Ao salvar, cada PDF é conferido (protegido por senha, cortado ou danificado não passa).</p>
      {erro && <p className="rounded-xl bg-[#f3f1ec] px-3 py-2 text-[11px] text-[var(--r-acento)]">{erro}</p>}
      <button type="submit" disabled={salvando} className={botaoPri}>{salvando ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />} {peticao ? 'Salvar alterações' : 'Salvar rascunho'}</button>
    </form>
  );
}

export function ConfirmarProtocolo({ peticaoId, onFeito, onFechar }: { peticaoId: number; onFeito: (p: Peticao, aviso: string) => void; onFechar: () => void }) {
  const [prep, setPrep] = useState<Preparo | null>(null);
  const [conferi, setConferi] = useState(false);
  const [conferiPje, setConferiPje] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => { peticoesApi.preparo(peticaoId).then(setPrep).catch((e) => setErro(mensagem(e, 'Não foi possível preparar o protocolo.'))); }, [peticaoId]);
  const p = prep?.peticao;
  const incerta = p?.situacao === 'incerta';
  const bloqueado = !prep || prep.impedimentos.length > 0;

  async function protocolar() {
    if (!p) return;
    setEnviando(true);
    setErro(null);
    try {
      const r = await peticoesApi.protocolar(p.id, p.conferencia, incerta && conferiPje);
      onFeito(r.peticao, r.aviso);
    } catch (e) {
      setErro(mensagem(e, 'Não foi possível protocolar.'));
    } finally {
      setEnviando(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4" role="dialog" aria-modal="true" aria-label="Protocolar petição">
      <div className="max-h-[92vh] w-full max-w-md space-y-4 overflow-y-auto rounded-[26px] bg-white p-5 shadow-xl">
        <div className="flex items-start justify-between gap-3">
          <h3 className="flex items-center gap-2 text-base font-semibold text-[#1c2026]"><Send className="h-4 w-4 text-neutral-500" /> Protocolar no tribunal</h3>
          <button type="button" onClick={onFechar} disabled={enviando} aria-label="Fechar" className={icone}><X className="h-4 w-4" /></button>
        </div>
        {!prep && !erro && <p className="flex items-center gap-2 text-xs text-neutral-400"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Conferindo certificado e arquivos…</p>}
        {p && prep && (
          <>
            <div className="space-y-1 rounded-2xl bg-[#faf9f7] p-3 text-xs text-neutral-700">
              <p><b className="text-[#1c2026]">{p.titulo}</b></p>
              <p className="flex items-center gap-1.5"><Landmark className="h-3.5 w-3.5 text-neutral-400" /> Processo {p.numero_cnj} · {prep.tribunal.sigla.toUpperCase()}{prep.tribunal.endereco ? ` (${prep.tribunal.endereco})` : ''}</p>
              <ul className="mt-1 space-y-0.5">
                {p.arquivos.map((a) => (
                  <li key={a.ordem} className="flex items-center justify-between gap-2">
                    <button type="button" onClick={() => void peticoesApi.arquivo(p.id, a.ordem).then((r) => abrirPdf(r.arquivo))} className="truncate text-left text-[#1c2026] hover:underline cursor-pointer">
                      {a.ordem === 0 ? 'Petição' : `Anexo ${a.ordem}`}: {a.descricao}
                    </button>
                    <span className="shrink-0 text-neutral-400">{a.paginas ? `${a.paginas} pág. · ` : ''}tipo {a.tipo_documento}</span>
                  </li>
                ))}
              </ul>
              {p.prazo && <p className="mt-1 flex items-center gap-1.5"><CalendarClock className="h-3.5 w-3.5 text-neutral-400" /> Cumpre o prazo “{p.prazo.descricao}”{p.prazo.vencimento ? `, vence ${dataCurta(p.prazo.vencimento)}` : ''}</p>}
            </div>
            {prep.assinante && (
              <div className="flex gap-2 rounded-2xl bg-[#dff2ea] p-3 text-[11px] text-[#174f3d]">
                <ShieldCheck className="h-4 w-4 shrink-0" />
                <div>
                  <p className="font-semibold">Assina: {prep.assinante.titular || 'titular do certificado'}</p>
                  <p>Certificado A1{prep.assinante.emissor ? ` emitido por ${prep.assinante.emissor}` : ''}{prep.assinante.valido_ate ? `, válido até ${dataCurta(prep.assinante.valido_ate)}` : ''}.</p>
                </div>
              </div>
            )}
            {prep.impedimentos.map((x) => <p key={x} className="rounded-xl bg-[#f3f1ec] px-3 py-2 text-[11px] text-[var(--r-acento)]">{x}</p>)}
            {prep.avisos.length > 0 && (
              <ul className="space-y-1 rounded-2xl bg-[#f3f1ec] p-3 text-[11px] text-neutral-600">
                {prep.avisos.map((x) => <li key={x} className="flex gap-1.5"><AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" /> {x}</li>)}
              </ul>
            )}
            <p className="text-[11px] text-neutral-500">Cada arquivo é assinado com o seu certificado e enviado ao PJe pelo MNI, em seu nome. Depois de protocolada, a petição não pode ser retirada por aqui.</p>
            {incerta && (
              <div className="space-y-2 rounded-2xl bg-[#f3f1ec] p-3 text-[11px] text-neutral-600">
                <p className="flex gap-1.5"><AlertTriangle className="h-3.5 w-3.5 shrink-0" /> No último envio a conexão caiu depois que a petição saiu: ela pode já estar nos autos. Confira no PJe antes de mandar de novo, para não protocolar em dobro.</p>
                <label className="flex items-center gap-2 font-medium cursor-pointer"><input type="checkbox" checked={conferiPje} onChange={(e) => setConferiPje(e.target.checked)} /> Conferi no PJe: a petição não entrou</label>
              </div>
            )}
            {!bloqueado && <label className="flex items-center gap-2 text-xs font-medium text-[#1c2026] cursor-pointer"><input type="checkbox" checked={conferi} onChange={(e) => setConferi(e.target.checked)} /> Conferi os arquivos, os tipos e o processo</label>}
          </>
        )}
        {erro && <p className="rounded-xl bg-[#f3f1ec] px-3 py-2 text-[11px] text-[var(--r-acento)]">{erro}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onFechar} disabled={enviando} className={botaoSec}>Cancelar</button>
          <button type="button" onClick={() => void protocolar()} disabled={bloqueado || !conferi || (incerta && !conferiPje) || enviando} className={botaoPri}>
            {enviando ? <><Loader2 className="h-3.5 w-3.5 animate-spin" /> Enviando ao tribunal…</> : <><Send className="h-3.5 w-3.5" /> Protocolar</>}
          </button>
        </div>
      </div>
    </div>
  );
}

/** uma petição na lista (do processo ou da fila), com as ações */
export function CartaoPeticao({ p, advogado, mostrarProcesso, onEditar, onProtocolar, onApagar, onErro }: {
  p: Peticao; advogado: boolean; mostrarProcesso?: boolean;
  onEditar: () => void; onProtocolar: () => void; onApagar: () => void; onErro: (m: string) => void;
}) {
  const [rotulo, tom] = SITUACAO[p.situacao];
  const editavel = ['rascunho', 'recusada'].includes(p.situacao);
  const vencido = p.prazo?.situacao === 'aberto' && p.prazo.vencimento && p.prazo.vencimento < hojeIso();
  return (
    <div className="space-y-1.5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs font-medium text-[#1c2026]">{p.titulo}</p>
          {mostrarProcesso && (
            <button type="button" onClick={() => window.dispatchEvent(new CustomEvent('rito:abrir-processo', { detail: p.processo_id }))}
              className="font-mono text-[11px] text-[#1c2026] hover:underline cursor-pointer">{p.numero_cnj}</button>
          )}
        </div>
        <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${tom}`}>{rotulo}</span>
      </div>
      <p className="text-[11px] text-neutral-500">
        {p.arquivos.length} arquivo{p.arquivos.length > 1 ? 's' : ''}{p.paginas ? `, ${p.paginas} pág.` : ''} · {p.situacao === 'protocolada'
          ? `protocolo ${p.protocolo ?? '—'} em ${dataHora(p.data_protocolo)}${p.protocolado_por ? ` por ${p.protocolado_por}` : ''}`
          : `criada ${dataHora(p.criado_em)}${p.criado_por ? ` por ${p.criado_por}` : ''}`}
      </p>
      {p.prazo && (
        <p className={`flex items-center gap-1 text-[11px] ${vencido ? 'text-[var(--r-acento)]' : 'text-neutral-500'}`}>
          <CalendarClock className="h-3 w-3" /> {p.prazo.situacao === 'cumprido' ? 'Cumpriu' : 'Cumpre'} “{p.prazo.descricao}”{p.prazo.vencimento ? ` · ${vencido ? 'venceu' : 'vence'} ${dataCurta(p.prazo.vencimento)}` : ''}
        </p>
      )}
      {p.mensagem && p.situacao !== 'protocolada' && <p className="text-[11px] text-[var(--r-acento)]">{p.mensagem}</p>}
      <div className="flex flex-wrap gap-1.5">
        <button type="button" className={botaoSec} onClick={() => void peticoesApi.arquivo(p.id, 0).then((r) => abrirPdf(r.arquivo)).catch((e) => onErro(mensagem(e, 'Não abriu.')))}><FileText className="h-3.5 w-3.5" /> Ver petição</button>
        {p.tem_recibo && <button type="button" className={botaoSec} onClick={() => void peticoesApi.recibo(p.id).then((r) => abrirPdf(r.recibo)).catch((e) => onErro(mensagem(e, 'Não abriu.')))}><ShieldCheck className="h-3.5 w-3.5" /> Recibo</button>}
        {editavel && <button type="button" className={botaoSec} onClick={onEditar}><Pencil className="h-3.5 w-3.5" /> Editar</button>}
        {advogado && ['rascunho', 'recusada', 'incerta'].includes(p.situacao) && (
          <button type="button" className={botaoSec} onClick={onProtocolar}><Send className="h-3.5 w-3.5" /> {p.situacao === 'rascunho' ? 'Protocolar' : 'Tentar de novo'}</button>
        )}
        {editavel && <button type="button" className={botaoSec} onClick={onApagar}><Trash2 className="h-3.5 w-3.5" /> Apagar</button>}
      </div>
    </div>
  );
}

export function Peticionar({ processoId, advogado }: { processoId: number; advogado: boolean }) {
  const [lista, setLista] = useState<Peticao[] | null>(null);
  const [editor, setEditor] = useState<'nova' | Peticao | null>(null);
  const [confirmar, setConfirmar] = useState<number | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    try { setLista((await peticoesApi.listar(processoId)).peticoes); } catch (e) { setErro(mensagem(e, 'Não foi possível carregar as petições.')); }
  }, [processoId]);
  useEffect(() => { void carregar(); }, [carregar]);

  async function apagar(p: Peticao) {
    if (!window.confirm(`Apagar o rascunho "${p.titulo}"?`)) return;
    try { await peticoesApi.apagar(p.id); await carregar(); } catch (e) { setErro(mensagem(e, 'Não foi possível apagar.')); }
  }
  const trocar = (p: Peticao) => setLista((l) => { const x = l ?? []; return x.some((y) => y.id === p.id) ? x.map((y) => (y.id === p.id ? p : y)) : [p, ...x]; });

  return (
    <section className="card-superficie space-y-3 rounded-[26px] p-5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-base font-semibold text-[#1c2026]"><Send className="h-4 w-4 text-neutral-500" /> Peticionar</h2>
        {!editor && <button type="button" onClick={() => { setEditor('nova'); setAviso(null); }} className={botaoSec}><Plus className="h-3.5 w-3.5" /> Nova petição</button>}
      </div>
      <p className="text-[11px] text-neutral-500">Petição intermediária direto no PJe, assinada com o seu certificado A1 (o mesmo cadastrado em Configurações › Tribunais).</p>
      {editor && (
        <EditorPeticao key={editor === 'nova' ? 'nova' : editor.id} processoId={processoId} peticao={editor === 'nova' ? undefined : editor}
          onFechar={() => setEditor(null)} onSalva={(p) => { setEditor(null); trocar(p); }} />
      )}
      {aviso && <p className="flex items-center gap-1.5 rounded-xl bg-[#dff2ea] px-3 py-2 text-[11px] text-[#174f3d]"><CheckCircle2 className="h-3.5 w-3.5 shrink-0" /> {aviso}</p>}
      {erro && <p className="rounded-xl bg-[#f3f1ec] px-3 py-2 text-[11px] text-[var(--r-acento)]">{erro}</p>}
      {lista === null ? <p className="flex items-center gap-2 text-xs text-neutral-400"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Carregando…</p>
        : lista.length === 0 && !editor ? <p className="text-xs text-neutral-500">Nenhuma petição por aqui ainda.</p>
        : lista.map((p) => (
          <div key={p.id} className="border-t border-black/[0.05] pt-3 first:border-0 first:pt-0">
            <CartaoPeticao p={p} advogado={advogado} onErro={setErro}
              onEditar={() => { setAviso(null); setEditor(p); }} onApagar={() => void apagar(p)}
              onProtocolar={() => { setAviso(null); setErro(null); setConfirmar(p.id); }} />
          </div>
        ))}
      {!advogado && <p className="text-[11px] text-neutral-400">Você monta o rascunho; um advogado da equipe confere e protocola.</p>}
      {confirmar && (
        <ConfirmarProtocolo peticaoId={confirmar} onFechar={() => { setConfirmar(null); void carregar(); }}
          onFeito={(p, msg) => { setConfirmar(null); setAviso(msg); trocar(p); }} />
      )}
    </section>
  );
}

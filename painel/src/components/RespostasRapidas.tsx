import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Building2, Loader2, Pencil, Plus, Search, Trash2, UserRound, X, Zap } from 'lucide-react';
import { ErroApi } from '../lib/api';
import { atendimentoWhatsappApi, type WaRespostaDados, type WaRespostaRapida } from '../lib/api-atendimento';

// Respostas rápidas do WhatsApp (como as macros da GPI): escolhidas pelo botão ⚡, por Ctrl+/ ou digitando /atalho.
// Escolher NÃO envia: o texto (com {nome}, {atendente}... já preenchidos) vai para a caixa de mensagem.

/** respostas que combinam com a busca: atalho e título primeiro, depois texto e categoria */
export function filtrarRespostas(lista: WaRespostaRapida[], termo: string) {
  const t = termo.trim().toLowerCase().replace(/^\//, '');
  if (!t) return lista;
  const pontos = (r: WaRespostaRapida) =>
    (r.atalho?.startsWith(t) ? 4 : 0) +
    (r.titulo.toLowerCase().includes(t) ? 2 : 0) +
    (r.texto.toLowerCase().includes(t) || (r.categoria || '').toLowerCase().includes(t) ? 1 : 0);
  return lista
    .map((r) => [r, pontos(r)] as const)
    .filter(([, p]) => p > 0)
    .sort((a, b) => b[1] - a[1] || b[0].usos - a[0].usos)
    .map(([r]) => r);
}

/** agrupa por categoria ("Geral" por último), mais usadas primeiro */
function agrupar(lista: WaRespostaRapida[]) {
  const grupos = new Map<string, WaRespostaRapida[]>();
  for (const r of lista) {
    const g = r.categoria?.trim() || 'Geral';
    if (!grupos.has(g)) grupos.set(g, []);
    grupos.get(g)!.push(r);
  }
  return [...grupos.entries()].sort(([a], [b]) => (a === 'Geral' ? 1 : b === 'Geral' ? -1 : a.localeCompare(b, 'pt-BR')));
}

export function SeletorRespostas({
  respostas,
  carregando,
  onEscolher,
  onFechar,
  onGerenciar,
}: {
  respostas: WaRespostaRapida[];
  carregando: boolean;
  onEscolher: (r: WaRespostaRapida) => void;
  onFechar: () => void;
  onGerenciar: () => void;
}) {
  const [busca, setBusca] = useState('');
  const entrada = useRef<HTMLInputElement>(null);
  useEffect(() => entrada.current?.focus(), []);
  const filtradas = useMemo(() => filtrarRespostas(respostas, busca), [respostas, busca]);

  return (
    <div className="absolute bottom-full left-0 mb-2 w-[min(28rem,90vw)] rounded-2xl bg-white border border-black/10 shadow-lg z-20 overflow-hidden">
      <div className="flex items-center gap-2 border-b border-black/[0.06] p-2">
        <Search className="w-3.5 h-3.5 text-neutral-400 ml-1.5" />
        <input
          ref={entrada}
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') onFechar();
            if (e.key === 'Enter' && filtradas[0]) {
              e.preventDefault();
              onEscolher(filtradas[0]);
            }
          }}
          placeholder="Buscar resposta (título, /atalho, texto)"
          className="flex-1 bg-transparent text-xs text-[#1c2026] placeholder:text-neutral-400 focus:outline-none py-1"
        />
        <button type="button" onClick={onFechar} aria-label="Fechar" className="p-1 rounded-full hover:bg-neutral-100 cursor-pointer">
          <X className="w-3.5 h-3.5 text-neutral-500" />
        </button>
      </div>
      <div className="max-h-72 overflow-y-auto p-1.5">
        {carregando ? (
          <div className="flex items-center gap-2 p-3 text-xs text-neutral-500">
            <Loader2 className="w-3.5 h-3.5 animate-spin" /> Carregando...
          </div>
        ) : !filtradas.length ? (
          <div className="p-4 text-center text-xs text-neutral-500">
            <Zap className="w-6 h-6 mx-auto mb-1.5 text-neutral-300" />
            {respostas.length ? 'Nenhuma resposta com essa busca.' : 'Nenhuma resposta rápida ainda.'}
          </div>
        ) : (
          agrupar(filtradas).map(([grupo, itens]) => (
            <div key={grupo} className="mb-1">
              <div className="px-2 pt-1.5 pb-1 text-[10px] font-semibold uppercase tracking-wide text-neutral-400">{grupo}</div>
              {itens.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => onEscolher(r)}
                  className="w-full text-left rounded-xl px-2.5 py-2 hover:bg-[#f6f5f2] transition cursor-pointer"
                >
                  <div className="flex items-center gap-1.5 text-xs font-medium text-[#1c2026]">
                    {r.do_escritorio ? (
                      <Building2 className="w-3 h-3 text-neutral-400 shrink-0" aria-label="Do escritório" />
                    ) : (
                      <UserRound className="w-3 h-3 text-neutral-400 shrink-0" aria-label="Pessoal" />
                    )}
                    <span className="truncate">{r.titulo}</span>
                    {r.atalho && <span className="ml-auto font-mono text-[10px] text-[#e07a5f]">/{r.atalho}</span>}
                  </div>
                  <div className="text-[11px] text-neutral-500 line-clamp-2 mt-0.5">{r.texto}</div>
                </button>
              ))}
            </div>
          ))
        )}
      </div>
      <div className="flex items-center justify-between border-t border-black/[0.06] px-3 py-2 text-[10px] text-neutral-400">
        <span>Enter escolhe a primeira · Esc fecha · Ctrl+/ abre</span>
        <button type="button" onClick={onGerenciar} className="font-medium text-[#1c2026] hover:underline cursor-pointer">
          Gerenciar
        </button>
      </div>
    </div>
  );
}

const VAZIO: WaRespostaDados = { titulo: '', texto: '', categoria: '', atalho: '', do_escritorio: false };

export function GerenciarRespostas({
  respostas,
  podeEscritorio,
  onFechar,
  onMudou,
}: {
  respostas: WaRespostaRapida[];
  podeEscritorio: boolean;
  onFechar: () => void;
  onMudou: () => void;
}) {
  const [editando, setEditando] = useState<number | 'nova' | null>(null);
  const [form, setForm] = useState<WaRespostaDados>(VAZIO);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  function abrir(r: WaRespostaRapida | null) {
    setErro(null);
    setEditando(r ? r.id : 'nova');
    setForm(r ? { titulo: r.titulo, texto: r.texto, categoria: r.categoria || '', atalho: r.atalho || '', do_escritorio: r.do_escritorio } : { ...VAZIO, do_escritorio: podeEscritorio });
  }

  async function salvar(e: FormEvent) {
    e.preventDefault();
    setOcupado(true);
    setErro(null);
    try {
      const dados = { titulo: form.titulo, texto: form.texto, categoria: form.categoria || null, atalho: form.atalho || null };
      if (editando === 'nova') await atendimentoWhatsappApi.criarResposta({ ...dados, do_escritorio: !!form.do_escritorio });
      else if (editando !== null) await atendimentoWhatsappApi.editarResposta(editando, dados);
      setEditando(null);
      onMudou();
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Não foi possível salvar.');
    } finally {
      setOcupado(false);
    }
  }

  async function apagar(r: WaRespostaRapida) {
    if (!window.confirm(`Apagar a resposta "${r.titulo}"?`)) return;
    try {
      await atendimentoWhatsappApi.apagarResposta(r.id);
      onMudou();
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Não foi possível apagar.');
    }
  }

  const podeMexer = (r: WaRespostaRapida) => !r.do_escritorio || podeEscritorio;
  const campo = 'w-full rounded-xl bg-white border border-black/10 px-3 py-2 text-xs text-[#1c2026] placeholder:text-neutral-400 focus:outline-none focus:border-[#e07a5f]';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4" role="dialog" aria-modal="true" aria-label="Respostas rápidas">
      <div className="w-full max-w-2xl max-h-[85vh] overflow-hidden rounded-3xl bg-white shadow-xl flex flex-col">
        <div className="flex items-center justify-between px-6 py-4 border-b border-black/[0.06]">
          <div>
            <h2 className="text-base font-semibold text-[#1c2026] flex items-center gap-2">
              <Zap className="w-4 h-4 text-[#e07a5f]" /> Respostas rápidas
            </h2>
            <p className="text-[11px] text-neutral-500">
              Variáveis: {'{nome}'} (primeiro nome do contato), {'{cliente}'} (nome completo), {'{atendente}'} (você), {'{escritorio}'}.
            </p>
          </div>
          <button type="button" onClick={onFechar} aria-label="Fechar" className="p-1.5 rounded-full hover:bg-neutral-100 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-3">
          {erro && <div className="rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-700">{erro}</div>}

          {editando !== null ? (
            <form onSubmit={(e) => void salvar(e)} className="space-y-3 rounded-2xl bg-[#f6f5f2] p-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="sm:col-span-2 space-y-1">
                  <span className="text-xs font-medium text-[#1c2026]">Título *</span>
                  <input className={campo} value={form.titulo} maxLength={80} required onChange={(e) => setForm({ ...form, titulo: e.target.value })} />
                </label>
                <label className="space-y-1">
                  <span className="text-xs font-medium text-[#1c2026]">Atalho</span>
                  <input
                    className={`${campo} font-mono`}
                    value={form.atalho || ''}
                    maxLength={31}
                    placeholder="/docs"
                    onChange={(e) => setForm({ ...form, atalho: e.target.value.toLowerCase().replace(/\s/g, '') })}
                  />
                </label>
              </div>
              <label className="block space-y-1">
                <span className="text-xs font-medium text-[#1c2026]">Categoria</span>
                <input className={campo} value={form.categoria || ''} maxLength={40} placeholder="Ex.: Documentos" onChange={(e) => setForm({ ...form, categoria: e.target.value })} />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-medium text-[#1c2026]">Texto *</span>
                <textarea
                  className={`${campo} resize-y`}
                  rows={4}
                  value={form.texto}
                  maxLength={4000}
                  required
                  placeholder="Olá, {nome}! ..."
                  onChange={(e) => setForm({ ...form, texto: e.target.value })}
                />
              </label>
              {editando === 'nova' && podeEscritorio && (
                <label className="flex items-center gap-2 text-xs text-[#1c2026]">
                  <input type="checkbox" checked={!!form.do_escritorio} onChange={(e) => setForm({ ...form, do_escritorio: e.target.checked })} />
                  Do escritório (toda a equipe usa). Desmarcado: só você vê.
                </label>
              )}
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setEditando(null)} className="rounded-full px-4 py-2 text-xs font-medium text-neutral-600 hover:bg-white cursor-pointer">
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={ocupado}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#1c2026] text-white px-4 py-2 text-xs font-medium hover:bg-neutral-800 cursor-pointer disabled:opacity-50"
                >
                  {ocupado && <Loader2 className="w-3.5 h-3.5 animate-spin" />} Salvar
                </button>
              </div>
            </form>
          ) : (
            <button
              type="button"
              onClick={() => abrir(null)}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#1c2026] text-white px-4 py-2 text-xs font-medium hover:bg-neutral-800 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> Nova resposta
            </button>
          )}

          {agrupar(respostas).map(([grupo, itens]) => (
            <div key={grupo}>
              <div className="pt-2 pb-1 text-[10px] font-semibold uppercase tracking-wide text-neutral-400">{grupo}</div>
              <div className="space-y-1.5">
                {itens.map((r) => (
                  <div key={r.id} className="rounded-2xl border border-black/[0.06] px-3.5 py-2.5 flex items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 text-xs font-medium text-[#1c2026]">
                        {r.do_escritorio ? <Building2 className="w-3 h-3 text-neutral-400" /> : <UserRound className="w-3 h-3 text-neutral-400" />}
                        {r.titulo}
                        {r.atalho && <span className="font-mono text-[10px] text-[#e07a5f]">/{r.atalho}</span>}
                        <span className="text-[10px] text-neutral-400">{r.do_escritorio ? 'do escritório' : 'pessoal'} · {r.usos} usos</span>
                      </div>
                      <div className="text-[11px] text-neutral-500 whitespace-pre-line line-clamp-3 mt-0.5">{r.texto}</div>
                    </div>
                    {podeMexer(r) && (
                      <div className="flex gap-1 shrink-0">
                        <button type="button" aria-label={`Editar ${r.titulo}`} onClick={() => abrir(r)} className="p-1.5 rounded-full hover:bg-neutral-100 cursor-pointer">
                          <Pencil className="w-3.5 h-3.5 text-neutral-500" />
                        </button>
                        <button type="button" aria-label={`Apagar ${r.titulo}`} onClick={() => void apagar(r)} className="p-1.5 rounded-full hover:bg-rose-50 cursor-pointer">
                          <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

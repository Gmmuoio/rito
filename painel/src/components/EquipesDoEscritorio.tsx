// Aba "Equipes" (Escritório): cada equipe com quem faz parte e o que ela tem aberto.
// O dono escolhe os membros; os outros só veem. As equipes são os setores do atendimento.
import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check, Pencil, X } from 'lucide-react';
import { equipeApi, type MembroEquipe, type SessaoRito } from '../lib/api';
import { equipesApi, type Equipe } from '../lib/api-equipes';
import { iniciais } from '../lib/format';

export function EquipesDoEscritorio({ sessao, alvoAcoes }: { sessao: SessaoRito; alvoAcoes?: HTMLElement | null }) {
  const acoes = (n: ReactNode) => (alvoAcoes ? createPortal(n, alvoAcoes) : <div className="flex justify-end gap-2">{n}</div>);
  const dono = sessao.usuario.papel === 'dono';
  const [equipes, setEquipes] = useState<Equipe[] | null>(null);
  const [semEquipe, setSemEquipe] = useState(0);
  const [pessoas, setPessoas] = useState<MembroEquipe[]>([]);
  const [editando, setEditando] = useState<number | null>(null);
  const [marcados, setMarcados] = useState<number[]>([]);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  async function carregar() {
    setErro(null);
    try {
      const r = await equipesApi.listar();
      setEquipes(r.equipes.filter((e) => e.ativo));
      setSemEquipe(r.processos_sem_equipe);
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível carregar as equipes.');
      setEquipes([]);
    }
  }

  useEffect(() => {
    void carregar();
    if (dono) equipeApi.listar().then((r) => setPessoas(r.equipe.filter((p) => p.ativo))).catch(() => setPessoas([]));
  }, [dono]);

  function editar(e: Equipe) {
    setEditando(e.id);
    setMarcados(e.membros.map((m) => m.id));
  }

  async function salvar(id: number) {
    setSalvando(true);
    setErro(null);
    try {
      await equipesApi.definirMembros(id, marcados);
      setEditando(null);
      await carregar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível salvar.');
    } finally {
      setSalvando(false);
    }
  }

  if (equipes === null) return <div className="card-superficie rounded-[26px] p-6 text-sm text-neutral-500">Carregando equipes…</div>;

  return (
    <div className="space-y-4">
      {semEquipe > 0 && acoes(
        <span className="k-pilula" data-tom="alerta">{semEquipe} {semEquipe === 1 ? 'processo sem equipe' : 'processos sem equipe'}</span>,
      )}

      {erro && <div className="rounded-2xl bg-red-50 border border-red-200 p-3 text-sm text-red-800">{erro}</div>}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {equipes.map((e) => (
          <article key={e.id} className="card-superficie rounded-[26px] p-5 flex flex-col gap-4 min-w-0">
            <header className="flex items-center gap-2.5">
              <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: e.cor }} aria-hidden="true" />
              <h3 className="text-[15px] font-medium tracking-[-0.01em] truncate flex-1">{e.nome}</h3>
              {e.minha && <span className="text-[11px] text-neutral-500 rito-texto-secundario">sua equipe</span>}
            </header>

            <dl className="grid grid-cols-3 gap-2">
              {[
                ['processos', e.processos],
                ['prazos', e.prazos_abertos],
                ['conversas', e.conversas_abertas],
              ].map(([rotulo, n]) => (
                <div key={rotulo} className="rounded-2xl bg-[#faf9f7] px-3 py-2.5">
                  <dd className="text-[24px] font-light tracking-[-0.03em] tabular-nums leading-none">{n}</dd>
                  <dt className="mt-1.5 text-[11px] text-neutral-500 rito-texto-secundario">{rotulo}</dt>
                </div>
              ))}
            </dl>

            {editando === e.id ? (
              <div className="space-y-2">
                <div className="max-h-[220px] overflow-y-auto scroll-suave space-y-0.5 -mx-1 px-1">
                  {pessoas.map((p) => {
                    const ok = marcados.includes(p.id);
                    return (
                      <label key={p.id} className="flex items-center gap-2.5 rounded-xl px-2 py-1.5 text-[13px] cursor-pointer hover:bg-[#faf9f7]">
                        <input
                          type="checkbox"
                          className="accent-[#1c2026]"
                          checked={ok}
                          onChange={() => setMarcados((m) => (ok ? m.filter((x) => x !== p.id) : [...m, p.id]))}
                        />
                        <span className="truncate flex-1">{p.nome}</span>
                        <span className="text-[11px] text-neutral-500">{p.papel_rotulo}</span>
                      </label>
                    );
                  })}
                </div>
                <div className="flex gap-2">
                  <button type="button" disabled={salvando} onClick={() => void salvar(e.id)} className="inline-flex items-center gap-1.5 rounded-full bg-[#1c2026] text-white px-3.5 py-1.5 text-[12px] font-medium cursor-pointer disabled:opacity-50">
                    <Check className="w-3.5 h-3.5" /> Salvar
                  </button>
                  <button type="button" onClick={() => setEditando(null)} className="inline-flex items-center gap-1.5 rounded-full border border-black/10 px-3.5 py-1.5 text-[12px] cursor-pointer">
                    <X className="w-3.5 h-3.5" /> Cancelar
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-2 mt-auto">
                <div className="flex -space-x-2 min-w-0">
                  {e.membros.length === 0 && <span className="text-[12px] text-neutral-500 rito-texto-secundario">Ninguém ainda</span>}
                  {e.membros.slice(0, 6).map((m) => (
                    <span key={m.id} title={m.nome} className="w-8 h-8 rounded-full grid place-items-center text-[11px] font-medium bg-[#f3f1ec] ring-2 ring-white equipe-avatar">
                      {iniciais(m.nome)}
                    </span>
                  ))}
                  {e.membros.length > 6 && (
                    <span className="w-8 h-8 rounded-full grid place-items-center text-[11px] bg-[#f3f1ec] ring-2 ring-white equipe-avatar">+{e.membros.length - 6}</span>
                  )}
                </div>
                {dono && (
                  <button type="button" onClick={() => editar(e)} aria-label={`Escolher quem é da equipe ${e.nome}`} className="rito-btn-circulo w-8 h-8 rounded-full grid place-items-center border border-black/[0.07] bg-white cursor-pointer">
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}
          </article>
        ))}
      </div>
    </div>
  );
}

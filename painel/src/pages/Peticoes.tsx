/**
 * PETIÇÕES — a fila do escritório: rascunhos esperando protocolo (o estagiário monta, o advogado protocola), petições
 * recusadas pelo tribunal, envios a conferir no PJe e as protocoladas dos últimos 60 dias. Ordenada pelo prazo mais
 * perto. Dados de GET /api/peticoes (api/src/rotas-peticoes.js).
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Loader2, RefreshCw } from 'lucide-react';
import { Botao, Migalha, Topo } from '../ui/kit';
import { ErroApi, type SessaoRito } from '../lib/api';
import { peticoesApi, type Peticao } from '../lib/api-peticoes';
import { CartaoPeticao, ConfirmarProtocolo, EditorPeticao } from '../components/Peticionar';

type Aba = 'pendentes' | 'protocoladas';
const mensagem = (e: unknown, padrao: string) => (e instanceof ErroApi || e instanceof Error ? e.message : padrao);

export function PaginaPeticoes({ sessao, embutida }: { sessao: SessaoRito; embutida?: boolean }) {
  const advogado = sessao.permissoes.advogado;
  const [aba, setAba] = useState<Aba>('pendentes');
  const [lista, setLista] = useState<Peticao[] | null>(null);
  const [contagem, setContagem] = useState<{ a_protocolar: number; conferir: number } | null>(null);
  const [editando, setEditando] = useState<Peticao | null>(null);
  const [confirmar, setConfirmar] = useState<number | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    setErro(null);
    try {
      const r = await peticoesApi.fila(aba === 'protocoladas');
      setLista(r.peticoes);
      setContagem(r.contagem);
    } catch (e) {
      setErro(mensagem(e, 'Não foi possível carregar as petições.'));
    }
  }, [aba]);
  useEffect(() => { setLista(null); void carregar(); }, [carregar]);

  // grupos da fila: o que precisa de alguém agora primeiro
  const grupos = useMemo(() => {
    if (!lista || aba === 'protocoladas') return [{ titulo: null as string | null, itens: lista ?? [] }];
    const de = (s: Peticao['situacao'][]) => lista.filter((p) => s.includes(p.situacao));
    return [
      { titulo: 'Conferir no PJe', itens: de(['incerta', 'enviando']) },
      { titulo: 'Recusadas pelo tribunal', itens: de(['recusada']) },
      { titulo: 'Rascunhos esperando protocolo', itens: de(['rascunho']) },
    ].filter((g) => g.itens.length);
  }, [lista, aba]);

  async function apagar(p: Peticao) {
    if (!window.confirm(`Apagar o rascunho "${p.titulo}"?`)) return;
    try { await peticoesApi.apagar(p.id); await carregar(); } catch (e) { setErro(mensagem(e, 'Não foi possível apagar.')); }
  }

  return (
    <div className="space-y-4">
      {!embutida && <Topo
        linha={<><Migalha para="processos" rotulo="Processos" />{contagem && <span>· {contagem.a_protocolar} esperando protocolo{contagem.conferir ? ` · ${contagem.conferir} a conferir no PJe` : ''}</span>}</>}
        titulo="Petições"
        acoes={<Botao icone={RefreshCw} onClick={() => void carregar()}>Atualizar</Botao>}
      />}

      <nav className="k-abas self-start" aria-label="Petições">
        {(['pendentes', 'protocoladas'] as Aba[]).map((a) => (
          <button key={a} type="button" data-ativo={aba === a} onClick={() => setAba(a)}>
            {a === 'pendentes' ? 'A protocolar' : 'Protocoladas (60 dias)'}
          </button>
        ))}
      </nav>

      {aviso && <p className="flex items-center gap-1.5 rounded-xl bg-[#dff2ea] px-3 py-2 text-xs text-[#174f3d]"><CheckCircle2 className="h-3.5 w-3.5 shrink-0" /> {aviso}</p>}
      {erro && <p className="rounded-xl bg-[#f3f1ec] px-3 py-2 text-xs text-[var(--r-acento)]">{erro}</p>}

      {editando && (
        <section className="card-superficie rounded-[26px] p-5">
          <EditorPeticao key={editando.id} processoId={editando.processo_id} peticao={editando}
            onFechar={() => setEditando(null)} onSalva={() => { setEditando(null); void carregar(); }} />
        </section>
      )}

      {lista === null ? (
        <p className="flex items-center gap-2 text-xs text-neutral-400"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Carregando…</p>
      ) : lista.length === 0 ? (
        <section className="card-superficie rounded-[26px] p-6 text-center text-sm text-neutral-500">
          {aba === 'pendentes' ? 'Nenhuma petição esperando. Para começar, abra um processo e use “Nova petição” no cartão Peticionar.' : 'Nenhuma petição protocolada nos últimos 60 dias.'}
        </section>
      ) : grupos.map((g) => (
        <section key={g.titulo ?? 'todas'} className="card-superficie space-y-3 rounded-[26px] p-5">
          {g.titulo && <h2 className="text-sm font-semibold text-[#1c2026]">{g.titulo} <span className="font-normal text-neutral-400">({g.itens.length})</span></h2>}
          {g.itens.map((p) => (
            <div key={p.id} className="border-t border-black/[0.05] pt-3 first:border-0 first:pt-0">
              <CartaoPeticao p={p} advogado={advogado} mostrarProcesso onErro={setErro}
                onEditar={() => { setAviso(null); setEditando(p); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
                onApagar={() => void apagar(p)}
                onProtocolar={() => { setAviso(null); setErro(null); setConfirmar(p.id); }} />
            </div>
          ))}
        </section>
      ))}

      {confirmar && (
        <ConfirmarProtocolo peticaoId={confirmar} onFechar={() => { setConfirmar(null); void carregar(); }}
          onFeito={(_p, msg) => { setConfirmar(null); setAviso(msg); void carregar(); }} />
      )}
    </div>
  );
}

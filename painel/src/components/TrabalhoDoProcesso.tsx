// Dentro do processo: as peças e as intimações dele (antes ficavam em telas separadas).
import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, ExternalLink, FileSignature, Gavel, Plus } from 'lucide-react';
import { ErroApi, pecasApi, type PecaResumo } from '../lib/api';
import { intimacoesApi, type IntimacaoResumo } from '../lib/api-intimacoes';

const dataBr = (iso?: string | null) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '—');
const SITUACAO_PECA: Record<string, string> = { rascunho: 'Rascunho', revisao: 'Em revisão', pronta: 'Pronta', protocolada: 'Protocolada' };
const abrirPeca = (id: number) => window.dispatchEvent(new CustomEvent('rito:abrir-peca', { detail: id }));

export function TrabalhoDoProcesso({ processoId, numeroCnj, juridico, onMudou }: { processoId: number; numeroCnj: string | null; juridico: boolean; onMudou?: () => void }) {
  const [pecas, setPecas] = useState<PecaResumo[]>([]);
  const [intimacoes, setIntimacoes] = useState<IntimacaoResumo[]>([]);
  const [erro, setErro] = useState<string | null>(null);
  const [criando, setCriando] = useState(false);

  const carregar = useCallback(async () => {
    if (!juridico) return;
    const [p, i] = await Promise.all([
      pecasApi.listar().then((r) => r.pecas.filter((x) => numeroCnj && x.numero_cnj === numeroCnj)).catch(() => []),
      intimacoesApi.listar({ processo: processoId, limite: 50 }).then((r) => r.intimacoes.filter((x) => !x.cancelada)).catch(() => []),
    ]);
    setPecas(p); setIntimacoes(i);
  }, [processoId, numeroCnj, juridico]);
  useEffect(() => { void carregar(); }, [carregar]);

  if (!juridico) return null;

  async function novaPeca() {
    setCriando(true); setErro(null);
    try { const r = await pecasApi.criar({ processo_id: processoId }); abrirPeca(r.peca.id); }
    catch (e) { setErro(e instanceof ErroApi ? e.message : 'Não foi possível criar a peça.'); }
    finally { setCriando(false); }
  }
  async function lida(id: number) {
    try { await intimacoesApi.marcarLida(id); await carregar(); onMudou?.(); }
    catch (e) { setErro(e instanceof ErroApi ? e.message : 'Não foi possível marcar como lida.'); }
  }

  return (
    <>
      <section className="card-superficie space-y-3 rounded-[26px] p-5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-base font-semibold text-[#1c2026]"><FileSignature className="h-4 w-4" /> Peças <span className="text-sm font-normal text-neutral-400">({pecas.length})</span></h2>
          <button type="button" onClick={() => void novaPeca()} disabled={criando}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#17191e] px-3 py-1.5 text-xs font-medium text-white cursor-pointer disabled:opacity-50">
            <Plus className="h-3.5 w-3.5" /> {criando ? 'Criando…' : 'Nova peça'}
          </button>
        </div>
        {erro && <p className="text-xs text-[var(--r-acento)]">{erro}</p>}
        {pecas.length === 0 ? <p className="text-xs text-neutral-500">Nenhuma peça deste processo ainda.</p> : pecas.map((p) => (
          <button key={p.id} type="button" onClick={() => abrirPeca(p.id)}
            className="flex w-full items-center justify-between gap-2 border-t border-black/[0.05] py-2 text-left text-xs first:border-0 cursor-pointer hover:opacity-80">
            <span className="min-w-0"><span className="block truncate font-medium text-[#1c2026]">{p.titulo}</span><span className="text-neutral-400">atualizada {dataBr(p.atualizado_em)}{p.atualizado_por_nome ? ` por ${p.atualizado_por_nome}` : ''}</span></span>
            <span className="shrink-0 rounded-full border border-black/[0.08] px-2 py-0.5 text-[11px]">{SITUACAO_PECA[p.situacao] || p.situacao}</span>
          </button>
        ))}
      </section>

      <section className="card-superficie space-y-3 rounded-[26px] p-5">
        <h2 className="flex items-center gap-2 text-base font-semibold text-[#1c2026]"><Gavel className="h-4 w-4" /> Intimações <span className="text-sm font-normal text-neutral-400">({intimacoes.length})</span></h2>
        {intimacoes.length === 0 ? <p className="text-xs text-neutral-500">Nenhuma intimação deste processo.</p> : intimacoes.slice(0, 12).map((i) => (
          <div key={i.id} className="border-t border-black/[0.05] py-2 text-xs first:border-0">
            <div className="flex items-center gap-1.5">
              <b className="tabular-nums text-[#1c2026]">{dataBr(i.data_disponibilizacao)}</b>
              {i.nova && <span className="rounded-full bg-[var(--r-acento)] px-2 py-0.5 text-[10px] font-semibold text-white">nova</span>}
              {i.tem_prazo && <span className="rounded-full border border-black/[0.1] px-2 py-0.5 text-[10px]">com prazo</span>}
            </div>
            <p className="mt-1 line-clamp-3 text-neutral-700">{i.resumo || i.tipo_comunicacao}</p>
            <div className="mt-1.5 flex items-center gap-3">
              {i.nova && <button type="button" onClick={() => void lida(i.id)} className="inline-flex items-center gap-1 font-medium cursor-pointer"><CheckCircle2 className="h-3.5 w-3.5" /> Marcar lida</button>}
              {i.link && <a href={i.link} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-neutral-500 hover:underline">Publicação <ExternalLink className="h-3 w-3" /></a>}
            </div>
          </div>
        ))}
      </section>
    </>
  );
}

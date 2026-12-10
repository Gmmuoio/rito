import { useCallback, useEffect, useState } from 'react';
import { BookOpen, Bot, ChevronDown, ExternalLink, Loader2, MessageCircle, Scale } from 'lucide-react';
import { ErroApi } from '../lib/api';
import { cerebroApi, type CerebroProcesso as Cerebro } from '../lib/api-cerebro';

const dataBr = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const ehLink = (s: string | null) => !!s && /^https:\/\//.test(s);

// Card "O que a lei diz" no processo aberto: cada ato relevante com o significado, os artigos (texto do índice de
// legislação, quando instalado) e como o cliente é avisado; precedentes pelos assuntos; e a leitura da IA (opcional).
export function CerebroProcesso({ processoId }: { processoId: number }) {
  const [c, setC] = useState<Cerebro | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [carregandoIa, setCarregandoIa] = useState(false);
  const [aberto, setAberto] = useState<number | null>(0);

  const carregar = useCallback(async (ia = false) => {
    setErro(null);
    if (ia) setCarregandoIa(true);
    try {
      setC(await cerebroApi.obter(processoId, ia));
    } catch (e) {
      setErro(e instanceof ErroApi ? e.message : 'Não foi possível abrir o que a lei diz deste processo.');
    } finally {
      setCarregandoIa(false);
    }
  }, [processoId]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  return (
    <section className="card-superficie space-y-3 rounded-[26px] p-5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-base font-semibold text-[#1c2026]">
          <Scale className="h-4 w-4 text-neutral-500" /> O que a lei diz
        </h2>
        {c && (
          <span className="rounded-full bg-[#f3f1ec] px-2.5 py-0.5 text-[11px] font-medium text-neutral-600">
            {c.ramo === 'trabalho' ? 'Trabalhista (CLT + CPC)' : c.ramo === 'juizado' ? 'Juizado Especial (Lei 9.099)' : 'Cível (CPC)'}
          </span>
        )}
      </div>
      {erro && <p className="text-xs text-red-700">{erro}</p>}
      {!c && !erro && (
        <p className="flex items-center gap-2 text-xs text-neutral-500">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Lendo os atos do processo…
        </p>
      )}
      {c && (
        <>
          {c.atos.length === 0 ? (
            <p className="text-xs text-neutral-500">Nenhum ato relevante registrado ainda.</p>
          ) : (
            c.atos.map((a, i) => (
              <div key={`${a.data}-${i}`} className="rounded-2xl border border-black/[0.06] bg-[#faf9f7]">
                <button
                  type="button"
                  onClick={() => setAberto((x) => (x === i ? null : i))}
                  className="flex w-full items-start justify-between gap-2 p-3 text-left cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="text-[11px] text-neutral-500">
                      <b className="tabular-nums text-[#1c2026]">{dataBr(a.data)}</b> · {a.rotulo || a.nome}
                    </div>
                    <p className="mt-0.5 text-xs text-[#1c2026]">{a.significado}</p>
                  </div>
                  <ChevronDown className={`h-4 w-4 shrink-0 text-neutral-400 transition ${aberto === i ? 'rotate-180' : ''}`} />
                </button>
                {aberto === i && (
                  <div className="space-y-2 border-t border-black/[0.05] px-3 pb-3 pt-2">
                    {a.fundamentos.map((f) => (
                      <div key={f.referencia} className="text-[11px]">
                        <div className="flex items-center gap-1.5 font-semibold text-[#1c2026]">
                          <BookOpen className="h-3 w-3 text-neutral-400" /> {f.referencia}
                          {ehLink(f.fonte) && (
                            <a href={f.fonte!} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-0.5 font-normal text-neutral-500 hover:underline">
                              fonte <ExternalLink className="h-2.5 w-2.5" />
                            </a>
                          )}
                        </div>
                        {f.texto && <p className="mt-0.5 text-neutral-600">{f.texto}</p>}
                      </div>
                    ))}
                    <div className="rounded-xl bg-[#eef6f1] px-2.5 py-1.5 text-[11px] text-[#174f3d]">
                      <span className="inline-flex items-center gap-1 font-semibold">
                        <MessageCircle className="h-3 w-3" /> Como o cliente fica sabendo:
                      </span>{' '}
                      {a.para_o_cliente}
                    </div>
                  </div>
                )}
              </div>
            ))
          )}

          {c.precedentes.length > 0 && (
            <div className="space-y-1.5">
              <h3 className="text-xs font-semibold text-[#1c2026]">Precedentes para conferir (pelos assuntos)</h3>
              {c.precedentes.map((x) => (
                <div key={x.titulo} className="rounded-xl border border-black/[0.06] p-2.5 text-[11px]">
                  <div className="font-medium text-[#1c2026]">
                    {x.titulo}
                    {x.tribunal ? ` · ${x.tribunal}` : ''}
                  </div>
                  {x.trecho && <p className="mt-0.5 text-neutral-600 line-clamp-3">{x.trecho}</p>}
                </div>
              ))}
            </div>
          )}

          {c.ia?.texto ? (
            <div className="rounded-2xl bg-[var(--r-sup-3)] p-3">
              <div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold text-[var(--r-tinta)]">
                <Bot className="h-3.5 w-3.5" /> Leitura da IA{c.ia.provedor ? ` · ${c.ia.provedor}` : ''}
              </div>
              <p className="whitespace-pre-line text-xs leading-relaxed text-neutral-700">{c.ia.texto}</p>
            </div>
          ) : (
            <button
              type="button"
              disabled={carregandoIa}
              onClick={() => void carregar(true)}
              className="inline-flex items-center gap-1.5 rounded-full border border-black/10 bg-white px-3 py-1.5 text-xs font-medium text-neutral-700 hover:border-black/25 transition cursor-pointer disabled:opacity-50"
            >
              {carregandoIa ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Bot className="h-3.5 w-3.5" />} Pedir a leitura da IA
            </button>
          )}
          {c.ia?.aviso && <p className="text-[11px] text-neutral-600">{c.ia.aviso}</p>}
          <p className="text-[11px] text-neutral-400">
            {c.aviso} Índice de legislação: {c.indice_legislacao}.
          </p>
        </>
      )}
    </section>
  );
}

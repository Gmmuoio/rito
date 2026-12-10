import { useCallback, useEffect, useState } from 'react';
import { BellRing, Check, Loader2, Trash2, X } from 'lucide-react';
import { ErroApi } from '../lib/api';
import { cerebroApi, type AvisoCliente, type ModoAviso } from '../lib/api-cerebro';

const SITUACAO: Record<AvisoCliente['situacao'], { rotulo: string; tom: string }> = {
  revisao: { rotulo: 'Esperando revisão', tom: 'bg-amber-50 text-amber-800' },
  pendente: { rotulo: 'Na fila', tom: 'bg-indigo-50 text-indigo-700' },
  enviada: { rotulo: 'Enviado', tom: 'bg-emerald-50 text-emerald-700' },
  cancelada: { rotulo: 'Cancelado', tom: 'bg-neutral-100 text-neutral-500' },
  erro: { rotulo: 'Erro', tom: 'bg-rose-50 text-rose-700' },
};
const MODOS: Array<{ id: ModoAviso; rotulo: string; ajuda: string }> = [
  { id: 'automatico', rotulo: 'Automático', ajuda: 'O aviso sai pela fila da secretaria (no horário permitido).' },
  { id: 'revisar', rotulo: 'Revisar antes', ajuda: 'O aviso espera um advogado aprovar (pode editar o texto).' },
  { id: 'desligado', rotulo: 'Desligado', ajuda: 'Nenhum aviso automático.' },
];

// Avisos de novidade do processo ao cliente vinculado (src/cerebro.js): modo, revisão e histórico.
export function AvisosClientes({ podeMudarModo, onFechar }: { podeMudarModo: boolean; onFechar: () => void }) {
  const [avisos, setAvisos] = useState<AvisoCliente[]>([]);
  const [modo, setModo] = useState<ModoAviso | null>(null);
  const [editando, setEditando] = useState<Record<number, string>>({});
  const [ocupado, setOcupado] = useState<number | 'modo' | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    try {
      const [a, c] = await Promise.all([cerebroApi.avisos(), cerebroApi.config()]);
      setAvisos(a.avisos);
      setModo(c.config.atualizar_cliente?.modo ?? 'automatico');
    } catch (e) {
      setErro(e instanceof ErroApi ? e.message : 'Erro ao carregar os avisos.');
    }
  }, []);
  useEffect(() => {
    void carregar();
  }, [carregar]);

  async function mudarModo(m: ModoAviso) {
    setOcupado('modo');
    try {
      const r = await cerebroApi.definirModo(m);
      setModo(r.config.atualizar_cliente.modo);
    } catch (e) {
      setErro(e instanceof ErroApi ? e.message : 'Erro ao mudar o modo.');
    } finally {
      setOcupado(null);
    }
  }

  async function decidir(a: AvisoCliente, acao: 'aprovar' | 'descartar') {
    setOcupado(a.id);
    setErro(null);
    try {
      if (acao === 'aprovar') await cerebroApi.aprovar(a.id, editando[a.id] !== undefined && editando[a.id] !== a.texto ? editando[a.id] : undefined);
      else await cerebroApi.descartar(a.id);
      await carregar();
    } catch (e) {
      setErro(e instanceof ErroApi ? e.message : 'Não foi possível concluir.');
    } finally {
      setOcupado(null);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4" role="dialog" aria-modal="true" aria-label="Avisos aos clientes">
      <div className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-black/[0.06] px-6 py-4">
          <div>
            <h2 className="flex items-center gap-2 text-base font-semibold text-[#1c2026]">
              <BellRing className="h-4 w-4 text-[#e07a5f]" /> Avisos aos clientes
            </h2>
            <p className="text-[11px] text-neutral-500">
              Quando chega citação, audiência, decisão, sentença, acórdão, trânsito ou baixa, o cliente vinculado recebe o que aconteceu em
              palavras simples (sem prazo, valor nem opinião). Só para quem autorizou mensagens e tem a consulta do processo liberada.
            </p>
          </div>
          <button type="button" onClick={onFechar} aria-label="Fechar" className="rounded-full p-1.5 hover:bg-neutral-100 cursor-pointer">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex-1 space-y-3 overflow-y-auto p-6">
          {erro && <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{erro}</div>}
          <div className="flex flex-wrap gap-2">
            {MODOS.map((m) => (
              <button
                key={m.id}
                type="button"
                disabled={!podeMudarModo || ocupado === 'modo'}
                title={m.ajuda}
                onClick={() => void mudarModo(m.id)}
                className={`rounded-full px-3 py-1.5 text-xs font-medium transition cursor-pointer disabled:cursor-default ${
                  modo === m.id ? 'bg-[#1c2026] text-white' : 'border border-black/10 bg-white text-neutral-700 hover:bg-neutral-50'
                }`}
              >
                {m.rotulo}
              </button>
            ))}
          </div>
          <p className="text-[11px] text-neutral-500">{MODOS.find((m) => m.id === modo)?.ajuda}{!podeMudarModo && ' Só o responsável pelo escritório muda o modo.'}</p>

          {avisos.length === 0 && <p className="text-xs text-neutral-500">Nenhum aviso ainda.</p>}
          {avisos.map((a) => (
            <div key={a.id} className="space-y-2 rounded-2xl border border-black/[0.06] p-3.5">
              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <span className={`rounded-full px-2 py-0.5 font-semibold ${SITUACAO[a.situacao].tom}`}>{SITUACAO[a.situacao].rotulo}</span>
                <b className="text-[#1c2026]">{a.cliente_nome || 'Cliente'}</b>
                <span className="text-neutral-500">processo {a.numero_cnj}</span>
              </div>
              {a.situacao === 'revisao' ? (
                <textarea
                  rows={6}
                  value={editando[a.id] ?? a.texto}
                  onChange={(e) => setEditando((x) => ({ ...x, [a.id]: e.target.value }))}
                  className="w-full resize-y rounded-xl border border-black/10 bg-[#faf9f6] px-3 py-2 text-xs text-[#1c2026] focus:border-[#e07a5f] focus:outline-none"
                />
              ) : (
                <p className="whitespace-pre-line text-xs text-neutral-700">{a.texto}</p>
              )}
              {a.erro && <p className="text-[11px] text-neutral-500">{a.erro}</p>}
              {a.situacao === 'revisao' && (
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    disabled={ocupado === a.id}
                    onClick={() => void decidir(a, 'descartar')}
                    className="inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-50 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Descartar
                  </button>
                  <button
                    type="button"
                    disabled={ocupado === a.id}
                    onClick={() => void decidir(a, 'aprovar')}
                    className="inline-flex items-center gap-1 rounded-full bg-[#1c2026] px-3 py-1.5 text-xs font-medium text-white hover:bg-neutral-800 cursor-pointer disabled:opacity-50"
                  >
                    {ocupado === a.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />} Aprovar e enviar
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, RefreshCw } from 'lucide-react';
import { ErroApi, radarApi, type ItemRadar } from '../lib/api';

const COR_URGENCIA: Record<ItemRadar['urgencia'], string> = {
  critica: 'bg-red-100 text-red-800 border-red-200',
  alta: 'bg-amber-100 text-amber-900 border-amber-200',
  media: 'bg-blue-100 text-blue-800 border-blue-200',
  baixa: 'bg-neutral-100 text-neutral-700 border-neutral-200',
};

const ROTULO_URGENCIA: Record<ItemRadar['urgencia'], string> = {
  critica: 'Crítica',
  alta: 'Alta',
  media: 'Média',
  baixa: 'Baixa',
};

function textoDe(valor: ItemRadar['cliente']): string | null {
  if (!valor) return null;
  if (typeof valor === 'string') return valor;
  if ('nome' in valor) return valor.nome;
  return null;
}

function numeroDe(valor: ItemRadar['processo']): string | null {
  if (!valor) return null;
  if (typeof valor === 'string') return valor;
  if ('numero_cnj' in valor) return valor.numero_cnj;
  return null;
}

export function RadarInicio() {
  const [itens, setItens] = useState<ItemRadar[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);

  async function carregar() {
    setCarregando(true);
    setErro(null);
    try {
      const res = await radarApi.listar();
      setItens(Array.isArray(res?.itens) ? res.itens : []);
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao carregar o Radar.');
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => {
    void carregar();
  }, []);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-semibold text-[#1c2026]">Radar</h2>
          <p className="text-sm text-neutral-600">
            Itens ordenados por urgência direto de <code className="text-xs bg-neutral-200/70 px-1.5 py-0.5 rounded">GET /api/radar</code>.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void carregar()}
          disabled={carregando}
          className="inline-flex items-center gap-2 rounded-xl border border-neutral-300 bg-white px-3.5 py-2 text-sm font-medium text-neutral-700 hover:border-[#e07a5f] transition cursor-pointer disabled:opacity-60"
        >
          <RefreshCw className={`w-4 h-4 ${carregando ? 'animate-spin' : ''}`} />
          Atualizar
        </button>
      </div>

      {erro && (
        <div className="flex items-start gap-2.5 rounded-xl bg-red-50 border border-red-200 p-4 text-sm text-red-800">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{erro}</span>
        </div>
      )}

      {!carregando && !erro && itens.length === 0 && (
        <div className="rounded-2xl border border-dashed border-neutral-300 bg-white p-10 text-center">
          <CheckCircle2 className="w-8 h-8 mx-auto text-[#e07a5f] mb-3" />
          <h3 className="text-base font-medium text-[#1c2026]">Nada pendente no Radar</h3>
          <p className="mt-1 text-sm text-neutral-600 max-w-md mx-auto">
            Quando chegarem contatos pela landing, prazos próximos, movimentações do DataJud ou intimações do DJEN,
            eles aparecem aqui por ordem de urgência.
          </p>
        </div>
      )}

      {itens.length > 0 && (
        <ul className="space-y-3">
          {itens.map((item) => {
            const cliente = textoDe(item.cliente);
            const processo = numeroDe(item.processo);
            return (
              <li
                key={item.id}
                className="rounded-2xl bg-white border border-black/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${
                        COR_URGENCIA[item.urgencia] ?? COR_URGENCIA.baixa
                      }`}
                    >
                      {ROTULO_URGENCIA[item.urgencia] ?? item.urgencia}
                    </span>
                    <span className="text-xs uppercase tracking-wide text-neutral-500">{item.tipo}</span>
                    {item.motivo && <span className="text-xs text-neutral-500">· {item.motivo}</span>}
                  </div>
                  <p className="font-medium text-[#1c2026]">{item.titulo}</p>
                  {(cliente || processo) && (
                    <p className="text-xs text-neutral-500">
                      {[cliente, processo].filter(Boolean).join(' · ')}
                    </p>
                  )}
                </div>
                {item.quando && (
                  <span className="text-xs font-medium text-neutral-600 shrink-0">{item.quando}</span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

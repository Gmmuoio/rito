// Em que equipe o processo está (aba Equipe do processo). Advogado troca; os outros só veem.
import { useEffect, useState } from 'react';
import { equipesApi, type Equipe } from '../lib/api-equipes';

export function EquipeDoProcesso({ processoId, equipeId, podeAlterar, onAlterado }: {
  processoId: number;
  equipeId: number | null | undefined;
  podeAlterar: boolean;
  onAlterado: () => void;
}) {
  const [equipes, setEquipes] = useState<Equipe[]>([]);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    equipesApi.listar().then((r) => setEquipes(r.equipes.filter((e) => e.ativo || e.id === equipeId))).catch(() => setEquipes([]));
  }, [equipeId]);

  async function trocar(valor: string) {
    setSalvando(true);
    setErro(null);
    try {
      await equipesApi.definirDoProcesso(processoId, valor ? Number(valor) : null);
      onAlterado();
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível trocar a equipe.');
    } finally {
      setSalvando(false);
    }
  }

  const atual = equipes.find((e) => e.id === equipeId);
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-3">
        <span className="text-[13px] font-medium">Equipe do escritório</span>
        {podeAlterar ? (
          <select
            value={equipeId ?? ''}
            disabled={salvando || equipes.length === 0}
            onChange={(e) => void trocar(e.target.value)}
            className="rito-input rounded-full border border-black/10 bg-white px-3 py-1.5 text-[12px] cursor-pointer disabled:opacity-50"
          >
            <option value="">Sem equipe</option>
            {equipes.map((e) => (
              <option key={e.id} value={e.id}>{e.nome}</option>
            ))}
          </select>
        ) : (
          <span className="text-[12px] text-neutral-500">{atual ? atual.nome : 'Sem equipe'}</span>
        )}
      </div>
      {erro && <p className="text-[12px] text-red-700">{erro}</p>}
    </div>
  );
}

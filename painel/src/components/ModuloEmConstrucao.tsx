interface Props {
  titulo: string;
  issue: string;
  descricao: string;
  rotasApi: string[];
  arquivoSugerido: string;
}

export function ModuloEmConstrucao({ titulo, issue, descricao, rotasApi, arquivoSugerido }: Props) {
  return (
    <div className="space-y-4">
      <div>
        <span className="inline-block rounded-full bg-[#e07a5f]/15 text-[#c46247] px-3 py-0.5 text-xs font-semibold">
          Issue {issue}
        </span>
        <h2 className="mt-2 text-2xl font-semibold text-[#1c2026]">{titulo}</h2>
        <p className="mt-1 text-sm text-neutral-600 max-w-2xl">{descricao}</p>
      </div>

      <div className="rounded-2xl bg-white border border-black/10 p-6 space-y-4 max-w-2xl">
        <div>
          <h3 className="text-sm font-semibold text-[#1c2026]">Rotas na API para usar</h3>
          <ul className="mt-2 space-y-1.5">
            {rotasApi.map((rota) => (
              <li key={rota} className="text-xs font-mono text-neutral-700 bg-neutral-100 px-2.5 py-1.5 rounded-lg">
                {rota}
              </li>
            ))}
          </ul>
        </div>

        <div className="pt-2 border-t border-neutral-100 text-xs text-neutral-600">
          Para pegar este módulo: comente <code className="bg-neutral-100 px-1.5 py-0.5 rounded">"peguei"</code> na
          issue <strong>{issue}</strong> e substitua este espaço pelo componente em{' '}
          <code className="bg-neutral-100 px-1.5 py-0.5 rounded">{arquivoSugerido}</code>.
        </div>
      </div>
    </div>
  );
}

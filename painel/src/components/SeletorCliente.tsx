import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Search, Users } from 'lucide-react';
import { Avatar } from '../ui/kit';

// Escolher cliente numa lista com busca (no lugar do <select> nativo, que vira uma lista
// cinza gigante quando o escritório tem muita gente).
export function SeletorCliente({ clientes, valor, onChange, vazio = 'Todos os clientes', obrigatorio, largo }: {
  clientes: Array<{ id: number; nome: string; documento?: string | null }>;
  valor: string;
  onChange: (id: string) => void;
  /** rótulo da opção "nenhum" (filtro) — omitido quando obrigatorio */
  vazio?: string;
  obrigatorio?: boolean;
  largo?: boolean;
}) {
  const [aberto, setAberto] = useState(false);
  const [q, setQ] = useState('');
  const caixa = useRef<HTMLDivElement>(null);
  const atual = clientes.find((c) => String(c.id) === valor);

  useEffect(() => {
    if (!aberto) return;
    const fora = (e: MouseEvent) => { if (!caixa.current?.contains(e.target as Node)) setAberto(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setAberto(false); } };
    document.addEventListener('mousedown', fora);
    document.addEventListener('keydown', esc, true);
    return () => { document.removeEventListener('mousedown', fora); document.removeEventListener('keydown', esc, true); };
  }, [aberto]);

  const termo = q.trim().toLowerCase();
  const lista = clientes.filter((c) => !termo || `${c.nome} ${c.documento ?? ''}`.toLowerCase().includes(termo));
  const escolher = (id: string) => { onChange(id); setAberto(false); setQ(''); };

  return (
    <div className={`k-seletor ${largo ? 'k-seletor-largo' : ''}`} ref={caixa}>
      <button type="button" className="k-seletor-botao" aria-haspopup="listbox" aria-expanded={aberto} onClick={() => setAberto((v) => !v)}>
        {atual ? <Avatar nome={atual.nome} tamanho={22} /> : <Users className="w-4 h-4 k-suave" strokeWidth={1.7} />}
        <span className={`truncate ${atual ? '' : 'k-suave'}`}>{atual ? atual.nome : obrigatorio ? 'Escolha o cliente' : vazio}</span>
        <ChevronDown className="w-3.5 h-3.5 k-suave shrink-0" />
      </button>
      {aberto && (
        <div className="k-seletor-painel" role="listbox">
          <label className="k-seletor-busca">
            <Search className="w-4 h-4 k-suave" strokeWidth={1.8} />
            <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar cliente"
              onKeyDown={(e) => { if (e.key === 'Enter' && lista[0]) { e.preventDefault(); escolher(String(lista[0].id)); } }} />
          </label>
          <div className="k-seletor-lista">
            {!obrigatorio && !termo && (
              <button type="button" role="option" aria-selected={!valor} className="k-seletor-item" onClick={() => escolher('')}>
                <span className="k-seletor-todos"><Users className="w-3.5 h-3.5" strokeWidth={1.8} /></span>
                <span className="flex-1 truncate">{vazio}</span>
                {!valor && <Check className="w-4 h-4" />}
              </button>
            )}
            {lista.map((c) => (
              <button key={c.id} type="button" role="option" aria-selected={String(c.id) === valor} className="k-seletor-item" onClick={() => escolher(String(c.id))}>
                <Avatar nome={c.nome} tamanho={26} />
                <span className="flex-1 min-w-0"><span className="block truncate">{c.nome}</span>{c.documento && <small className="block k-suave truncate">{c.documento}</small>}</span>
                {String(c.id) === valor && <Check className="w-4 h-4" />}
              </button>
            ))}
            {!lista.length && <div className="k-seletor-nada">Nenhum cliente com “{q}”.</div>}
          </div>
        </div>
      )}
    </div>
  );
}

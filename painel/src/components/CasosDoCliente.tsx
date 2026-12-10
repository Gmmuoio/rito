// Casos (pastas) do cliente na ficha de Clientes (#58): lista, novo caso e atalho para a página do caso.
import { useEffect, useState, type FormEvent } from 'react';
import { ChevronRight, FolderOpen, Plus, X } from 'lucide-react';
import { ErroApi, equipeApi, type MembroEquipe, type SessaoRito } from '../lib/api';
import { casosApi, type Caso } from '../lib/api-faturamento';

interface Props {
  sessao: SessaoRito;
  clienteId: number;
  onAbrirCaso?: (id: number) => void;
}

export function CasosDoCliente({ sessao, clienteId, onAbrirCaso }: Props) {
  const [casos, setCasos] = useState<Caso[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [novo, setNovo] = useState(false);

  async function carregar() {
    try {
      const r = await casosApi.listar({ cliente: clienteId, situacao: 'todos' });
      setCasos(r.casos);
      setErro(null);
    } catch (e) {
      setCasos([]);
      setErro(e instanceof ErroApi ? e.message : 'Não foi possível carregar os casos.');
    }
  }
  useEffect(() => {
    setCasos(null);
    void carregar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clienteId]);

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-[#1c2026]">
          <FolderOpen className="w-3.5 h-3.5 text-[#e07a5f]" />
          Casos {casos ? `(${casos.length})` : ''}
        </div>
        {sessao.permissoes.advogado && (
          <button type="button" onClick={() => setNovo(true)} className="inline-flex items-center gap-1 text-[11px] font-medium text-[#c46247] hover:underline cursor-pointer">
            <Plus className="w-3 h-3" /> Novo caso
          </button>
        )}
      </div>
      {erro && <p className="text-xs text-red-700">{erro}</p>}
      {casos === null ? (
        <p className="text-xs text-neutral-400">Carregando…</p>
      ) : casos.length === 0 ? (
        <p className="text-xs text-neutral-400">Nenhum caso. O caso agrupa processos e consultoria para lançar horas e faturar.</p>
      ) : (
        <ul className="space-y-1.5">
          {casos.map((k) => (
            <li key={k.id}>
              <button
                type="button"
                onClick={() => onAbrirCaso?.(k.id)}
                className="w-full rounded-xl bg-[#faf9f7] hover:bg-[#f3f1ec] px-3 py-2 flex items-center justify-between gap-2 text-xs text-left cursor-pointer"
              >
                <span className="min-w-0">
                  <span className="font-medium text-[#1c2026]">{k.codigo ? `${k.codigo} · ` : ''}{k.titulo}</span>
                  <span className="block text-[10px] text-neutral-500">
                    {k.processos_qtd} processo{k.processos_qtd === 1 ? '' : 's'}
                    {k.responsavel_nome ? ` · ${k.responsavel_nome}` : ''}
                    {k.situacao === 'encerrado' ? ' · encerrado' : ''}
                  </span>
                </span>
                <ChevronRight className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {novo && (
        <ModalNovoCaso
          sessao={sessao}
          clienteId={clienteId}
          onFechar={() => setNovo(false)}
          onCriado={(k) => {
            setNovo(false);
            void carregar();
            onAbrirCaso?.(k.id);
          }}
        />
      )}
    </div>
  );
}

const INPUT = 'w-full rounded-xl border border-black/[0.08] bg-white px-3 py-2 text-sm focus:outline-none focus:border-[#e07a5f]';

export function ModalNovoCaso({
  sessao,
  clienteId,
  onFechar,
  onCriado,
}: {
  sessao: SessaoRito;
  clienteId: number;
  onFechar: () => void;
  onCriado: (k: Caso) => void;
}) {
  const [titulo, setTitulo] = useState('');
  const [codigo, setCodigo] = useState('');
  const [area, setArea] = useState('');
  const [responsavel, setResponsavel] = useState(String(sessao.usuario.id));
  const [equipe, setEquipe] = useState<MembroEquipe[]>([]);
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  useEffect(() => {
    equipeApi.listar().then((r) => setEquipe(r.equipe.filter((m) => m.ativo && m.papel !== 'secretaria'))).catch(() => {});
  }, []);

  async function salvar(e: FormEvent) {
    e.preventDefault();
    if (!titulo.trim()) return;
    setSalvando(true);
    try {
      const r = await casosApi.criar({
        cliente_id: clienteId,
        titulo: titulo.trim(),
        codigo: codigo.trim() || null,
        area: area.trim() || null,
        responsavel_id: Number(responsavel),
      });
      onCriado(r.caso);
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao criar o caso.');
    } finally {
      setSalvando(false);
    }
  }

  return (
    <div className="fixed inset-0 z-40 bg-black/30 flex items-center justify-center p-4" onClick={onFechar}>
      <form onSubmit={salvar} onClick={(e) => e.stopPropagation()} className="w-full max-w-md rounded-[26px] bg-white p-6 space-y-3 shadow-xl">
        <div className="flex items-center justify-between">
          <div className="text-sm font-semibold">Novo caso</div>
          <button type="button" onClick={onFechar} className="cursor-pointer" aria-label="Fechar"><X className="w-4 h-4" /></button>
        </div>
        {erro && <div className="rounded-xl bg-red-50 border border-red-200 p-2.5 text-xs text-red-800">{erro}</div>}
        <label className="block text-xs text-neutral-600 space-y-1">
          <span>Título</span>
          <input value={titulo} onChange={(e) => setTitulo(e.target.value)} maxLength={200} placeholder="Ex.: Ação de cobrança contra fornecedor" className={INPUT} autoFocus />
        </label>
        <div className="grid grid-cols-2 gap-2.5">
          <label className="block text-xs text-neutral-600 space-y-1">
            <span>Código da pasta (opcional)</span>
            <input value={codigo} onChange={(e) => setCodigo(e.target.value)} maxLength={50} className={INPUT} />
          </label>
          <label className="block text-xs text-neutral-600 space-y-1">
            <span>Área (opcional)</span>
            <input value={area} onChange={(e) => setArea(e.target.value)} maxLength={80} placeholder="Cível, Trabalhista…" className={INPUT} />
          </label>
        </div>
        <label className="block text-xs text-neutral-600 space-y-1">
          <span>Responsável</span>
          <select value={responsavel} onChange={(e) => setResponsavel(e.target.value)} className={INPUT}>
            {(equipe.length ? equipe : [{ id: sessao.usuario.id, nome: sessao.usuario.nome }]).map((m) => (
              <option key={m.id} value={m.id}>{m.nome}</option>
            ))}
          </select>
        </label>
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onFechar} className="rounded-full px-4 py-2 text-xs text-neutral-600 hover:bg-[#f6f5f2] cursor-pointer">Cancelar</button>
          <button type="submit" disabled={salvando || !titulo.trim()} className="rounded-full bg-[#1c2026] text-white px-4 py-2 text-xs font-medium disabled:opacity-40 cursor-pointer">
            {salvando ? 'Criando…' : 'Criar caso'}
          </button>
        </div>
      </form>
    </div>
  );
}

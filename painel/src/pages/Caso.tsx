// Página do caso (Cliente › Caso), #58: resumo, processos ligados, horas e cobrança.
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { CobrancaDoCaso } from '../components/CobrancaDoCaso';
import { AlertTriangle, ArrowLeft, Clock, FolderOpen, Link2, Unlink, X } from 'lucide-react';
import { ErroApi, equipeApi, processosApi, type MembroEquipe, type ProcessoResumo, type SessaoRito } from '../lib/api';
import {
  casosApi,
  formatarDuracao,
  formatarReais,
  horasApi,
  podeFaturar,
  podeGerirCobranca,
  type Apontamento,
  type Caso,
  type ProcessoDoCaso,
} from '../lib/api-faturamento';
import { formatarDataCurta } from '../lib/format';

type Aba = 'resumo' | 'processos' | 'horas' | 'cobranca';

interface Props {
  sessao: SessaoRito;
  casoId: number;
  onVoltar: () => void;
  onLancarHoras: (casoId: number) => void;
}

export function PaginaCaso({ sessao, casoId, onVoltar, onLancarHoras }: Props) {
  const [caso, setCaso] = useState<Caso | null>(null);
  const [processos, setProcessos] = useState<ProcessoDoCaso[]>([]);
  const [aba, setAba] = useState<Aba>('resumo');
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);

  async function carregar() {
    try {
      const r = await casosApi.ver(casoId);
      setCaso(r.caso);
      setProcessos(r.processos);
      setErro(null);
    } catch (e) {
      setErro(e instanceof ErroApi ? e.message : 'Erro ao carregar o caso.');
    }
  }
  useEffect(() => {
    setCaso(null);
    setAba('resumo');
    void carregar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [casoId]);

  const verCobranca = podeGerirCobranca(sessao) || podeFaturar(sessao);
  const abas: Array<[Aba, string]> = [
    ['resumo', 'Resumo'],
    ['processos', `Processos (${processos.length})`],
    ['horas', 'Horas'],
    ...(verCobranca ? ([['cobranca', 'Cobrança']] as Array<[Aba, string]>) : []),
  ];

  return (
    <div className="space-y-5">
      <button type="button" onClick={onVoltar} className="inline-flex items-center gap-1.5 text-xs text-neutral-500 hover:text-[#1c2026] cursor-pointer">
        <ArrowLeft className="w-3.5 h-3.5" /> {caso?.cliente_nome || 'Voltar'}
      </button>

      {erro && (
        <div className="flex items-start gap-2.5 rounded-2xl bg-red-50 border border-red-200 p-3.5 text-sm text-red-800">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
          <span className="flex-1">{erro}</span>
          <button type="button" onClick={() => setErro(null)} className="cursor-pointer" aria-label="Fechar erro"><X className="w-3.5 h-3.5" /></button>
        </div>
      )}
      {aviso && (
        <div className="flex items-center justify-between rounded-2xl bg-[#dff2ea] border border-[#bde3d3] px-4 py-3 text-xs font-medium text-[#174f3d]">
          <span>{aviso}</span>
          <button type="button" onClick={() => setAviso(null)} className="cursor-pointer" aria-label="Fechar aviso"><X className="w-3.5 h-3.5" /></button>
        </div>
      )}

      {caso && (
        <>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 text-[11px] text-neutral-500">
                <FolderOpen className="w-3.5 h-3.5 text-[#e07a5f]" />
                {caso.cliente_nome} › Caso{caso.codigo ? ` ${caso.codigo}` : ''}
                {caso.situacao === 'encerrado' && <span className="rounded-full bg-[#f3f1ec] px-2 py-0.5 text-[10px]">encerrado em {formatarDataCurta(caso.encerrado_em)}</span>}
              </div>
              <h1 className="text-2xl font-semibold tracking-tight text-[#1c2026] mt-1">{caso.titulo}</h1>
              <p className="text-xs text-neutral-500 mt-0.5">
                {caso.area ? `${caso.area} · ` : ''}Responsável: {caso.responsavel_nome || '—'} · aberto em {formatarDataCurta(caso.aberto_em)}
              </p>
            </div>
            {caso.situacao === 'ativo' && (
              <button type="button" onClick={() => onLancarHoras(caso.id)} className="inline-flex items-center gap-1.5 rounded-full bg-[#e07a5f] hover:bg-[#c46247] text-white px-4 py-2 text-xs font-medium cursor-pointer shadow-xs">
                <Clock className="w-3.5 h-3.5" /> Lançar horas neste caso
              </button>
            )}
          </div>

          <div className="flex gap-1.5 border-b border-black/[0.06]">
            {abas.map(([id, rotulo]) => (
              <button
                key={id}
                type="button"
                onClick={() => setAba(id)}
                className={`px-3.5 py-2 text-xs font-medium -mb-px border-b-2 cursor-pointer ${aba === id ? 'border-[#e07a5f] text-[#1c2026]' : 'border-transparent text-neutral-500 hover:text-[#1c2026]'}`}
              >
                {rotulo}
              </button>
            ))}
          </div>

          {aba === 'resumo' && (
            <AbaResumo sessao={sessao} caso={caso} onSalvo={(k, msg) => { setCaso(k); setAviso(msg); }} onErro={setErro} />
          )}
          {aba === 'processos' && (
            <AbaProcessos sessao={sessao} caso={caso} processos={processos} onMudou={(msg) => { setAviso(msg); void carregar(); }} onErro={setErro} />
          )}
          {aba === 'horas' && <AbaHoras caso={caso} />}
          {aba === 'cobranca' && verCobranca && <CobrancaDoCaso sessao={sessao} caso={caso} onAviso={setAviso} onErro={setErro} />}
        </>
      )}
    </div>
  );
}

const INPUT = 'w-full rounded-xl border border-black/[0.08] bg-white px-3 py-2 text-sm focus:outline-none focus:border-[#e07a5f] disabled:bg-[#faf9f7]';
const CARTAO = 'rounded-[26px] border border-black/[0.06] bg-white p-5';

function AbaResumo({ sessao, caso, onSalvo, onErro }: { sessao: SessaoRito; caso: Caso; onSalvo: (k: Caso, msg: string) => void; onErro: (m: string) => void }) {
  const pode = sessao.permissoes.advogado;
  const [titulo, setTitulo] = useState(caso.titulo);
  const [codigo, setCodigo] = useState(caso.codigo || '');
  const [area, setArea] = useState(caso.area || '');
  const [responsavel, setResponsavel] = useState(String(caso.responsavel_id ?? ''));
  const [obs, setObs] = useState(caso.observacoes || '');
  const [equipe, setEquipe] = useState<MembroEquipe[]>([]);
  const [salvando, setSalvando] = useState(false);

  useEffect(() => {
    equipeApi.listar().then((r) => setEquipe(r.equipe.filter((m) => m.ativo && m.papel !== 'secretaria'))).catch(() => {});
  }, []);

  async function salvar(e: FormEvent) {
    e.preventDefault();
    setSalvando(true);
    try {
      const r = await casosApi.editar(caso.id, {
        titulo: titulo.trim(),
        codigo: codigo.trim() || null,
        area: area.trim() || null,
        responsavel_id: responsavel ? Number(responsavel) : null,
        observacoes: obs.trim() || null,
      });
      onSalvo(r.caso, 'Caso atualizado.');
    } catch (err) {
      onErro(err instanceof ErroApi ? err.message : 'Erro ao salvar o caso.');
    } finally {
      setSalvando(false);
    }
  }

  async function alternarSituacao() {
    const encerrar = caso.situacao === 'ativo';
    if (encerrar && !window.confirm('Encerrar o caso? Ele deixa de receber lançamento de horas. Dá para reabrir depois.')) return;
    try {
      const r = await casosApi.editar(caso.id, { situacao: encerrar ? 'encerrado' : 'ativo' });
      onSalvo(r.caso, encerrar ? 'Caso encerrado.' : 'Caso reaberto.');
    } catch (err) {
      onErro(err instanceof ErroApi ? err.message : 'Erro ao alterar a situação.');
    }
  }

  const responsaveis = equipe.length ? equipe : caso.responsavel_id ? [{ id: caso.responsavel_id, nome: caso.responsavel_nome || '—' }] : [];

  return (
    <form onSubmit={salvar} className={`${CARTAO} space-y-3 max-w-2xl`}>
      <label className="block text-xs text-neutral-600 space-y-1">
        <span>Título</span>
        <input value={titulo} onChange={(e) => setTitulo(e.target.value)} maxLength={200} disabled={!pode} className={INPUT} />
      </label>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        <label className="block text-xs text-neutral-600 space-y-1">
          <span>Código da pasta</span>
          <input value={codigo} onChange={(e) => setCodigo(e.target.value)} maxLength={50} disabled={!pode} className={INPUT} />
        </label>
        <label className="block text-xs text-neutral-600 space-y-1">
          <span>Área</span>
          <input value={area} onChange={(e) => setArea(e.target.value)} maxLength={80} disabled={!pode} className={INPUT} />
        </label>
        <label className="block text-xs text-neutral-600 space-y-1">
          <span>Responsável</span>
          <select value={responsavel} onChange={(e) => setResponsavel(e.target.value)} disabled={!pode} className={INPUT}>
            {responsaveis.map((m) => <option key={m.id} value={m.id}>{m.nome}</option>)}
          </select>
        </label>
      </div>
      <label className="block text-xs text-neutral-600 space-y-1">
        <span>Observações internas</span>
        <textarea value={obs} onChange={(e) => setObs(e.target.value)} rows={3} maxLength={2000} disabled={!pode} className={INPUT} />
      </label>
      {pode && (
        <div className="flex flex-wrap justify-between gap-2 pt-1">
          <button type="button" onClick={() => void alternarSituacao()} className="rounded-full px-4 py-2 text-xs text-neutral-600 border border-black/[0.08] hover:bg-[#f6f5f2] cursor-pointer">
            {caso.situacao === 'ativo' ? 'Encerrar caso' : 'Reabrir caso'}
          </button>
          <button type="submit" disabled={salvando || !titulo.trim()} className="rounded-full bg-[#1c2026] text-white px-4 py-2 text-xs font-medium disabled:opacity-40 cursor-pointer">
            {salvando ? 'Salvando…' : 'Salvar'}
          </button>
        </div>
      )}
    </form>
  );
}

function AbaProcessos({
  sessao,
  caso,
  processos,
  onMudou,
  onErro,
}: {
  sessao: SessaoRito;
  caso: Caso;
  processos: ProcessoDoCaso[];
  onMudou: (msg: string) => void;
  onErro: (m: string) => void;
}) {
  const pode = sessao.permissoes.advogado && caso.situacao === 'ativo';
  const [doCliente, setDoCliente] = useState<ProcessoResumo[]>([]);
  const [escolhido, setEscolhido] = useState('');

  useEffect(() => {
    if (!pode) return;
    processosApi
      .listar()
      .then((r) => setDoCliente(r.processos.filter((p) => !p.arquivado && p.clientes.some((c) => c.id === caso.cliente_id))))
      .catch(() => {});
  }, [pode, caso.cliente_id]);

  const candidatos = useMemo(() => doCliente.filter((p) => !processos.some((x) => x.id === p.id)), [doCliente, processos]);

  async function ligar() {
    const p = candidatos.find((x) => String(x.id) === escolhido);
    if (!p) return;
    const mover = !!p.caso_id;
    if (mover && !window.confirm(`O processo ${p.numero_cnj} já está em outro caso. Mover para este?`)) return;
    try {
      await casosApi.ligarProcesso(caso.id, p.id, mover);
      setEscolhido('');
      onMudou(`Processo ${p.numero_cnj} ligado ao caso.`);
    } catch (err) {
      onErro(err instanceof ErroApi ? err.message : 'Erro ao ligar o processo.');
    }
  }

  async function soltar(p: ProcessoDoCaso) {
    if (!window.confirm(`Tirar o processo ${p.numero_cnj} deste caso? As horas já lançadas continuam no caso.`)) return;
    try {
      await casosApi.soltarProcesso(caso.id, p.id);
      onMudou(`Processo ${p.numero_cnj} solto do caso.`);
    } catch (err) {
      onErro(err instanceof ErroApi ? err.message : 'Erro ao soltar o processo.');
    }
  }

  return (
    <div className={`${CARTAO} space-y-3`}>
      {pode && (
        <div className="flex flex-col sm:flex-row gap-2">
          <select value={escolhido} onChange={(e) => setEscolhido(e.target.value)} className={`${INPUT} sm:flex-1`} aria-label="Processo do cliente">
            <option value="">{candidatos.length ? 'Ligar um processo do cliente…' : 'Nenhum outro processo deste cliente'}</option>
            {candidatos.map((p) => (
              <option key={p.id} value={p.id}>{p.numero_cnj}{p.classe ? ` · ${p.classe}` : ''}{p.caso_id ? ' (em outro caso)' : ''}</option>
            ))}
          </select>
          <button type="button" onClick={() => void ligar()} disabled={!escolhido} className="inline-flex items-center justify-center gap-1.5 rounded-full bg-[#1c2026] text-white px-4 py-2 text-xs font-medium disabled:opacity-40 cursor-pointer">
            <Link2 className="w-3.5 h-3.5" /> Ligar
          </button>
        </div>
      )}
      {processos.length === 0 ? (
        <p className="text-xs text-neutral-400 py-4 text-center">Nenhum processo neste caso (consultoria também pode ter horas lançadas).</p>
      ) : (
        <ul className="divide-y divide-black/[0.05] rounded-2xl border border-black/[0.06]">
          {processos.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs">
              <span className="min-w-0">
                <span className="font-mono font-medium text-[#1c2026]">{p.numero_cnj}</span>
                <span className="text-neutral-500">{p.classe ? ` · ${p.classe}` : ''}{p.tribunal ? ` · ${p.tribunal.toUpperCase()}` : ''}{p.arquivado_em ? ' · arquivado' : ''}</span>
              </span>
              {pode && (
                <button type="button" onClick={() => void soltar(p)} className="p-1.5 rounded-full hover:bg-[#f6f5f2] text-neutral-500 cursor-pointer" aria-label="Tirar do caso" title="Tirar do caso">
                  <Unlink className="w-3.5 h-3.5" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function AbaHoras({ caso }: { caso: Caso }) {
  const [lista, setLista] = useState<Apontamento[] | null>(null);
  const [totais, setTotais] = useState<{ minutos: number; minutos_faturaveis: number; valor_centavos?: number } | null>(null);

  useEffect(() => {
    horasApi
      .listar({ caso: caso.id })
      .then((r) => { setLista(r.apontamentos); setTotais(r.totais); })
      .catch(() => setLista([]));
  }, [caso.id]);

  const porSituacao = useMemo(() => {
    const m: Record<string, number> = {};
    for (const a of lista || []) m[a.situacao] = (m[a.situacao] || 0) + a.minutos;
    return m;
  }, [lista]);

  if (lista === null) return <div className="text-xs text-neutral-400">Carregando…</div>;
  return (
    <div className={`${CARTAO} space-y-4`}>
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3 text-xs">
        <Numero rotulo="Total lançado" valor={formatarDuracao(totais?.minutos || 0)} />
        <Numero rotulo="Faturável" valor={formatarDuracao(totais?.minutos_faturaveis || 0)} />
        <Numero rotulo="Em aberto" valor={formatarDuracao(porSituacao.aberto || 0)} />
        <Numero rotulo="Aprovado" valor={formatarDuracao(porSituacao.aprovado || 0)} />
        <Numero rotulo="Faturado" valor={formatarDuracao(porSituacao.faturado || 0)} />
      </div>
      {totais?.valor_centavos !== undefined && <div className="text-xs text-neutral-500">Valor das horas faturáveis: <strong className="text-[#1c2026]">{formatarReais(totais.valor_centavos)}</strong></div>}
      <p className="text-[11px] text-neutral-400">Mostra as horas que você pode ver neste caso (as suas e, com permissão de revisão, as da equipe). Últimos 500 lançamentos.</p>
      {lista.length > 0 && (
        <ul className="divide-y divide-black/[0.05] rounded-2xl border border-black/[0.06]">
          {lista.slice(0, 20).map((a) => (
            <li key={a.id} className="flex items-start gap-3 px-4 py-2.5 text-xs">
              <span className="w-14 shrink-0 font-semibold tabular-nums">{formatarDuracao(a.minutos)}</span>
              <span className="w-20 shrink-0 text-neutral-500">{formatarDataCurta(a.data)}</span>
              <span className="flex-1 min-w-0 break-words">{a.descricao}<span className="text-neutral-400"> · {a.usuario_nome}</span></span>
              <span className="shrink-0 text-[10px] text-neutral-500">{a.situacao}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Numero({ rotulo, valor }: { rotulo: string; valor: string }) {
  return (
    <div className="rounded-2xl bg-[#f6f5f2] px-3 py-2.5">
      <div className="text-[10px] text-neutral-500">{rotulo}</div>
      <div className="text-base font-semibold tabular-nums text-[#1c2026]">{valor}</div>
    </div>
  );
}

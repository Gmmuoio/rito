// Aba Cobrança do caso (#58): regime, tabela, teto/fixo/franquia/por processo, êxito e valor próprio por profissional.
// Ver: gerir_cobranca ou faturar. Alterar: gerir_cobranca.
import { useEffect, useState, type FormEvent } from 'react';
import { Check, Plus, Trash2 } from 'lucide-react';
import { ErroApi, equipeApi, type MembroEquipe, type SessaoRito } from '../lib/api';
import {
  cobrancaApi,
  formatarReais,
  lerReais,
  podeGerirCobranca,
  reaisParaCampo,
  type Caso,
  type Regime,
  type TabelaHonorarios,
} from '../lib/api-faturamento';

const CARTAO = 'rounded-[26px] border border-black/[0.06] bg-white p-5 space-y-3';
const INPUT = 'w-full rounded-xl border border-black/[0.08] bg-white px-3 py-2 text-sm focus:outline-none focus:border-[#e07a5f] disabled:bg-[#faf9f7]';
const ROTULO = 'block text-xs text-neutral-600 space-y-1';

const REGIMES: Array<{ id: Regime; rotulo: string; ajuda: string }> = [
  { id: 'por_hora', rotulo: 'Por hora', ajuda: 'cobra as horas faturáveis aprovadas pelo valor da hora; pode ter teto' },
  { id: 'fixo', rotulo: 'Fixo', ajuda: 'valor mensal ou único; com franquia, o que passar dela é cobrado por hora' },
  { id: 'por_processo', rotulo: 'Por processo', ajuda: 'valor por processo do caso, mensal ou uma vez; horas faturáveis à parte' },
];

export function CobrancaDoCaso({ sessao, caso, onAviso, onErro }: { sessao: SessaoRito; caso: Caso; onAviso: (m: string) => void; onErro: (m: string) => void }) {
  const pode = podeGerirCobranca(sessao);
  const [carregado, setCarregado] = useState(false);
  const [tabelas, setTabelas] = useState<TabelaHonorarios[]>([]);
  const [regime, setRegime] = useState<Regime>('por_hora');
  const [tabelaId, setTabelaId] = useState('');
  const [teto, setTeto] = useState('');
  const [tetoPeriodo, setTetoPeriodo] = useState<'mensal' | 'total'>('mensal');
  const [fixo, setFixo] = useState('');
  const [periodicidade, setPeriodicidade] = useState<'mensal' | 'unico'>('mensal');
  const [franquiaHoras, setFranquiaHoras] = useState('');
  const [porProcesso, setPorProcesso] = useState('');
  const [periodicidadeProc, setPeriodicidadeProc] = useState<'mensal' | 'unico'>('mensal');
  const [exito, setExito] = useState('');
  const [obs, setObs] = useState('');
  const [definido, setDefinido] = useState(false);
  const [valores, setValores] = useState<Array<{ usuario_id: number; usuario_nome: string; valor: string }>>([]);
  const [equipe, setEquipe] = useState<MembroEquipe[]>([]);
  const [novoProf, setNovoProf] = useState('');
  const erro = (e: unknown, padrao: string) => onErro(e instanceof ErroApi ? e.message : padrao);

  useEffect(() => {
    Promise.all([cobrancaApi.doCaso(caso.id), cobrancaApi.tabelas().catch(() => ({ tabelas: [] as TabelaHonorarios[] }))])
      .then(([r, t]) => {
        setTabelas(t.tabelas);
        const c = r.cobranca;
        setDefinido(!!c);
        if (c) {
          setRegime(c.regime);
          setTabelaId(c.tabela_id ? String(c.tabela_id) : '');
          setTeto(reaisParaCampo(c.teto_centavos));
          setTetoPeriodo(c.teto_periodo || 'mensal');
          setFixo(reaisParaCampo(c.valor_fixo_centavos));
          setPeriodicidade(c.periodicidade || 'mensal');
          setFranquiaHoras(c.franquia_minutos ? String(c.franquia_minutos / 60).replace('.', ',') : '');
          setPorProcesso(reaisParaCampo(c.valor_por_processo_centavos));
          setPeriodicidadeProc(c.periodicidade_processo || 'mensal');
          setExito(c.percentual_exito != null ? String(c.percentual_exito).replace('.', ',') : '');
          setObs(c.observacoes || '');
        }
        setValores(r.valores_profissional.map((v) => ({ usuario_id: v.usuario_id, usuario_nome: v.usuario_nome, valor: reaisParaCampo(v.valor_hora_centavos) })));
        setCarregado(true);
      })
      .catch((e) => erro(e, 'Erro ao carregar a cobrança.'));
    if (pode) equipeApi.listar().then((r) => setEquipe(r.equipe.filter((m) => m.ativo))).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [caso.id]);

  async function salvar(e: FormEvent) {
    e.preventDefault();
    const franquia = franquiaHoras.trim() ? Math.round(Number(franquiaHoras.replace(',', '.')) * 60) : null;
    if (franquia !== null && (!Number.isFinite(franquia) || franquia <= 0)) return onErro('Franquia inválida: informe em horas (ex.: 10 ou 7,5).');
    try {
      await cobrancaApi.salvarDoCaso(caso.id, {
        regime,
        tabela_id: tabelaId ? Number(tabelaId) : null,
        teto_centavos: regime === 'por_hora' ? lerReais(teto) : null,
        teto_periodo: tetoPeriodo,
        valor_fixo_centavos: regime === 'fixo' ? lerReais(fixo) : null,
        periodicidade,
        franquia_minutos: regime === 'fixo' ? franquia : null,
        valor_por_processo_centavos: regime === 'por_processo' ? lerReais(porProcesso) : null,
        periodicidade_processo: periodicidadeProc,
        percentual_exito: exito.trim() ? Number(exito.replace(',', '.')) : null,
        observacoes: obs.trim() || null,
      });
      setDefinido(true);
      onAviso('Cobrança do caso salva.');
    } catch (err) {
      erro(err, 'Erro ao salvar a cobrança.');
    }
  }

  async function salvarValores() {
    const lista: Array<{ usuario_id: number; valor_hora_centavos: number }> = [];
    for (const v of valores) {
      const c = lerReais(v.valor);
      if (c === null) return onErro(`Valor inválido para ${v.usuario_nome}.`);
      lista.push({ usuario_id: v.usuario_id, valor_hora_centavos: c });
    }
    try {
      await cobrancaApi.salvarValoresProfissional(caso.id, lista);
      onAviso('Valores por profissional salvos. Valem para os próximos lançamentos.');
    } catch (e) {
      erro(e, 'Erro ao salvar os valores.');
    }
  }

  if (!carregado) return <div className="text-xs text-neutral-400">Carregando…</div>;

  return (
    <div className="space-y-5 max-w-3xl">
      <form onSubmit={salvar} className={CARTAO}>
        <div className="text-sm font-semibold text-[#1c2026]">Regime de cobrança</div>
        {!definido && <p className="text-xs text-[#8a5a00] bg-[#fef3d6] rounded-xl px-3 py-2">Sem regime definido: as horas são tratadas como “por hora” pela tabela padrão.</p>}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          {REGIMES.map((r) => (
            <button key={r.id} type="button" disabled={!pode} onClick={() => setRegime(r.id)} className={`text-left rounded-2xl border px-3 py-2.5 cursor-pointer disabled:cursor-default ${regime === r.id ? 'border-[#e07a5f] bg-[#fff6f2]' : 'border-black/[0.08]'}`}>
              <div className="text-xs font-semibold text-[#1c2026]">{r.rotulo}</div>
              <div className="text-[10px] text-neutral-500">{r.ajuda}</div>
            </button>
          ))}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className={ROTULO}>
            <span>Tabela de honorários</span>
            <select value={tabelaId} onChange={(e) => setTabelaId(e.target.value)} disabled={!pode} className={INPUT}>
              <option value="">Padrão do escritório</option>
              {tabelas.filter((t) => t.ativa || String(t.id) === tabelaId).map((t) => <option key={t.id} value={t.id}>{t.nome}{t.padrao ? ' (padrão)' : ''}</option>)}
            </select>
          </label>
          {regime === 'por_hora' && (
            <label className={ROTULO}>
              <span>Teto (opcional)</span>
              <div className="flex gap-2">
                <input value={teto} onChange={(e) => setTeto(e.target.value)} disabled={!pode} inputMode="decimal" placeholder="R$" className={INPUT} />
                <select value={tetoPeriodo} onChange={(e) => setTetoPeriodo(e.target.value as 'mensal' | 'total')} disabled={!pode} className={`${INPUT} w-32`}>
                  <option value="mensal">por mês</option>
                  <option value="total">no total</option>
                </select>
              </div>
            </label>
          )}
          {regime === 'fixo' && (
            <>
              <label className={ROTULO}>
                <span>Valor fixo</span>
                <div className="flex gap-2">
                  <input value={fixo} onChange={(e) => setFixo(e.target.value)} disabled={!pode} inputMode="decimal" placeholder="R$" className={INPUT} />
                  <select value={periodicidade} onChange={(e) => setPeriodicidade(e.target.value as 'mensal' | 'unico')} disabled={!pode} className={`${INPUT} w-32`}>
                    <option value="mensal">por mês</option>
                    <option value="unico">uma vez</option>
                  </select>
                </div>
              </label>
              <label className={ROTULO}>
                <span>Franquia de horas (opcional)</span>
                <input value={franquiaHoras} onChange={(e) => setFranquiaHoras(e.target.value)} disabled={!pode} inputMode="decimal" placeholder="ex.: 10 (horas)" className={INPUT} />
              </label>
            </>
          )}
          {regime === 'por_processo' && (
            <label className={ROTULO}>
              <span>Valor por processo</span>
              <div className="flex gap-2">
                <input value={porProcesso} onChange={(e) => setPorProcesso(e.target.value)} disabled={!pode} inputMode="decimal" placeholder="R$" className={INPUT} />
                <select value={periodicidadeProc} onChange={(e) => setPeriodicidadeProc(e.target.value as 'mensal' | 'unico')} disabled={!pode} className={`${INPUT} w-32`}>
                  <option value="mensal">por mês</option>
                  <option value="unico">uma vez</option>
                </select>
              </div>
            </label>
          )}
          <label className={ROTULO}>
            <span>Êxito (%, opcional, registro)</span>
            <input value={exito} onChange={(e) => setExito(e.target.value)} disabled={!pode} inputMode="decimal" placeholder="ex.: 20" className={INPUT} />
          </label>
        </div>
        <label className={ROTULO}>
          <span>Observações da cobrança</span>
          <textarea value={obs} onChange={(e) => setObs(e.target.value)} disabled={!pode} rows={2} maxLength={2000} className={INPUT} />
        </label>
        {pode && (
          <div className="flex justify-end">
            <button type="submit" className="inline-flex items-center gap-1.5 rounded-full bg-[#1c2026] text-white px-4 py-2 text-xs font-medium cursor-pointer"><Check className="w-3.5 h-3.5" /> Salvar cobrança</button>
          </div>
        )}
      </form>

      <div className={CARTAO}>
        <div>
          <div className="text-sm font-semibold text-[#1c2026]">Valor da hora por profissional neste caso</div>
          <p className="text-xs text-neutral-500">Passa na frente da tabela. Vale para os lançamentos novos (o valor fica congelado no lançamento).</p>
        </div>
        {valores.length === 0 && <p className="text-xs text-neutral-400">Nenhum valor próprio: vale a tabela.</p>}
        {valores.map((v, i) => (
          <div key={v.usuario_id} className="flex items-center gap-2 text-xs">
            <span className="flex-1 text-[#1c2026]">{v.usuario_nome}</span>
            {pode ? (
              <>
                <input value={v.valor} onChange={(e) => setValores(valores.map((x, j) => (j === i ? { ...x, valor: e.target.value } : x)))} inputMode="decimal" className={`${INPUT} w-32 text-right tabular-nums`} aria-label={`Valor da hora de ${v.usuario_nome}`} />
                <span className="text-neutral-500">/h</span>
                <button type="button" onClick={() => setValores(valores.filter((_, j) => j !== i))} className="p-1.5 rounded-full hover:bg-red-50 text-neutral-500 cursor-pointer" aria-label={`Remover ${v.usuario_nome}`}><Trash2 className="w-3.5 h-3.5" /></button>
              </>
            ) : (
              <span className="tabular-nums">{formatarReais(lerReais(v.valor))}/h</span>
            )}
          </div>
        ))}
        {pode && (
          <div className="flex flex-col sm:flex-row gap-2 pt-1">
            <select value={novoProf} onChange={(e) => setNovoProf(e.target.value)} className={`${INPUT} sm:flex-1`} aria-label="Profissional">
              <option value="">Adicionar profissional…</option>
              {equipe.filter((m) => !valores.some((v) => v.usuario_id === m.id)).map((m) => <option key={m.id} value={m.id}>{m.nome}</option>)}
            </select>
            <button
              type="button"
              disabled={!novoProf}
              onClick={() => {
                const m = equipe.find((x) => String(x.id) === novoProf);
                if (m) setValores([...valores, { usuario_id: m.id, usuario_nome: m.nome, valor: '' }]);
                setNovoProf('');
              }}
              className="inline-flex items-center justify-center gap-1.5 rounded-full border border-black/[0.08] px-4 py-2 text-xs disabled:opacity-40 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> Incluir
            </button>
            <button type="button" onClick={() => void salvarValores()} className="inline-flex items-center justify-center gap-1.5 rounded-full bg-[#1c2026] text-white px-4 py-2 text-xs font-medium cursor-pointer"><Check className="w-3.5 h-3.5" /> Salvar valores</button>
          </div>
        )}
      </div>
    </div>
  );
}

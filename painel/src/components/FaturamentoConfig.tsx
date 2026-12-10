// Faturamento → Configuração (gerir_cobranca), #58: unidade mínima, categorias, tabelas de honorários e equipe.
import { useEffect, useState, type FormEvent } from 'react';
import { Check, Plus, Star } from 'lucide-react';
import { ErroApi, type SessaoRito } from '../lib/api';
import {
  cobrancaApi,
  horasApi,
  lerReais,
  reaisParaCampo,
  type Categoria,
  type PermissaoFaturamento,
  type PessoaFaturamento,
  type TabelaHonorarios,
} from '../lib/api-faturamento';
import { formatarDataCurta } from '../lib/format';
import { TiposAtividade, TiposDespesa } from './ConfigTipos';

const CARTAO = 'rounded-[26px] border border-black/[0.06] bg-white p-5 space-y-3';
const INPUT = 'rounded-xl border border-black/[0.08] bg-white px-3 py-2 text-sm focus:outline-none focus:border-[#e07a5f]';
const BOTAO = 'inline-flex items-center gap-1.5 rounded-full bg-[#1c2026] text-white px-4 py-2 text-xs font-medium disabled:opacity-40 cursor-pointer';

export const ROTULO_PERMISSAO: Record<PermissaoFaturamento, { rotulo: string; ajuda: string }> = {
  aprovar_horas: { rotulo: 'Revisa horas dos seus casos', ajuda: 'aprova, ajusta e glosa horas dos casos em que é responsável' },
  aprovar_horas_todos: { rotulo: 'Revisa horas de todos', ajuda: 'revisa e lança horas em qualquer caso' },
  faturar: { rotulo: 'Fatura', ajuda: 'vê valores, emite e cancela faturas e acessa Honorários (precisa ver todos os processos)' },
  gerir_cobranca: { rotulo: 'Configura cobrança', ajuda: 'categorias, tabelas de honorários e regime de cobrança dos casos' },
};

interface Props {
  sessao: SessaoRito;
  onAviso: (m: string) => void;
  onErro: (m: string) => void;
}

export function FaturamentoConfig({ sessao, onAviso, onErro }: Props) {
  const [categorias, setCategorias] = useState<Categoria[]>([]);
  const recarregarCategorias = () => cobrancaApi.categorias(true).then((r) => setCategorias(r.categorias)).catch(() => {});
  useEffect(() => {
    void recarregarCategorias();
  }, []);
  const erro = (e: unknown, padrao: string) => onErro(e instanceof ErroApi ? e.message : padrao);

  return (
    <div className="space-y-5">
      <UnidadeMinima onAviso={onAviso} onErro={(e) => erro(e, 'Erro ao salvar a unidade.')} />
      <TiposAtividade onAviso={onAviso} onErro={(e) => erro(e, 'Erro no tipo de atividade.')} />
      <TiposDespesa onAviso={onAviso} onErro={(e) => erro(e, 'Erro no tipo de despesa.')} />
      <Categorias categorias={categorias} onMudou={recarregarCategorias} onAviso={onAviso} onErro={(e) => erro(e, 'Erro na categoria.')} />
      <Tabelas categorias={categorias.filter((c) => c.ativa)} onAviso={onAviso} onErro={(e) => erro(e, 'Erro na tabela.')} />
      <Equipe sessao={sessao} categorias={categorias.filter((c) => c.ativa)} onAviso={onAviso} onErro={(e) => erro(e, 'Erro ao salvar.')} />
    </div>
  );
}

function UnidadeMinima({ onAviso, onErro }: { onAviso: (m: string) => void; onErro: (e: unknown) => void }) {
  const [unidade, setUnidade] = useState<number | null>(null);
  useEffect(() => {
    horasApi.config().then((r) => setUnidade(r.config.unidade_minutos)).catch(() => {});
  }, []);
  async function escolher(u: number) {
    try {
      const r = await horasApi.salvarConfig(u);
      setUnidade(r.config.unidade_minutos);
      onAviso(`Unidade mínima: ${u} min. Os próximos lançamentos arredondam para cima.`);
    } catch (e) {
      onErro(e);
    }
  }
  return (
    <div className={CARTAO}>
      <div>
        <div className="text-sm font-semibold text-[#1c2026]">Unidade mínima de lançamento</div>
        <p className="text-xs text-neutral-500">Todo lançamento vira múltiplo dela, arredondando para cima (1:20 com 15 min vira 1:30). Não muda o que já foi lançado.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {[1, 5, 10, 15].map((u) => (
          <button key={u} type="button" onClick={() => void escolher(u)} className={`rounded-full px-4 py-2 text-xs font-medium border cursor-pointer ${unidade === u ? 'bg-[#1c2026] text-white border-[#1c2026]' : 'border-black/[0.08] text-neutral-600 hover:border-[#e07a5f]'}`}>
            {u} min
          </button>
        ))}
      </div>
    </div>
  );
}

function Categorias({ categorias, onMudou, onAviso, onErro }: { categorias: Categoria[]; onMudou: () => void; onAviso: (m: string) => void; onErro: (e: unknown) => void }) {
  const [nome, setNome] = useState('');
  const [cargo, setCargo] = useState('');
  const [nivel, setNivel] = useState('');
  async function criar(e: FormEvent) {
    e.preventDefault();
    if (!nome.trim()) return;
    try {
      await cobrancaApi.criarCategoria({ nome: nome.trim(), cargo: cargo.trim() || null, nivel: nivel ? Number(nivel) : null, ordem: categorias.length });
      setNome(''); setCargo(''); setNivel('');
      onAviso('Categoria criada.');
      onMudou();
    } catch (err) {
      onErro(err);
    }
  }
  async function alternar(c: Categoria) {
    try {
      await cobrancaApi.editarCategoria(c.id, { ativa: !c.ativa });
      onMudou();
    } catch (err) {
      onErro(err);
    }
  }
  return (
    <div className={CARTAO}>
      <div>
        <div className="text-sm font-semibold text-[#1c2026]">Categorias profissionais</div>
        <p className="text-xs text-neutral-500">Cargo e nível de cada pessoa (ex.: Advogado Sênior, Estagiário). O valor da hora vem da categoria na tabela.</p>
      </div>
      {categorias.length > 0 && (
        <ul className="divide-y divide-black/[0.05] rounded-2xl border border-black/[0.06]">
          {categorias.map((c) => (
            <li key={c.id} className={`flex items-center justify-between gap-3 px-4 py-2.5 text-xs ${c.ativa ? '' : 'opacity-50'}`}>
              <span>
                <span className="font-medium text-[#1c2026]">{c.nome}</span>
                <span className="text-neutral-500">{c.cargo ? ` · ${c.cargo}` : ''}{c.nivel != null ? ` · nível ${c.nivel}` : ''} · {c.pessoas ?? 0} pessoa{c.pessoas === 1 ? '' : 's'}</span>
              </span>
              <button type="button" onClick={() => void alternar(c)} className="text-[11px] text-neutral-500 hover:text-[#1c2026] cursor-pointer">{c.ativa ? 'Desativar' : 'Reativar'}</button>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={criar} className="flex flex-col sm:flex-row gap-2">
        <input value={nome} onChange={(e) => setNome(e.target.value)} maxLength={80} placeholder="Nome (ex.: Advogado Pleno)" className={`${INPUT} sm:flex-1`} aria-label="Nome da categoria" />
        <input value={cargo} onChange={(e) => setCargo(e.target.value)} maxLength={60} placeholder="Cargo (opcional)" className={INPUT} aria-label="Cargo" />
        <input value={nivel} onChange={(e) => setNivel(e.target.value.replace(/\D/g, '').slice(0, 2))} placeholder="Nível" className={`${INPUT} sm:w-20`} aria-label="Nível" />
        <button type="submit" disabled={!nome.trim()} className={BOTAO}><Plus className="w-3.5 h-3.5" /> Adicionar</button>
      </form>
    </div>
  );
}

function Tabelas({ categorias, onAviso, onErro }: { categorias: Categoria[]; onAviso: (m: string) => void; onErro: (e: unknown) => void }) {
  const [tabelas, setTabelas] = useState<TabelaHonorarios[]>([]);
  const [aberta, setAberta] = useState<TabelaHonorarios | null>(null);
  const [valores, setValores] = useState<Record<number, string>>({});
  const [novaNome, setNovaNome] = useState('');

  const recarregar = () => cobrancaApi.tabelas().then((r) => setTabelas(r.tabelas)).catch(onErro);
  useEffect(() => {
    void recarregar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function abrir(id: number) {
    try {
      const r = await cobrancaApi.tabela(id);
      setAberta(r.tabela);
      setValores(Object.fromEntries((r.tabela.itens || []).map((i) => [i.categoria_id, reaisParaCampo(i.valor_hora_centavos)])));
    } catch (e) {
      onErro(e);
    }
  }
  async function criar(e: FormEvent) {
    e.preventDefault();
    if (!novaNome.trim()) return;
    try {
      const r = await cobrancaApi.criarTabela({ nome: novaNome.trim(), padrao: tabelas.length === 0 });
      setNovaNome('');
      await recarregar();
      await abrir(r.tabela.id);
    } catch (err) {
      onErro(err);
    }
  }
  async function salvarItens() {
    if (!aberta) return;
    const itens: Array<{ categoria_id: number; valor_hora_centavos: number }> = [];
    for (const [cat, txt] of Object.entries(valores)) {
      if (!txt.trim()) continue;
      const v = lerReais(txt);
      if (v === null) return onErro(new ErroApi(`Valor inválido: ${txt}`, 400));
      itens.push({ categoria_id: Number(cat), valor_hora_centavos: v });
    }
    try {
      const r = await cobrancaApi.salvarItens(aberta.id, itens);
      setAberta(r.tabela);
      onAviso(`Tabela "${r.tabela.nome}" salva.`);
      await recarregar();
    } catch (e) {
      onErro(e);
    }
  }
  async function editar(t: TabelaHonorarios, dados: Partial<TabelaHonorarios>, msg: string) {
    try {
      const r = await cobrancaApi.editarTabela(t.id, dados);
      if (aberta?.id === t.id) setAberta({ ...aberta, ...r.tabela });
      onAviso(msg);
      await recarregar();
    } catch (e) {
      onErro(e);
    }
  }

  return (
    <div className={CARTAO}>
      <div>
        <div className="text-sm font-semibold text-[#1c2026]">Tabelas de honorários</div>
        <p className="text-xs text-neutral-500">Valor da hora por categoria. A tabela padrão vale para todo caso sem tabela própria; o caso pode usar outra e ter valor próprio por profissional.</p>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="space-y-2">
          <ul className="space-y-1.5">
            {tabelas.map((t) => (
              <li key={t.id}>
                <button type="button" onClick={() => void abrir(t.id)} className={`w-full text-left rounded-xl px-3 py-2 text-xs cursor-pointer ${aberta?.id === t.id ? 'bg-[#1c2026] text-white' : 'bg-[#faf9f7] hover:bg-[#f3f1ec]'} ${t.ativa ? '' : 'opacity-50'}`}>
                  <span className="flex items-center gap-1.5 font-medium">{t.padrao && <Star className="w-3 h-3 fill-current" />}{t.nome}</span>
                  <span className={`block text-[10px] ${aberta?.id === t.id ? 'text-white/70' : 'text-neutral-500'}`}>
                    {t.itens_qtd ?? 0} categorias{t.vigencia_inicio || t.vigencia_fim ? ` · ${formatarDataCurta(t.vigencia_inicio)} a ${formatarDataCurta(t.vigencia_fim)}` : ''}{t.ativa ? '' : ' · inativa'}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <form onSubmit={criar} className="flex gap-2">
            <input value={novaNome} onChange={(e) => setNovaNome(e.target.value)} maxLength={120} placeholder="Nova tabela" className={`${INPUT} flex-1 min-w-0`} aria-label="Nome da nova tabela" />
            <button type="submit" disabled={!novaNome.trim()} className={BOTAO} aria-label="Criar tabela"><Plus className="w-3.5 h-3.5" /></button>
          </form>
        </div>
        <div className="lg:col-span-2">
          {!aberta ? (
            <p className="text-xs text-neutral-400 py-6 text-center">Escolha uma tabela para ver e editar os valores.</p>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-semibold text-[#1c2026]">{aberta.nome}</span>
                {!aberta.padrao && <button type="button" onClick={() => void editar(aberta, { padrao: true }, `"${aberta.nome}" agora é a tabela padrão.`)} className="rounded-full border border-black/[0.08] px-2.5 py-1 hover:border-[#e07a5f] cursor-pointer">Tornar padrão</button>}
                <button type="button" onClick={() => void editar(aberta, { ativa: !aberta.ativa }, aberta.ativa ? 'Tabela desativada.' : 'Tabela reativada.')} className="rounded-full border border-black/[0.08] px-2.5 py-1 hover:border-[#e07a5f] cursor-pointer">{aberta.ativa ? 'Desativar' : 'Reativar'}</button>
                <label className="flex items-center gap-1 text-neutral-500">
                  vigência
                  <input type="date" value={aberta.vigencia_inicio?.slice(0, 10) || ''} onChange={(e) => void editar(aberta, { vigencia_inicio: e.target.value || null }, 'Vigência atualizada.')} className={`${INPUT} py-1 text-xs`} aria-label="Início da vigência" />
                  a
                  <input type="date" value={aberta.vigencia_fim?.slice(0, 10) || ''} onChange={(e) => void editar(aberta, { vigencia_fim: e.target.value || null }, 'Vigência atualizada.')} className={`${INPUT} py-1 text-xs`} aria-label="Fim da vigência" />
                </label>
              </div>
              {categorias.length === 0 ? (
                <p className="text-xs text-neutral-400">Crie as categorias profissionais acima para preencher os valores.</p>
              ) : (
                <div className="rounded-2xl border border-black/[0.06] divide-y divide-black/[0.05]">
                  {categorias.map((c) => (
                    <label key={c.id} className="flex items-center justify-between gap-3 px-4 py-2 text-xs">
                      <span className="text-[#1c2026]">{c.nome}</span>
                      <span className="flex items-center gap-1.5 text-neutral-500">
                        R$
                        <input value={valores[c.id] ?? ''} onChange={(e) => setValores({ ...valores, [c.id]: e.target.value })} inputMode="decimal" placeholder="—" className={`${INPUT} w-28 py-1 text-right tabular-nums`} aria-label={`Valor da hora de ${c.nome}`} />
                        /h
                      </span>
                    </label>
                  ))}
                </div>
              )}
              <div className="flex justify-end">
                <button type="button" onClick={() => void salvarItens()} className={BOTAO}><Check className="w-3.5 h-3.5" /> Salvar valores</button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function Equipe({ sessao, categorias, onAviso, onErro }: { sessao: SessaoRito; categorias: Categoria[]; onAviso: (m: string) => void; onErro: (e: unknown) => void }) {
  const [equipe, setEquipe] = useState<PessoaFaturamento[]>([]);
  const ehDono = sessao.usuario.papel === 'dono';
  const recarregar = () => cobrancaApi.equipe().then((r) => setEquipe(r.equipe.filter((p) => p.ativo))).catch(onErro);
  useEffect(() => {
    void recarregar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function salvar(p: PessoaFaturamento, dados: { categoria_id?: number | null; permissoes_extras?: PermissaoFaturamento[] }, msg: string) {
    try {
      await cobrancaApi.editarPessoa(p.id, dados);
      onAviso(msg);
      await recarregar();
    } catch (e) {
      onErro(e);
    }
  }

  return (
    <div className={CARTAO}>
      <div>
        <div className="text-sm font-semibold text-[#1c2026]">Equipe no faturamento</div>
        <p className="text-xs text-neutral-500">
          Categoria de cada pessoa (define o valor da hora) e o que ela pode fazer no faturamento.
          {!ehDono && ' Só o responsável pelo escritório altera as permissões.'}
        </p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="text-left text-[10px] text-neutral-500">
              <th className="py-2 pr-3 font-medium">Pessoa</th>
              <th className="py-2 pr-3 font-medium">Categoria</th>
              {(Object.keys(ROTULO_PERMISSAO) as PermissaoFaturamento[]).map((k) => (
                <th key={k} className="py-2 pr-3 font-medium text-center" title={ROTULO_PERMISSAO[k].ajuda}>{ROTULO_PERMISSAO[k].rotulo}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-black/[0.05]">
            {equipe.map((p) => (
              <tr key={p.id}>
                <td className="py-2 pr-3 text-[#1c2026]">{p.nome}<span className="text-neutral-400"> · {p.papel}</span></td>
                <td className="py-2 pr-3">
                  <select value={p.categoria_id ?? ''} onChange={(e) => void salvar(p, { categoria_id: e.target.value ? Number(e.target.value) : null }, `Categoria de ${p.nome} atualizada.`)} className={`${INPUT} py-1 text-xs`} aria-label={`Categoria de ${p.nome}`}>
                    <option value="">Sem categoria</option>
                    {categorias.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
                  </select>
                </td>
                {(Object.keys(ROTULO_PERMISSAO) as PermissaoFaturamento[]).map((k) => {
                  const tem = p.permissoes_extras.includes(k);
                  const travado = !ehDono || p.papel === 'dono';
                  return (
                    <td key={k} className="py-2 pr-3 text-center">
                      <input
                        type="checkbox"
                        checked={tem}
                        disabled={travado}
                        onChange={() => void salvar(p, { permissoes_extras: tem ? p.permissoes_extras.filter((x) => x !== k) : [...p.permissoes_extras, k] }, `Permissões de ${p.nome} atualizadas.`)}
                        aria-label={`${ROTULO_PERMISSAO[k].rotulo}: ${p.nome}`}
                      />
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

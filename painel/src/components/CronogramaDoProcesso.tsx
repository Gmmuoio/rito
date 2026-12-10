// Cronograma do processo (modelo do Zapflow, ProcessoPainel): etapas em sequência, cada uma com a data planejada,
// a prevista, a realizada e a prometida ao cliente. Estagiário marca andamento e conclusão; o plano e as datas
// são do advogado (a API confere: api/src/cronograma.js).
import { useEffect, useMemo, useState } from 'react';
import { CalendarRange, Check, CircleDot, Pencil, Plus, Trash2 } from 'lucide-react';
import { cronogramaApi, ErroApi, type Cronograma, type EtapaCronograma } from '../lib/api';
import { Botao, Campo, dataBr, Modal, Pilula } from '../ui/kit';

const hoje = () => new Date().toISOString().slice(0, 10);
const dias = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 864e5);

export function CronogramaDoProcesso({ processoId, advogado }: { processoId: number; advogado: boolean }) {
  const [c, setC] = useState<Cronograma | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [modelo, setModelo] = useState('civel');
  const [inicio, setInicio] = useState(hoje());
  const [datas, setDatas] = useState<EtapaCronograma | null>(null);
  const [nova, setNova] = useState(false);

  useEffect(() => {
    cronogramaApi.ler(processoId).then(setC).catch((e) => setErro(e instanceof ErroApi ? e.message : 'Não foi possível abrir o cronograma.'));
  }, [processoId]);

  async function agir(chave: string, fn: () => Promise<Cronograma>) {
    setOcupado(chave);
    setErro(null);
    try { setC(await fn()); return true; } catch (e) { setErro(e instanceof ErroApi ? e.message : 'Não deu certo.'); return false; } finally { setOcupado(null); }
  }

  // régua do gráfico: do início ao fim mais distante (previsto ou planejado)
  const regua = useMemo(() => {
    if (!c?.inicio || !c.etapas.length) return null;
    const fim = [c.resumo.fim_previsto, c.resumo.fim_planejado].filter(Boolean).sort().at(-1) as string;
    const total = Math.max(1, dias(c.inicio, fim));
    const pos = (d: string) => Math.min(100, Math.max(0, (dias(c.inicio as string, d) / total) * 100));
    return { pos, hoje: pos(hoje()), mostrarHoje: hoje() >= c.inicio && hoje() <= fim };
  }, [c]);

  // início de cada etapa, igual ao servidor: começa quando a anterior termina (ou junto, se paralela)
  const inicios = useMemo(() => {
    const out: string[] = [];
    if (!c?.inicio) return out;
    let fimAnt = c.inicio;
    let iniAnt = c.inicio;
    c.etapas.forEach((e, i) => {
      const comeco = e.paralela && i > 0 ? iniAnt : fimAnt;
      const fim = e.data_prevista || comeco;
      out.push(comeco);
      iniAnt = comeco;
      fimAnt = e.paralela ? (fim > fimAnt ? fim : fimAnt) : fim;
    });
    return out;
  }, [c]);

  if (!c) return erro ? <div className="k-aviso-linha" data-tom="urgente">{erro}</div> : null;
  const r = c.resumo;
  const desvio = r.fim_previsto && r.fim_planejado ? dias(r.fim_planejado, r.fim_previsto) : 0;

  return (
    <section className="k-cartao k-crono">
      <div className="sl-cab k-cab">
        <span className="sl-cab-icone"><CalendarRange className="w-4 h-4" /></span>
        <h2 className="sl-cab-titulo">Cronograma</h2>
        {c.etapas.length > 0 && (
          <div className="k-crono-resumo">
            <span><b>{r.concluidas}</b> de {r.total} etapas</span>
            {r.atual && <span>agora: <b>{r.atual.nome}</b></span>}
            {r.fim_previsto && <span>fim previsto <b>{dataBr(r.fim_previsto)}</b></span>}
            {desvio !== 0 && <Pilula tom={desvio > 0 ? 'urgente' : 'ok'}>{desvio > 0 ? `+${desvio}` : desvio} dias do plano</Pilula>}
            {r.atrasadas > 0 && <Pilula tom="urgente">{r.atrasadas} atrasada{r.atrasadas > 1 ? 's' : ''}</Pilula>}
          </div>
        )}
        {advogado && c.etapas.length > 0 && (
          <div className="k-cab-extra">
            <Botao icone={Plus} onClick={() => setNova(true)}>Etapa</Botao>
          </div>
        )}
      </div>

      {erro && <div className="k-aviso-linha" data-tom="urgente">{erro}</div>}

      {c.etapas.length === 0 ? (
        <div className="k-crono-vazio">
          <p>Monte o plano do processo: cada etapa começa quando a anterior termina, e o cliente sabe o que esperar.</p>
          {advogado ? (
            <div className="k-crono-modelo">
              <div className="k-abas">
                {c.modelos.map((m) => <button key={m.id} type="button" data-ativo={modelo === m.id} onClick={() => setModelo(m.id)}>{m.nome}</button>)}
              </div>
              <label className="k-campo k-crono-data"><span>Começa em</span><input type="date" className="k-input" value={inicio} onChange={(e) => setInicio(e.target.value)} /></label>
              <Botao escuro icone={CalendarRange} disabled={!!ocupado} onClick={() => void agir('modelo', () => cronogramaApi.aplicarModelo(processoId, modelo, inicio))}>Montar cronograma</Botao>
            </div>
          ) : <p className="k-suave">Um advogado da equipe monta o cronograma.</p>}
        </div>
      ) : (
        <ol className="k-crono-lista">
          {c.etapas.map((e, i) => {
            const ini = inicios[i];
            const fim = e.data_prevista || ini;
            const esq = regua ? regua.pos(ini) : 0;
            const larg = regua ? Math.max(1.2, regua.pos(fim) - esq) : 0;
            const plan = e.data_planejada && regua ? regua.pos(e.data_planejada) : null;
            return (
              <li key={e.id} className="k-crono-etapa" data-status={e.status} data-atrasada={e.atrasada}>
                <button
                  type="button"
                  className="k-crono-marca"
                  disabled={!!ocupado}
                  title={e.status === 'concluida' ? 'Reabrir' : e.status === 'andamento' ? 'Concluir' : 'Começar'}
                  aria-label={`${e.status === 'concluida' ? 'Reabrir' : e.status === 'andamento' ? 'Concluir' : 'Começar'} ${e.nome}`}
                  onClick={() => void agir(`st:${e.id}`, () => cronogramaApi.mudarEtapa(processoId, e.id, { status: e.status === 'pendente' ? 'andamento' : e.status === 'andamento' ? 'concluida' : 'pendente' }))}
                >
                  {e.status === 'concluida' ? <Check className="w-3.5 h-3.5" strokeWidth={2.4} /> : e.status === 'andamento' ? <CircleDot className="w-3.5 h-3.5" /> : <span>{i + 1}</span>}
                </button>
                <div className="k-crono-nome">
                  <b>{e.nome}</b>
                  <small>
                    {e.duracao_dias} dias{e.paralela ? ' · junto com a anterior' : ''}
                    {e.motivo ? ` · ${e.motivo}` : ''}
                  </small>
                </div>
                <div className="k-crono-trilho">
                  {plan != null && <span className="k-crono-plan" style={{ left: `${plan}%` }} title={`Planejada ${dataBr(e.data_planejada)}`} />}
                  <span className="k-crono-barra" style={{ left: `${esq}%`, width: `${larg}%` }} />
                  {regua?.mostrarHoje && <span className="k-crono-agora" style={{ left: `${regua.hoje}%` }} aria-hidden>{i === 0 && <em>hoje</em>}</span>}
                </div>
                <div className="k-crono-datas">
                  <span>{e.status === 'concluida' ? 'concluída' : 'prevista'} <b>{dataBr(e.status === 'concluida' ? e.data_realizada : e.data_prevista)}</b></span>
                  {e.data_prometida && <small>prometida {dataBr(e.data_prometida)}</small>}
                  {e.desvio_dias !== 0 && <small data-tom={e.desvio_dias > 0 ? 'urgente' : 'ok'}>{e.desvio_dias > 0 ? '+' : ''}{e.desvio_dias} d do plano</small>}
                </div>
                {advogado && (
                  <div className="k-crono-acoes">
                    <button type="button" className="sl-icone-btn" onClick={() => setDatas(e)} aria-label={`Datas de ${e.nome}`}><Pencil className="w-3.5 h-3.5" /></button>
                    <button type="button" className="sl-icone-btn" disabled={!!ocupado} onClick={() => void agir(`del:${e.id}`, () => cronogramaApi.apagarEtapa(processoId, e.id))} aria-label={`Apagar ${e.nome}`}><Trash2 className="w-3.5 h-3.5" /></button>
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}

      {datas && (
        <ModalDatas
          etapa={datas}
          onFechar={() => setDatas(null)}
          onSalvar={async (dados) => { if (await agir('datas', () => cronogramaApi.mudarEtapa(processoId, datas.id, dados))) setDatas(null); }}
          erro={erro}
        />
      )}
      {nova && (
        <ModalNovaEtapa
          onFechar={() => setNova(false)}
          onSalvar={async (dados) => { if (await agir('nova', () => cronogramaApi.novaEtapa(processoId, dados))) setNova(false); }}
        />
      )}
    </section>
  );
}

function ModalDatas({ etapa, onFechar, onSalvar, erro }: {
  etapa: EtapaCronograma; onFechar: () => void; onSalvar: (d: Record<string, unknown>) => void; erro: string | null;
}) {
  const [prevista, setPrevista] = useState(etapa.data_prevista || '');
  const [prometida, setPrometida] = useState(etapa.data_prometida || '');
  const [duracao, setDuracao] = useState(String(etapa.duracao_dias));
  const [motivo, setMotivo] = useState('');
  const mudouData = prevista !== (etapa.data_prevista || '') || prometida !== (etapa.data_prometida || '');
  function salvar() {
    const d: Record<string, unknown> = {};
    if (Number(duracao) !== etapa.duracao_dias) d.duracao_dias = Number(duracao);
    if (prevista !== (etapa.data_prevista || '')) d.prevista = prevista || null;
    if (prometida !== (etapa.data_prometida || '')) d.data_prometida = prometida || null;
    if (mudouData) d.motivo = motivo;
    if (Object.keys(d).length) onSalvar(d); else onFechar();
  }
  return (
    <Modal titulo={etapa.nome} sub={etapa.data_planejada ? `Planejada para ${dataBr(etapa.data_planejada)}` : undefined} onFechar={onFechar} largura={520}
      rodape={<><Botao onClick={onFechar}>Cancelar</Botao><Botao escuro icone={Check} onClick={salvar} disabled={mudouData && !motivo.trim()}>Salvar</Botao></>}>
      <div className="grid grid-cols-2 gap-3">
        <Campo rotulo="Duração (dias)"><input className="k-input" type="number" min={0} max={3650} value={duracao} onChange={(e) => setDuracao(e.target.value)} /></Campo>
        <Campo rotulo="Prevista agora"><input className="k-input" type="date" value={prevista} onChange={(e) => setPrevista(e.target.value)} /></Campo>
        <Campo rotulo="Prometida ao cliente" className="col-span-2"><input className="k-input" type="date" value={prometida} onChange={(e) => setPrometida(e.target.value)} /></Campo>
        {mudouData && (
          <Campo rotulo="Por que a data mudou" className="col-span-2">
            <input className="k-input" value={motivo} maxLength={300} onChange={(e) => setMotivo(e.target.value)} placeholder="Ex.: perito pediu mais prazo" autoFocus />
          </Campo>
        )}
      </div>
      {erro && <div className="k-aviso-linha mt-3" data-tom="urgente">{erro}</div>}
      <p className="k-suave text-[12.5px] mt-3">Mudar a prevista empurra as etapas seguintes. A planejada não muda: ela mostra quanto o processo andou do plano.</p>
    </Modal>
  );
}

function ModalNovaEtapa({ onFechar, onSalvar }: { onFechar: () => void; onSalvar: (d: { nome: string; duracao_dias: number; paralela: boolean }) => void }) {
  const [nome, setNome] = useState('');
  const [duracao, setDuracao] = useState('30');
  const [paralela, setParalela] = useState(false);
  return (
    <Modal titulo="Nova etapa" onFechar={onFechar} largura={480}
      rodape={<><Botao onClick={onFechar}>Cancelar</Botao><Botao escuro icone={Plus} disabled={!nome.trim()} onClick={() => onSalvar({ nome: nome.trim(), duracao_dias: Number(duracao) || 0, paralela })}>Pôr no cronograma</Botao></>}>
      <div className="grid grid-cols-3 gap-3">
        <Campo rotulo="Etapa" className="col-span-2"><input className="k-input" value={nome} maxLength={120} onChange={(e) => setNome(e.target.value)} placeholder="Ex.: Audiência de conciliação" autoFocus /></Campo>
        <Campo rotulo="Dias"><input className="k-input" type="number" min={0} max={3650} value={duracao} onChange={(e) => setDuracao(e.target.value)} /></Campo>
      </div>
      <label className="flex items-center gap-2 mt-3 text-[13.5px]">
        <input type="checkbox" checked={paralela} onChange={(e) => setParalela(e.target.checked)} />
        Corre junto com a etapa anterior
      </label>
    </Modal>
  );
}

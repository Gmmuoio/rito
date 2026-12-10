/**
 * ASSISTENTE DE ATENDIMENTO — o auto-atendimento de novos contatos no WhatsApp (api/src/triagem.js):
 *   • Funil: quem chegou, em triagem, qualificado, com reunião marcada, com a equipe, virou cliente ou se perdeu;
 *   • Configurar (dono): ligar, nome, jeito de falar, IA, informações básicas, áreas e perguntas, urgência e agenda;
 *   • Testar conversa: o mesmo motor e a mesma IA, com a configuração em edição, sem gravar nem enviar nada — e
 *     mostra ao lado o que ela entendeu de cada mensagem.
 * Regras fixas: não passa preço, não opina sobre o caso, não pergunta o que a pessoa já disse, urgência vai para a
 * equipe (sem orientar a ligar para número nenhum) e para quando a equipe assume.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { AlertTriangle, Bot, Brain, Hand, CalendarCheck, CheckCircle2, FileText, Flame, Image as ImageIcon, Loader2, MessageSquareText, Paperclip, Plus, RefreshCw, RotateCcw, Send, Settings2, ShieldCheck, Snowflake, ThermometerSun, Trash2, UserCheck, Users } from 'lucide-react';
import { Abas, Botao, Campo, Grupo, Kpi, Pilula, Topo, Vazio } from '../ui/kit';
import { ErroApi, leadsApi, type SessaoRito } from '../lib/api';
import { atendimentoWhatsappApi, type WaMensagem } from '../lib/api-atendimento';
import { triagemApi, type AreaTriagem, type ConversaAssistente, type ConfigTriagem, type Entendido, type EstadoTriagem, type EtapaFunil, type LeadFunil, type PainelTriagem, type Temperatura } from '../lib/api-triagem';
import { BotaoAssistente } from '../components/BotaoAssistente';

const mensagem = (e: unknown, padrao: string) => (e instanceof ErroApi || e instanceof Error ? e.message : padrao);
const quando = (iso: string | null) => (iso ? new Date(iso).toLocaleString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '');
const linhasDe = (s: string) => s.split('\n').map((x) => x.trim()).filter(Boolean);
const virgulas = (s: string) => s.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);

const ETAPAS: Array<{ id: EtapaFunil; nome: string; tom?: 'ok' | 'urgente' | 'alerta' | 'suave' }> = [
  { id: 'triagem', nome: 'Em triagem' },
  { id: 'qualificado', nome: 'Qualificados', tom: 'suave' },
  { id: 'reuniao', nome: 'Reunião marcada', tom: 'ok' },
  { id: 'equipe', nome: 'Com a equipe', tom: 'alerta' },
  { id: 'novo', nome: 'Sem triagem', tom: 'suave' },
  { id: 'cliente', nome: 'Viraram cliente', tom: 'ok' },
  { id: 'perdido', nome: 'Perdidos', tom: 'suave' },
];
const DIAS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
// temperatura (só para a equipe): quente tende a fechar logo; frio pede pouca prioridade
const TEMP: Record<Temperatura, { rotulo: string; tom: 'urgente' | 'alerta' | 'suave'; icone: typeof Flame }> = {
  quente: { rotulo: 'Quente', tom: 'urgente', icone: Flame },
  morno: { rotulo: 'Morno', tom: 'alerta', icone: ThermometerSun },
  frio: { rotulo: 'Frio', tom: 'suave', icone: Snowflake },
};
const ROTULO_FATO: Record<string, string> = {
  violencia: 'Agressão ou ameaça', demissao: 'Demissão', gravidez: 'Gravidez', sem_carteira: 'Sem carteira assinada', sem_pagamento: 'Não recebeu o que devia',
  acidente: 'Acidente', assedio: 'Assédio ou humilhação', doenca: 'Doença ou afastamento', negado: 'Pedido negado', negativado: 'Nome negativado',
  golpe: 'Golpe ou fraude', falecimento: 'Falecimento', filhos: 'Filhos envolvidos',
};
const ROTULO_INTENCAO: Record<string, string> = {
  relato: 'contando o caso', resposta: 'respondendo', duvida: 'pergunta sobre o escritório', preco: 'pediu preço', opiniao: 'pediu opinião sobre o caso',
  humano: 'quer falar com alguém', agendar: 'quer marcar', documento: 'mandou documento', parar: 'quer parar', cumprimento: 'cumprimento', abertura: 'abriu a conversa sem contar o caso',
  vazio: 'sem texto', outro: 'outro',
};
const ORIGEM: Record<string, string> = { regra: 'entendido no texto', ia: 'entendido pela IA', resposta: 'resposta direta', relato: 'pelo relato' };

function SeloTemperatura({ t }: { t: Temperatura | null }) {
  if (!t) return null;
  const { rotulo, tom, icone: I } = TEMP[t];
  return <Pilula tom={tom} semPonto><I className="w-3 h-3" /> {rotulo}</Pilula>;
}

type Aba = 'conversas' | 'funil' | 'teste' | 'config';

export function PaginaAssistente({ sessao }: { sessao: SessaoRito }) {
  const [dados, setDados] = useState<PainelTriagem | null>(null);
  const [aba, setAba] = useState<Aba>('conversas');
  const [erro, setErro] = useState<string | null>(null);
  const [rascunho, setRascunho] = useState<ConfigTriagem | null>(null);

  const carregar = useCallback(async () => {
    try { const d = await triagemApi.painel(); setDados(d); setRascunho((r) => r ?? structuredClone(d.config)); setErro(null); }
    catch (e) { setErro(mensagem(e, 'Não foi possível carregar o assistente.')); }
  }, []);
  useEffect(() => { void carregar(); }, [carregar]);

  if (!dados || !rascunho) return <p className="flex items-center gap-2 text-sm opacity-70">{erro ?? <><Loader2 className="w-4 h-4 animate-spin" /> Carregando…</>}</p>;
  const ligado = dados.config.ativo;

  return (
    <div className="space-y-5">
      <Topo
        titulo={<span className="inline-flex items-center gap-2"><Bot className="w-6 h-6" strokeWidth={1.7} /> Assistente de atendimento</span>}
        lado={<Pilula tom={ligado ? 'ok' : 'suave'}>{ligado ? `${dados.config.nome} está atendendo` : 'Desligado'}</Pilula>}
        sub="Atende quem ainda não é cliente no WhatsApp: entende o caso, pede documentos, classifica e marca a reunião. Sem preço e sem opinião sobre o caso."
        acoes={<><BotaoAssistente semSituacao key={String(ligado)} onMudou={(c) => { setDados({ ...dados, config: c }); setRascunho(structuredClone(c)); }} /><Botao icone={RefreshCw} onClick={() => void carregar()}>Atualizar</Botao></>}
      />
      <Abas<Aba> valor={aba} onChange={setAba} opcoes={[
        { id: 'conversas', rotulo: 'Conversas', icone: MessageSquareText },
        { id: 'funil', rotulo: 'Funil', icone: Users, qtd: dados.leads.filter((l) => !['cliente', 'perdido'].includes(l.funil)).length },
        { id: 'teste', rotulo: 'Testar conversa', icone: Brain },
        { id: 'config', rotulo: 'Configurar', icone: Settings2 },
      ]} />
      {erro && <p className="k-aviso" data-tom="urgente">{erro}</p>}
      {aba === 'conversas' && <ConversasAssistente nomeAssistente={dados.config.nome} />}
      {aba === 'funil' && <Funil dados={dados} onMudou={carregar} onErro={setErro} />}
      {aba === 'teste' && <TestarConversa config={rascunho} iaNome={dados.ia.nome} />}
      {aba === 'config' && (
        <Configurar dados={dados} rascunho={rascunho} setRascunho={setRascunho} podeEditar={dados.podeEditar}
          onSalvo={(c) => { setDados({ ...dados, config: c }); setRascunho(structuredClone(c)); }} />
      )}
      <p className="text-[12px] opacity-60">
        Regras fixas: não passa preço nem honorários, não opina sobre o caso nem fala de chances, não pergunta o que a pessoa já contou, passa
        para a equipe quando a pessoa pede ou há urgência (marcada como urgente, sem orientar a ligar para número nenhum) e para assim que a equipe assume.
        {sessao.usuario.papel !== 'dono' && ' Só o responsável pelo escritório altera a configuração.'}
      </p>
    </div>
  );
}

// ---------------------------------------------------------------- conversas do assistente
// As conversas que o assistente conduz ficam aqui (mesmo número de WhatsApp, fora das filas da equipe). A equipe
// acompanha e pode assumir a qualquer momento: a conversa vai para ela no WhatsApp e o assistente para de responder.
const ETAPA_CONVERSA: Record<ConversaAssistente['etapa'], string> = {
  inicio: 'Começando', conversa: 'Entendendo o caso', documentos: 'Pedindo documentos', agendar: 'Oferecendo horários',
  concluida: 'Reunião marcada', equipe: 'Com a equipe',
};
const horaCurta = (iso: string | null) => (iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '');

function ConversasAssistente({ nomeAssistente }: { nomeAssistente: string }) {
  const [lista, setLista] = useState<ConversaAssistente[] | null>(null);
  const [filtro, setFiltro] = useState<'agora' | 'todas'>('agora');
  const [aberta, setAberta] = useState<number | null>(null);
  const [msgs, setMsgs] = useState<WaMensagem[]>([]);
  const [erro, setErro] = useState<string | null>(null);
  const [assumindo, setAssumindo] = useState(false);
  const fim = useRef<HTMLDivElement>(null);

  const carregar = useCallback(async () => {
    try { setLista((await triagemApi.conversas()).conversas); setErro(null); } catch (e) { setErro(mensagem(e, 'Não foi possível carregar as conversas.')); }
  }, []);
  const abrir = useCallback(async (id: number) => {
    try { setMsgs((await atendimentoWhatsappApi.detalhe(id)).mensagens); } catch (e) { setErro(mensagem(e, 'Não foi possível abrir a conversa.')); }
  }, []);
  useEffect(() => { void carregar(); }, [carregar]);
  useEffect(() => { if (aberta) void abrir(aberta); }, [aberta, abrir]);
  // acompanha ao vivo: a lista e a conversa aberta se atualizam sozinhas
  useEffect(() => {
    const t = window.setInterval(() => { void carregar(); if (aberta) void abrir(aberta); }, 8000);
    return () => window.clearInterval(t);
  }, [carregar, abrir, aberta]);
  useEffect(() => { fim.current?.scrollIntoView({ block: 'nearest' }); }, [msgs.length]);

  const visiveis = (lista || []).filter((c) => filtro === 'todas' || c.com_assistente);
  const atual = (lista || []).find((c) => c.id === aberta) || null;
  useEffect(() => { if (!aberta && visiveis.length) setAberta(visiveis[0].id); }, [aberta, visiveis]);

  async function assumir() {
    if (!atual) return;
    setAssumindo(true);
    try {
      await atendimentoWhatsappApi.puxar(atual.id);
      await carregar();
      window.dispatchEvent(new CustomEvent('rito:ir', { detail: 'whatsapp' }));
    } catch (e) { setErro(mensagem(e, 'Não foi possível assumir a conversa.')); }
    finally { setAssumindo(false); }
  }

  if (!lista) return <p className="flex items-center gap-2 text-sm opacity-70">{erro ?? <><Loader2 className="w-4 h-4 animate-spin" /> Carregando…</>}</p>;
  const agora = lista.filter((c) => c.com_assistente).length;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-[12px]">
        <button type="button" className="k-chip" data-ativo={filtro === 'agora'} onClick={() => setFiltro('agora')}>Com {nomeAssistente} agora <span>{agora}</span></button>
        <button type="button" className="k-chip" data-ativo={filtro === 'todas'} onClick={() => setFiltro('todas')}>Últimos 30 dias <span>{lista.length}</span></button>
        <span className="opacity-60">Mesmo número do WhatsApp, fora das filas da equipe. Atualiza sozinho.</span>
      </div>
      {erro && <p className="k-aviso" data-tom="urgente">{erro}</p>}
      {visiveis.length === 0 ? (
        <Vazio icone={MessageSquareText} titulo={filtro === 'agora' ? `${nomeAssistente} não está conversando com ninguém agora` : 'Nenhuma conversa nos últimos 30 dias'}>
          Quando um contato novo escrever no WhatsApp, a conversa com o assistente aparece aqui. No WhatsApp ela fica no filtro “Assistente”.
        </Vazio>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[340px_minmax(0,1fr)]">
          <Grupo icone={Users} titulo="Conversas">
            <ul className="space-y-1.5 max-h-[560px] overflow-y-auto">
              {visiveis.map((c) => (
                <li key={c.id}>
                  <button type="button" onClick={() => setAberta(c.id)} className={`w-full text-left rounded-2xl p-2.5 cursor-pointer transition ${aberta === c.id ? 'bg-white ring-1 ring-black/10' : 'hover:bg-black/[0.03]'}`}>
                    <span className="flex items-center justify-between gap-2 text-[13px] font-medium">
                      <span className="flex items-center gap-1.5 min-w-0 truncate">{c.urgente && <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-red-700" aria-label="Urgente" />}{c.nome_informado || c.nome || c.numero || 'Sem nome'}</span>
                      <span className="text-[11px] font-normal opacity-50 shrink-0">{horaCurta(c.ultima_em)}</span>
                    </span>
                    <span className="mt-0.5 flex flex-wrap items-center gap-1">
                      <Pilula tom={c.com_assistente ? 'ok' : c.etapa === 'equipe' ? 'alerta' : 'suave'} semPonto>{c.com_assistente ? ETAPA_CONVERSA[c.etapa] : c.ia_pausada && c.etapa !== 'equipe' && c.etapa !== 'concluida' ? 'Equipe assumiu' : ETAPA_CONVERSA[c.etapa]}</Pilula>
                      {c.area_nome && <span className="text-[11px] opacity-60">{c.area_nome}</span>}
                      <SeloTemperatura t={c.temperatura} />
                    </span>
                    {c.ultima_mensagem && <span className="mt-1 block truncate text-[12px] opacity-60">{c.ultima_direcao === 'saida' ? `${nomeAssistente}: ` : ''}{c.ultima_mensagem}</span>}
                  </button>
                </li>
              ))}
            </ul>
          </Grupo>
          <Grupo icone={MessageSquareText} titulo={atual ? (atual.nome_informado || atual.nome || atual.numero || 'Conversa') : 'Conversa'}
            extra={atual && (atual.com_assistente
              ? <Botao escuro icone={Hand} disabled={assumindo} onClick={() => void assumir()}>Assumir a conversa</Botao>
              : <Botao icone={MessageSquareText} onClick={() => window.dispatchEvent(new CustomEvent('rito:ir', { detail: 'whatsapp' }))}>Abrir no WhatsApp</Botao>)}>
            {atual && (
              <p className="text-[12px] opacity-60 mb-2">
                {atual.com_assistente
                  ? `${nomeAssistente} está conduzindo. Assumir tira a conversa do assistente e leva para a sua fila no WhatsApp.`
                  : atual.motivo_equipe ? `Passada para a equipe: ${atual.motivo_equipe}.${atual.responsavel_nome ? ` Com ${atual.responsavel_nome}.` : ''}` : `Fora do assistente.${atual.responsavel_nome ? ` Com ${atual.responsavel_nome}.` : ''}`}
                {atual.numero_nome ? ` Número: ${atual.numero_nome}.` : ''}
              </p>
            )}
            <div className="max-h-[520px] min-h-[260px] space-y-2 overflow-y-auto rounded-2xl bg-black/[0.03] p-3">
              {msgs.map((m) => (
                <div key={m.id} className={`flex ${m.direcao === 'entrada' ? 'justify-start' : 'justify-end'}`}>
                  <p className={`max-w-[80%] whitespace-pre-line rounded-2xl px-3 py-2 text-[13px] ${m.direcao === 'entrada' ? 'bg-white text-[#1c2026] ring-1 ring-black/5' : m.autor === 'equipe' ? 'bg-[#e3ecfb] text-[#1c2026]' : 'bg-[#dcf8c6] text-[#1c2026]'}`}>
                    {m.direcao === 'saida' && <b className="mb-0.5 block text-[11px] text-[#c46247]">{m.autor === 'equipe' ? (m.usuario_nome || 'Equipe') : nomeAssistente}</b>}
                    {m.texto}
                    <span className="mt-0.5 block text-right text-[10px] opacity-40">{horaCurta(m.criado_em)}</span>
                  </p>
                </div>
              ))}
              <div ref={fim} />
            </div>
          </Grupo>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- funil
function Funil({ dados, onMudou, onErro }: { dados: PainelTriagem; onMudou: () => void; onErro: (m: string) => void }) {
  const [aberto, setAberto] = useState<number | null>(null);
  const [filtro, setFiltro] = useState<Temperatura | 'todas'>('todas');
  const porEtapa = useMemo(() => Object.fromEntries(ETAPAS.map((e) => [e.id, dados.leads.filter((l) => l.funil === e.id && (filtro === 'todas' || l.temperatura === filtro))])) as Record<EtapaFunil, LeadFunil[]>, [dados.leads, filtro]);
  const mover = async (l: LeadFunil, funil: EtapaFunil) => { try { await triagemApi.moverFunil(l.id, funil); onMudou(); } catch (e) { onErro(mensagem(e, 'Não foi possível mover.')); } };
  const virarCliente = async (l: LeadFunil) => {
    if (!window.confirm(`Cadastrar ${l.nome || 'este contato'} como cliente?`)) return;
    try { await leadsApi.virarCliente(l.id); onMudou(); } catch (e) { onErro(mensagem(e, 'Não foi possível cadastrar o cliente.')); }
  };
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi icone={MessageSquareText} rotulo="Conversas (30 dias)" valor={dados.metricas.conversas_30d} />
        <Kpi icone={CalendarCheck} rotulo="Reuniões marcadas (30 dias)" valor={dados.metricas.reunioes_30d} tom="ok" />
        <Kpi icone={AlertTriangle} rotulo="Urgentes (30 dias)" valor={dados.metricas.urgentes_30d} tom={dados.metricas.urgentes_30d ? 'urgente' : undefined} />
        <Kpi icone={UserCheck} rotulo="Viraram cliente (90 dias)" valor={dados.contagem.cliente} />
      </div>
      <div className="flex flex-wrap items-center gap-2 text-[12px]">
        <span className="opacity-60">Temperatura de quem está no funil:</span>
        <button type="button" className="k-chip" data-ativo={filtro === 'todas'} onClick={() => setFiltro('todas')}>Todas</button>
        {(Object.keys(TEMP) as Temperatura[]).map((t) => {
          const { rotulo, icone: I } = TEMP[t];
          return <button key={t} type="button" className="k-chip" data-ativo={filtro === t} onClick={() => setFiltro(filtro === t ? 'todas' : t)}><I className="w-3 h-3 inline" /> {rotulo} <span>{dados.temperaturas[t]}</span></button>;
        })}
      </div>
      {dados.leads.length === 0 ? (
        <Vazio icone={Users} titulo="Nenhum contato novo ainda">Quem escrever pela primeira vez no WhatsApp aparece aqui, com a área, o resumo do caso e a temperatura.</Vazio>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          {ETAPAS.filter((e) => e.id !== 'novo' || porEtapa.novo.length).map((etapa) => (
            <Grupo key={etapa.id} titulo={etapa.nome} extra={<Pilula tom={etapa.tom} semPonto>{porEtapa[etapa.id].length}</Pilula>}>
              <div className="space-y-2">
                {porEtapa[etapa.id].length === 0 && <p className="text-[12px] opacity-50">Ninguém aqui.</p>}
                {porEtapa[etapa.id].slice(0, 30).map((l) => (
                  <div key={l.id} className="k-cartao !p-3 space-y-1">
                    <button type="button" onClick={() => setAberto(aberto === l.id ? null : l.id)} className="w-full text-left cursor-pointer space-y-1">
                      <span className="flex items-center justify-between gap-2 text-[13px] font-medium">
                        <span className="flex items-center gap-1.5 min-w-0 truncate">{l.urgente && <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-red-700" aria-label="Urgente" />}{l.nome || l.telefone || 'Sem nome'}</span>
                        <SeloTemperatura t={l.temperatura} />
                      </span>
                      <span className="block text-[12px] opacity-60">{[l.area, l.origem === 'instagram' ? 'Instagram' : l.origem === 'whatsapp' ? 'WhatsApp' : l.origem].filter(Boolean).join(' · ')}</span>
                      {l.reuniao_em && <span className="block text-[12px] text-emerald-800">Reunião: {quando(l.reuniao_em)}</span>}
                      {l.documentos_recebidos > 0 && <span className="flex items-center gap-1 text-[12px] opacity-60"><Paperclip className="w-3 h-3" /> {l.documentos_recebidos} {l.documentos_recebidos === 1 ? 'arquivo' : 'arquivos'}</span>}
                    </button>
                    {aberto === l.id && (
                      <div className="space-y-2 border-t border-black/5 pt-2">
                        {!!l.temperatura_motivos?.length && (
                          <ul className="space-y-0.5 text-[12px]">
                            {l.temperatura_motivos.map((m, k) => <li key={k} className={m.pontos < 0 ? 'text-sky-800' : 'text-red-800'}>{m.pontos > 0 ? `+${m.pontos}` : m.pontos} · {m.motivo}</li>)}
                          </ul>
                        )}
                        {l.resumo ? <pre className="max-h-56 overflow-y-auto whitespace-pre-wrap font-sans text-[12px] opacity-80">{l.resumo}</pre> : <p className="text-[12px] opacity-50">Sem triagem ainda.</p>}
                        {l.responsavel_nome && <p className="text-[12px] opacity-60">Responsável: {l.responsavel_nome}</p>}
                        <div className="flex flex-wrap gap-1.5">
                          {l.funil !== 'cliente' && <Botao icone={UserCheck} onClick={() => void virarCliente(l)}>Virar cliente</Botao>}
                          <select aria-label="Mover no funil" className="k-input !w-auto !py-1 text-[12px]" value="" onChange={(e) => e.target.value && void mover(l, e.target.value as EtapaFunil)}>
                            <option value="">Mover para…</option>
                            {ETAPAS.filter((e) => e.id !== l.funil && e.id !== 'cliente').map((e) => <option key={e.id} value={e.id}>{e.nome}</option>)}
                          </select>
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </Grupo>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- testar
interface Bolha { de: 'contato' | 'assistente' | 'sistema'; texto: string; ia?: boolean }

function TestarConversa({ config, iaNome }: { config: ConfigTriagem; iaNome: string }) {
  const [estado, setEstado] = useState<EstadoTriagem>({});
  const [bolhas, setBolhas] = useState<Bolha[]>([]);
  const [texto, setTexto] = useState('');
  const [contato, setContato] = useState('Maria Souza');
  const [indo, setIndo] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [entendeu, setEntendeu] = useState<{ ultima: string; e: Entendido | null; ia: boolean; escrita: 'ia' | 'roteiro' } | null>(null);
  const fim = useRef<HTMLDivElement>(null);
  useEffect(() => { fim.current?.scrollIntoView({ block: 'nearest' }); }, [bolhas]);

  async function enviar(e: FormEvent | null, midia?: 'imagem' | 'documento') {
    e?.preventDefault();
    const t = midia ? (midia === 'imagem' ? '(mensagem sem texto: foto)' : texto.trim() || 'documento.pdf') : texto.trim();
    if (!t) return;
    setTexto(''); setIndo(true); setErro(null);
    setBolhas((b) => [...b, { de: 'contato', texto: midia === 'imagem' ? '[foto]' : midia === 'documento' ? `[PDF] ${t}` : t }]);
    try {
      const r = await triagemApi.simular(t, estado, config, contato, midia);
      setEstado(r.estado);
      setEntendeu({ ultima: t, e: r.entendeu, ia: r.ia_ligada, escrita: r.escrita_por });
      const extras: Bolha[] = [];
      if (r.acoes.equipe) extras.push({ de: 'sistema', texto: `Vai para a equipe: ${r.acoes.equipe.motivo}${r.acoes.equipe.urgente ? ' (URGENTE)' : ''}.` });
      if (r.acoes.reuniao) extras.push({ de: 'sistema', texto: `Reunião entraria na agenda: ${quando(r.acoes.reuniao.inicio)}.` });
      if (r.acoes.resumo && (r.acoes.reuniao || r.estado.etapa === 'agendar')) extras.push({ de: 'sistema', texto: `Resumo para a equipe:\n${r.acoes.resumo}` });
      if (r.acoes.reuniao || r.acoes.equipe) extras.push({ de: 'sistema', texto: `Temperatura (só a equipe vê): ${TEMP[r.temperatura.temperatura].rotulo}, ${r.temperatura.pontos} pontos\n${r.temperatura.motivos.map((m) => `${m.pontos > 0 ? '+' : ''}${m.pontos} ${m.motivo}`).join('\n')}` });
      setBolhas((b) => [...b, ...r.mensagens.map((m) => ({ de: 'assistente' as const, texto: m, ia: r.escrita_por === 'ia' })), ...extras]);
    } catch (e2) { setErro(mensagem(e2, 'O teste falhou.')); }
    finally { setIndo(false); }
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
      <Grupo icone={MessageSquareText} titulo="Testar conversa" extra={<Botao icone={RotateCcw} onClick={() => { setEstado({}); setBolhas([]); setEntendeu(null); }}>Recomeçar</Botao>}>
        <p className="text-[12px] opacity-60 mb-3">Escreva como se fosse um contato novo. Usa a configuração da aba Configurar, mesmo sem salvar. Nada é gravado e nenhuma mensagem sai; os horários oferecidos são os livres de verdade.</p>
        <div className="max-h-[460px] min-h-[240px] space-y-2 overflow-y-auto rounded-2xl bg-black/[0.03] p-3">
          {bolhas.length === 0 && <p className="text-center text-[12px] opacity-50">Ex.: “Bom dia dra”, “Meu patrão me demitiu grávida”, “Nem carteira eu tinha”, “Quanto custa?”</p>}
          {bolhas.map((b, i) => (
            <div key={i} className={`flex ${b.de === 'contato' ? 'justify-end' : 'justify-start'}`}>
              <p className={`max-w-[85%] whitespace-pre-line rounded-2xl px-3 py-2 text-[13px] ${b.de === 'contato' ? 'bg-[#dcf8c6] text-[#1c2026]' : b.de === 'assistente' ? 'bg-white text-[#1c2026] ring-1 ring-black/5' : 'bg-amber-50 text-amber-900 italic text-[12px]'}`}>
                {b.de === 'assistente' && <b className="mb-0.5 flex items-center gap-1 text-[11px] text-[#c46247]">{config.nome}{b.ia && <span className="font-normal opacity-70">· escrito pela IA</span>}</b>}{b.texto}
              </p>
            </div>
          ))}
          {indo && <p className="flex items-center gap-1.5 text-[12px] opacity-50"><Loader2 className="w-3 h-3 animate-spin" /> {config.nome} está lendo e escrevendo…</p>}
          <div ref={fim} />
        </div>
        {erro && <p className="k-aviso mt-2" data-tom="urgente">{erro}</p>}
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <Campo rotulo="Nome no WhatsApp do contato (fictício)" className="max-w-[220px]">
            <input className="k-input" value={contato} onChange={(e) => setContato(e.target.value)} maxLength={60} aria-label="Nome do contato no teste" />
          </Campo>
          <span className="text-[11px] opacity-50 pb-2">Teste também “Fé em cristo”, só emoji ou vazio.</span>
        </div>
        <form onSubmit={enviar} className="mt-2 flex gap-2">
          <input className="k-input flex-1" placeholder="Mensagem do contato…" value={texto} onChange={(e) => setTexto(e.target.value)} maxLength={2000} aria-label="Mensagem do contato" />
          <Botao icone={ImageIcon} aria-label="Simular foto" title="Simular foto enviada" disabled={indo} onClick={() => void enviar(null, 'imagem')} />
          <Botao icone={FileText} aria-label="Simular PDF" title="Simular PDF enviado (o texto vira o nome)" disabled={indo} onClick={() => void enviar(null, 'documento')} />
          <Botao escuro icone={Send} type="submit" disabled={indo || !texto.trim()}>Enviar</Botao>
        </form>
      </Grupo>

      <Grupo icone={Brain} titulo="O que ela entendeu">
        {!entendeu ? (
          <p className="text-[12px] opacity-60">Depois de cada mensagem, aparece aqui o que o assistente tirou dela: fatos, respostas (mesmo as que a pessoa deu sem perceber), a intenção e se é urgente. É isso que decide a próxima pergunta.</p>
        ) : (
          <div className="space-y-3 text-[12px]">
            <p className="opacity-60">Última mensagem: “{entendeu.ultima.slice(0, 120)}”</p>
            {entendeu.e && (
              <>
                <div className="flex flex-wrap gap-1.5">
                  <Pilula tom="suave">{ROTULO_INTENCAO[entendeu.e.intencao] || entendeu.e.intencao}</Pilula>
                  {entendeu.e.urgente && <Pilula tom="urgente">urgente</Pilula>}
                  {entendeu.e.area && <Pilula tom="ok">{entendeu.e.area}</Pilula>}
                </div>
                {(entendeu.e.fatos.length > 0 || entendeu.e.fatos_ia.length > 0) && (
                  <div>
                    <p className="font-medium mb-1">Fatos do caso</p>
                    <ul className="space-y-0.5">
                      {entendeu.e.fatos.map((f) => <li key={f}>• {ROTULO_FATO[f] || f}</li>)}
                      {entendeu.e.fatos_ia.map((f) => <li key={f}>• {f} <span className="opacity-50">(IA)</span></li>)}
                    </ul>
                  </div>
                )}
                {entendeu.e.respostas.length > 0 && (
                  <div>
                    <p className="font-medium mb-1">Já respondido (não pergunta de novo)</p>
                    <ul className="space-y-1">
                      {entendeu.e.respostas.map((r) => (
                        <li key={r.pergunta}><span className="opacity-60">{r.pergunta}</span><br />→ {r.valor.slice(0, 140)} <span className="opacity-50">({ORIGEM[r.origem] || r.origem})</span></li>
                      ))}
                    </ul>
                  </div>
                )}
              </>
            )}
            <p className="opacity-60 border-t border-black/5 pt-2">
              {entendeu.ia ? <>IA: {iaNome}. {entendeu.escrita === 'ia' ? 'A mensagem foi escrita por ela e passou na conferência.' : 'A mensagem saiu do roteiro (a da IA não passou na conferência ou não veio).'}</>
                : 'Sem IA: entendido pelo texto e respondido pelo roteiro.'}
            </p>
          </div>
        )}
      </Grupo>
    </div>
  );
}

// ---------------------------------------------------------------- configurar
function Configurar({ dados, rascunho, setRascunho, podeEditar, onSalvo }: {
  dados: PainelTriagem; rascunho: ConfigTriagem; setRascunho: (c: ConfigTriagem) => void; podeEditar: boolean; onSalvo: (c: ConfigTriagem) => void;
}) {
  const [salvando, setSalvando] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const c = rascunho;
  const mudar = (m: Partial<ConfigTriagem>) => setRascunho({ ...c, ...m });
  const mudarInfo = (m: Partial<ConfigTriagem['info']>) => mudar({ info: { ...c.info, ...m } });
  const mudarAgenda = (m: Partial<ConfigTriagem['agenda']>) => mudar({ agenda: { ...c.agenda, ...m } });
  const mudarArea = (i: number, m: Partial<AreaTriagem>) => mudar({ areas: c.areas.map((a, k) => (k === i ? { ...a, ...m } : a)) });
  // perguntas em texto (uma por linha): mantém o id de quem já existia com o mesmo texto (as padrão entendem a resposta sozinhas)
  const perguntasDoTexto = (a: AreaTriagem, s: string) => linhasDe(s).map((texto) => a.perguntas.find((p) => p.texto === texto) || { id: '', texto });

  async function salvar(e: FormEvent) {
    e.preventDefault();
    setSalvando(true); setErro(null); setAviso(null);
    try { const r = await triagemApi.salvar(c); onSalvo(r.config); setAviso(r.config.ativo ? 'Salvo. O assistente já atende os novos contatos.' : 'Salvo. O assistente está desligado.'); }
    catch (e2) { setErro(mensagem(e2, 'Não foi possível salvar.')); }
    finally { setSalvando(false); }
  }

  return (
    <form onSubmit={salvar} className="space-y-4">
      <fieldset disabled={!podeEditar} className="space-y-4">
        <Grupo icone={Bot} titulo="Assistente">
          <div className="space-y-3">
            <label className="flex items-center gap-2 text-[13px] font-medium cursor-pointer">
              <input type="checkbox" checked={c.ativo} onChange={(e) => mudar({ ativo: e.target.checked })} /> Atender os novos contatos do WhatsApp com o assistente
            </label>
            <p className="text-[12px] opacity-60">Desligado, quem não é cliente recebe só a mensagem fixa de sempre e vira lead no Radar.</p>
            <div className="grid gap-3 md:grid-cols-[220px_1fr]">
              <Campo rotulo="Nome do assistente"><input className="k-input" value={c.nome} maxLength={40} onChange={(e) => mudar({ nome: e.target.value })} /></Campo>
              <Campo rotulo={<>Apresentação (use {'{nome}'} e {'{escritorio}'}; o “Oi” vira o cumprimento da pessoa)</>}>
                <textarea className="k-textarea" rows={2} value={c.apresentacao} maxLength={600} onChange={(e) => mudar({ apresentacao: e.target.value })} />
              </Campo>
            </div>
            <Campo rotulo="Jeito de falar" className="max-w-[260px]">
              <select value={c.tom} onChange={(e) => mudar({ tom: e.target.value as ConfigTriagem['tom'] })}>
                <option value="acolhedor">Acolhedor (próximo, simples)</option>
                <option value="formal">Formal</option>
              </select>
            </Campo>
          </div>
        </Grupo>

        <Grupo icone={Brain} titulo="Inteligência">
          <div className="space-y-3 text-[13px]">
            <p className="text-[12px] opacity-70">
              Em cada mensagem o assistente primeiro <b>lê e entende</b>: os fatos do caso (demissão, gravidez, sem carteira, agressão…), o que já foi respondido
              mesmo sem a pessoa perceber (“me demitiu” já diz que ela saiu), a intenção e a gravidade. Só depois decide e escreve, sem perguntar o que ela já disse.
            </p>
            <label className="flex items-start gap-2 cursor-pointer">
              <input type="checkbox" className="mt-1" checked={c.usar_ia} onChange={(e) => mudar({ usar_ia: e.target.checked })} />
              <span>Usar a IA do escritório (<b>{dados.ia.nome}</b>) para entender pelo sentido, além das regras.
                <span className="block text-[12px] opacity-60">Ela só vale quando cita o trecho exato do que a pessoa escreveu: não inventa resposta nem fato. A IA se escolhe em Configurações › WhatsApp › IA.</span>
                {dados.ia.nuvem && <span className="mt-1 flex gap-1 text-[12px] opacity-70"><ShieldCheck className="w-3.5 h-3.5 shrink-0 mt-0.5" /> IA na nuvem: CPF, telefone, e-mail e o nome do contato vão como marcadores.{!dados.ia.aceite_nuvem && ' Falta autorizar a IA na nuvem em Configurações › WhatsApp › IA.'}</span>}
              </span>
            </label>
            {c.usar_ia && (
              <label className="flex items-start gap-2 cursor-pointer">
                <input type="checkbox" className="mt-1" checked={c.ia_escreve} onChange={(e) => mudar({ ia_escreve: e.target.checked })} />
                <span>Deixar a IA escrever cada mensagem a partir do que entendeu.
                  <span className="block text-[12px] opacity-60">Conferida antes de sair: se falar de preço, opinar, trazer número que não estava, mandar ligar para algum número, repetir pergunta já respondida ou perder a pergunta que precisava fazer, vai a mensagem do roteiro.</span>
                </span>
              </label>
            )}
          </div>
        </Grupo>

        <Grupo icone={FileText} titulo="Informações básicas">
          <div className="space-y-3">
            <p className="text-[12px] opacity-60">Só o que está aqui é respondido. Preço, honorários e valores não entram: o assistente diz que isso é combinado com o advogado na reunião.</p>
            <div className="grid gap-3 md:grid-cols-2">
              <Campo rotulo="Endereço"><input className="k-input" value={c.info.endereco} onChange={(e) => mudarInfo({ endereco: e.target.value })} /></Campo>
              <Campo rotulo="Horário de atendimento"><input className="k-input" value={c.info.horario} onChange={(e) => mudarInfo({ horario: e.target.value })} /></Campo>
              <Campo rotulo="Áreas de atuação"><input className="k-input" value={c.info.areas} onChange={(e) => mudarInfo({ areas: e.target.value })} /></Campo>
              <Campo rotulo="Documentos para a reunião"><input className="k-input" value={c.info.documentos} onChange={(e) => mudarInfo({ documentos: e.target.value })} /></Campo>
              <Campo rotulo="Site ou Instagram"><input className="k-input" value={c.info.site} onChange={(e) => mudarInfo({ site: e.target.value })} /></Campo>
            </div>
            <p className="text-[12px] font-medium opacity-70">Perguntas frequentes</p>
            {c.info.outras.map((o, i) => (
              <div key={i} className="grid gap-2 md:grid-cols-[1fr_1.5fr_auto]">
                <input className="k-input" placeholder="Pergunta" value={o.pergunta} onChange={(e) => mudarInfo({ outras: c.info.outras.map((x, k) => (k === i ? { ...x, pergunta: e.target.value } : x)) })} />
                <input className="k-input" placeholder="Resposta" value={o.resposta} onChange={(e) => mudarInfo({ outras: c.info.outras.map((x, k) => (k === i ? { ...x, resposta: e.target.value } : x)) })} />
                <Botao icone={Trash2} aria-label="Tirar pergunta" onClick={() => mudarInfo({ outras: c.info.outras.filter((_, k) => k !== i) })} />
              </div>
            ))}
            <Botao icone={Plus} onClick={() => mudarInfo({ outras: [...c.info.outras, { pergunta: '', resposta: '' }] })}>Pergunta frequente</Botao>
          </div>
        </Grupo>

        <Grupo icone={Users} titulo="Áreas e perguntas da triagem">
          <div className="space-y-3">
            <p className="text-[12px] opacity-60">O assistente descobre a área pelo que a pessoa conta e faz só as perguntas que faltam, uma de cada vez. As perguntas que já vêm prontas entendem a resposta em qualquer mensagem; as que você criar valem pela resposta direta (ou pelo que a IA entender).</p>
            {c.areas.map((a, i) => (
              <div key={a.id || i} className="k-cartao !p-4 space-y-3">
                <div className="grid gap-2 md:grid-cols-[1fr_1fr_auto] items-end">
                  <Campo rotulo="Área"><input className="k-input" value={a.nome} onChange={(e) => mudarArea(i, { nome: e.target.value })} /></Campo>
                  <Campo rotulo="Advogado responsável (agenda)">
                    <select value={a.responsavel_id ?? ''} onChange={(e) => mudarArea(i, { responsavel_id: e.target.value ? Number(e.target.value) : null })}>
                      <option value="">Qualquer um da equipe</option>
                      {dados.equipe.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
                    </select>
                  </Campo>
                  <Botao icone={Trash2} aria-label="Tirar área" disabled={c.areas.length <= 1} onClick={() => mudar({ areas: c.areas.filter((_, k) => k !== i) })} />
                </div>
                <Campo rotulo="Perguntas (uma por linha)"><textarea className="k-textarea" rows={4} value={a.perguntas.map((p) => p.texto).join('\n')} onChange={(e) => mudarArea(i, { perguntas: perguntasDoTexto(a, e.target.value) })} /></Campo>
                <Campo rotulo="Documentos e provas que o assistente pede (um por linha; ele acrescenta o que o caso pede, como o exame da gravidez)"><textarea className="k-textarea" rows={3} value={(a.documentos || []).join('\n')} onChange={(e) => mudarArea(i, { documentos: linhasDe(e.target.value) })} /></Campo>
                <Campo rotulo="Sinais que esquentam o contato (separados por vírgula; só a equipe vê)"><input className="k-input" value={(a.quentes || []).join(', ')} onChange={(e) => mudarArea(i, { quentes: virgulas(e.target.value) })} /></Campo>
                <Campo rotulo="Palavras que indicam a área (separadas por vírgula)"><input className="k-input" value={a.palavras.join(', ')} onChange={(e) => mudarArea(i, { palavras: virgulas(e.target.value) })} /></Campo>
              </div>
            ))}
            <Botao icone={Plus} onClick={() => mudar({ areas: [...c.areas, { id: '', nome: 'Nova área', palavras: [], perguntas: [{ id: 'relato', texto: 'Me conta um pouco do que aconteceu? Pode ser do seu jeito.' }], documentos: [], quentes: [], responsavel_id: null }] })}>Área</Botao>
            <Campo rotulo="Sinais de urgência (vão direto para a equipe, marcados como urgentes; agressão, ameaça e prisão valem sempre)">
              <input className="k-input" value={c.urgencia.join(', ')} onChange={(e) => mudar({ urgencia: virgulas(e.target.value) })} />
            </Campo>
          </div>
        </Grupo>

        <Grupo icone={CalendarCheck} titulo="Reunião inicial">
          <div className="space-y-3">
            <p className="text-[12px] opacity-60">O assistente oferece horários livres de verdade: dentro destes dias e horários, sem bater com compromissos do responsável pela área. A reunião entra na Agenda com o nome do contato.</p>
            <div className="flex flex-wrap gap-1.5">
              {DIAS.map((d, i) => (
                <label key={d} className="k-chip cursor-pointer" data-ativo={c.agenda.dias.includes(i)}>
                  <input type="checkbox" className="sr-only" checked={c.agenda.dias.includes(i)} onChange={(e) => mudarAgenda({ dias: e.target.checked ? [...c.agenda.dias, i].sort() : c.agenda.dias.filter((x) => x !== i) })} />{d}
                </label>
              ))}
            </div>
            <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
              <Campo rotulo="Das"><input type="time" className="k-input" value={c.agenda.inicio} onChange={(e) => mudarAgenda({ inicio: e.target.value })} /></Campo>
              <Campo rotulo="Até"><input type="time" className="k-input" value={c.agenda.fim} onChange={(e) => mudarAgenda({ fim: e.target.value })} /></Campo>
              <Campo rotulo="Duração"><select value={c.agenda.duracao_min} onChange={(e) => mudarAgenda({ duracao_min: Number(e.target.value) })}>{[15, 20, 30, 45, 60, 90].map((m) => <option key={m} value={m}>{m} min</option>)}</select></Campo>
              <Campo rotulo="Antecedência (h)"><input type="number" min={1} max={168} className="k-input" value={c.agenda.antecedencia_horas} onChange={(e) => mudarAgenda({ antecedencia_horas: Number(e.target.value) })} /></Campo>
              <Campo rotulo="Opções de horário"><input type="number" min={1} max={5} className="k-input" value={c.agenda.opcoes} onChange={(e) => mudarAgenda({ opcoes: Number(e.target.value) })} /></Campo>
              <Campo rotulo="Modalidade">
                <select value={c.agenda.modalidade} onChange={(e) => mudarAgenda({ modalidade: e.target.value as ConfigTriagem['agenda']['modalidade'] })}>
                  <option value="online">Por vídeo</option><option value="presencial">No escritório</option><option value="telefone">Por telefone</option>
                </select>
              </Campo>
            </div>
            {c.agenda.modalidade === 'presencial' && <Campo rotulo="Local (se vazio, usa o endereço)"><input className="k-input" value={c.agenda.local} onChange={(e) => mudarAgenda({ local: e.target.value })} /></Campo>}
          </div>
        </Grupo>
      </fieldset>
      {erro && <p className="k-aviso" data-tom="urgente">{erro}</p>}
      {aviso && <p className="k-aviso flex items-center gap-1.5" data-tom="ok"><CheckCircle2 className="w-4 h-4" /> {aviso}</p>}
      {podeEditar ? (
        <div className="flex flex-wrap gap-2">
          <Botao escuro type="submit" icone={salvando ? Loader2 : CheckCircle2} disabled={salvando}>Salvar</Botao>
          <Botao icone={RotateCcw} onClick={() => setRascunho(structuredClone(dados.config))}>Desfazer alterações</Botao>
        </div>
      ) : <p className="flex items-center gap-1.5 text-[12px] opacity-60"><Users className="w-4 h-4" /> Só o responsável pelo escritório altera a configuração.</p>}
    </form>
  );
}

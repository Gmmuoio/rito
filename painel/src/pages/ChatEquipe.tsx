// Chat da equipe: o escritório conversando sem WhatsApp (modelo do Zapflow, ChatInterno).
// Salas: o escritório todo, cada equipe da pessoa e conversa a dois. O texto fica cifrado no servidor
// (api/src/chat-interno.js); conversa a dois, só os dois leem.
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Building2, Send, Trash2, UsersRound } from 'lucide-react';
import { chatApi, ErroApi, type MensagemChat, type SalaChat, type SessaoRito } from '../lib/api';
import { Avatar, Busca, Pagina, Topo, Vazio } from '../ui/kit';

const hora = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
const dia = (iso: string) => {
  const d = new Date(iso);
  const hoje = new Date();
  const ontem = new Date(Date.now() - 864e5);
  if (d.toDateString() === hoje.toDateString()) return 'Hoje';
  if (d.toDateString() === ontem.toDateString()) return 'Ontem';
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' });
};

export function PaginaChatEquipe({ sessao, onLidas }: { sessao: SessaoRito; onLidas?: () => void }) {
  const [salas, setSalas] = useState<SalaChat[]>([]);
  const [sala, setSala] = useState<string>('escritorio');
  const [msgs, setMsgs] = useState<MensagemChat[]>([]);
  const [textoMsg, setTextoMsg] = useState('');
  const [busca, setBusca] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const fim = useRef<HTMLDivElement>(null);

  async function carregarSalas() {
    try { setSalas((await chatApi.salas()).salas); } catch { /* volta no próximo ciclo */ }
  }
  async function carregarMsgs(s = sala) {
    try {
      const r = await chatApi.mensagens(s);
      setMsgs((antes) => (antes.length === r.mensagens.length && antes.at(-1)?.id === r.mensagens.at(-1)?.id && antes.at(-1)?.apagada === r.mensagens.at(-1)?.apagada ? antes : r.mensagens));
      onLidas?.();
    } catch (e) {
      setErro(e instanceof ErroApi ? e.message : 'Não foi possível abrir a conversa.');
    }
  }
  useEffect(() => { void carregarSalas(); }, []);
  useEffect(() => {
    setMsgs([]);
    setErro(null);
    void carregarMsgs(sala).then(carregarSalas);
    const t = window.setInterval(() => { void carregarMsgs(sala); void carregarSalas(); }, 5000);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sala]);
  useEffect(() => { fim.current?.scrollIntoView({ block: 'end' }); }, [msgs.length]);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    const t = textoMsg.trim();
    if (!t || enviando) return;
    setEnviando(true);
    setErro(null);
    try {
      const r = await chatApi.enviar(sala, t);
      setMsgs((m) => [...m, r.mensagem]);
      setTextoMsg('');
      void carregarSalas();
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Não foi possível enviar.');
    } finally {
      setEnviando(false);
    }
  }
  async function apagar(m: MensagemChat) {
    try { await chatApi.apagar(m.id); await carregarMsgs(); } catch (err) { setErro(err instanceof ErroApi ? err.message : 'Não foi possível apagar.'); }
  }

  const atual = salas.find((s) => s.sala === sala);
  const filtro = busca.trim().toLowerCase();
  const visiveis = (tipo: SalaChat['tipo'][]) => salas.filter((s) => tipo.includes(s.tipo) && (!filtro || s.nome.toLowerCase().includes(filtro)));
  const blocos = useMemo(() => {
    const out: Array<{ dia: string; itens: MensagemChat[] }> = [];
    for (const m of msgs) {
      const d = dia(m.criado_em);
      if (out.at(-1)?.dia !== d) out.push({ dia: d, itens: [] });
      out.at(-1)!.itens.push(m);
    }
    return out;
  }, [msgs]);

  const itemSala = (s: SalaChat) => (
    <button key={s.sala} type="button" className="k-sala" data-ativo={s.sala === sala} onClick={() => setSala(s.sala)}>
      {s.tipo === 'pessoa' ? <Avatar nome={s.nome} tamanho={34} /> : (
        <span className="k-sala-icone" data-tipo={s.tipo}>
          {s.tipo === 'escritorio' ? <Building2 className="w-4 h-4" /> : <UsersRound className="w-4 h-4" />}
        </span>
      )}
      <span className="k-sala-txt">
        <b>{s.nome}</b>
        <small>{s.ultima ? `${s.ultima.minha ? 'Você' : s.ultima.autor_nome.split(' ')[0]}: ${s.ultima.apagada ? 'mensagem apagada' : s.ultima.texto}` : s.tipo === 'pessoa' ? 'Conversa a dois' : 'Sem mensagens'}</small>
      </span>
      {s.nao_lidas > 0 && <span className="k-sala-n">{s.nao_lidas}</span>}
    </button>
  );

  return (
    <Pagina>
      <Topo titulo="Chat da equipe" />
      <section className="k-grupo k-pasta k-chat">
        <aside className="k-chat-salas">
          <Busca valor={busca} onChange={setBusca} placeholder="Pessoa ou equipe" />
          <div className="k-chat-lista">
            {visiveis(['escritorio', 'equipe']).length > 0 && <div className="k-chat-secao">Salas</div>}
            {visiveis(['escritorio', 'equipe']).map(itemSala)}
            {visiveis(['pessoa']).length > 0 && <div className="k-chat-secao">Pessoas</div>}
            {visiveis(['pessoa']).map(itemSala)}
          </div>
        </aside>
        <div className="k-chat-conversa">
          <header className="k-chat-cab">
            <div className="min-w-0">
              <b>{atual?.nome || '…'}</b>
              <small>
                {atual?.tipo === 'pessoa' ? 'Só vocês dois leem esta conversa.' : atual?.tipo === 'equipe' ? 'Quem é da equipe lê.' : 'Todo mundo do escritório lê.'}
              </small>
            </div>
          </header>
          <div className="k-chat-msgs">
            {msgs.length === 0 && !erro && (
              <Vazio icone={UsersRound} titulo="Nenhuma mensagem aqui ainda">Escreva a primeira: a equipe vê na hora.</Vazio>
            )}
            {blocos.map((b) => (
              <div key={b.dia} className="space-y-1.5">
                <div className="k-chat-dia"><span>{b.dia}</span></div>
                {b.itens.map((m, i) => {
                  const mesmoAutor = b.itens[i - 1]?.autor_id === m.autor_id;
                  return (
                    <div key={m.id} className="k-msg" data-minha={m.minha} data-colado={mesmoAutor}>
                      {!m.minha && !mesmoAutor && <Avatar nome={m.autor_nome} tamanho={28} />}
                      <div className="k-msg-balao" data-apagada={m.apagada}>
                        {!m.minha && !mesmoAutor && atual?.tipo !== 'pessoa' && <b>{m.autor_nome}</b>}
                        <p>{m.apagada ? 'Mensagem apagada' : m.texto}</p>
                        <small>{hora(m.criado_em)}</small>
                      </div>
                      {m.pode_apagar && (
                        <button type="button" className="k-msg-apagar" onClick={() => void apagar(m)} aria-label="Apagar mensagem" title="Apagar (até 15 min)">
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            ))}
            <div ref={fim} />
          </div>
          {erro && <div className="k-aviso-linha mx-4" data-tom="urgente">{erro}</div>}
          <form className="k-chat-escrever" onSubmit={(e) => void enviar(e)}>
            <input
              value={textoMsg}
              onChange={(e) => setTextoMsg(e.target.value)}
              placeholder={`Mensagem para ${atual?.nome || 'a equipe'}`}
              maxLength={4000}
              aria-label="Mensagem"
            />
            <button type="submit" className="k-botao k-botao-escuro" disabled={!textoMsg.trim() || enviando}>
              <Send className="w-4 h-4" strokeWidth={1.8} />Enviar
            </button>
          </form>
        </div>
      </section>
      <p className="sr-only">Conectado como {sessao.usuario.nome}</p>
    </Pagina>
  );
}

// Números de WhatsApp do escritório (modelo do Zapflow, NumerosWhatsApp): além do número principal (Conexões),
// cada equipe pode ter o seu. Cada número tem provedor, credenciais (guardadas cifradas, nunca voltam para a tela)
// e as equipes que o atendem: quem tem cargo com alcance "equipe" só vê as conversas dos números dele.
import { useEffect, useState } from 'react';
import { Check, Copy, Phone, Plug, Plus, Trash2 } from 'lucide-react';
import { equipesApi } from '../lib/api-equipes';
import { ErroApi, numerosApi, type NumeroWhatsapp, type ProvedorNumero } from '../lib/api';
import { Botao, Campo, Modal, Pilula, Vazio } from '../ui/kit';

const CORES = ['#27272a', '#3f3f46', '#52525b', '#71717a', '#3f6212', '#1f3b57'];
type Equipe = { id: number; nome: string; cor: string };
type Form = { id?: number; nome: string; cor: string; telefone: string; provedor: string; setores: number[]; campos: Record<string, string>; ativo: boolean };

const novo = (): Form => ({ nome: '', cor: '#3f3f46', telefone: '', provedor: 'simulador', setores: [], campos: {}, ativo: true });

export function NumerosWhatsapp({ onFechar, onMudou }: { onFechar: () => void; onMudou?: () => void }) {
  const [numeros, setNumeros] = useState<NumeroWhatsapp[]>([]);
  const [provedores, setProvedores] = useState<ProvedorNumero[]>([]);
  const [podeCadastrar, setPodeCadastrar] = useState(false);
  const [equipes, setEquipes] = useState<Equipe[]>([]);
  const [form, setForm] = useState<Form | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [copiado, setCopiado] = useState<number | null>(null);

  async function carregar() {
    try {
      const r = await numerosApi.listar();
      setNumeros(r.numeros);
      setProvedores(r.provedores);
      setPodeCadastrar(r.pode_cadastrar);
    } catch (e) {
      setErro(e instanceof ErroApi ? e.message : 'Não foi possível carregar os números.');
    }
  }
  useEffect(() => {
    void carregar();
    equipesApi.listar().then((r) => setEquipes(r.equipes.filter((e) => e.ativo !== false))).catch(() => setEquipes([]));
  }, []);

  async function salvar() {
    if (!form) return;
    setOcupado(true);
    setErro(null);
    try {
      const campos = Object.fromEntries(Object.entries(form.campos).filter(([, v]) => v !== ''));
      const dados = { nome: form.nome, cor: form.cor, telefone: form.telefone || null, provedor: form.provedor, setores: form.setores, campos, ativo: form.ativo };
      const r = form.id ? await numerosApi.atualizar(form.id, dados) : await numerosApi.criar(dados);
      if (r.numero.ativo && !r.numero.conectado) await numerosApi.conectar(r.numero.id).catch(() => null);
      setForm(null);
      await carregar();
      onMudou?.();
    } catch (e) {
      setErro(e instanceof ErroApi ? e.message : 'Não foi possível salvar o número.');
    } finally {
      setOcupado(false);
    }
  }
  async function apagar() {
    if (!form?.id) return;
    setOcupado(true);
    try {
      await numerosApi.apagar(form.id);
      setForm(null);
      await carregar();
      onMudou?.();
    } catch (e) {
      setErro(e instanceof ErroApi ? e.message : 'Não foi possível apagar.');
    } finally {
      setOcupado(false);
    }
  }
  async function conectar(n: NumeroWhatsapp) {
    setErro(null);
    try {
      const r = await numerosApi.conectar(n.id);
      if (!r.conectado) setErro(`"${n.nome}" não conectou${r.detalhe ? `: ${r.detalhe}` : '.'}`);
      await carregar();
    } catch (e) {
      setErro(e instanceof ErroApi ? e.message : 'Não foi possível conectar.');
    }
  }

  const prov = provedores.find((p) => p.id === form?.provedor);
  const nomeEquipe = (id: number) => equipes.find((e) => e.id === id);

  if (form) {
    return (
      <Modal titulo={form.id ? form.nome || 'Número' : 'Novo número'} sub="Cada número atende as equipes marcadas; a resposta sai sempre pelo número em que o cliente escreveu." onFechar={() => setForm(null)} largura={620}
        rodape={<>
          {form.id && <Botao icone={Trash2} className="mr-auto" disabled={ocupado} onClick={() => void apagar()}>Apagar número</Botao>}
          <Botao onClick={() => setForm(null)}>Voltar</Botao>
          <Botao escuro icone={Check} disabled={ocupado || !form.nome.trim()} onClick={() => void salvar()}>{ocupado ? 'Salvando…' : 'Salvar número'}</Botao>
        </>}>
        <div className="space-y-4">
          {erro && <div className="k-aviso-linha" data-tom="urgente">{erro}</div>}
          <div className="grid grid-cols-2 gap-3">
            <Campo rotulo="Nome"><input className="k-input" value={form.nome} maxLength={60} onChange={(e) => setForm({ ...form, nome: e.target.value })} placeholder="Ex.: Trabalhista" autoFocus /></Campo>
            <Campo rotulo="Telefone (opcional)"><input className="k-input" value={form.telefone} onChange={(e) => setForm({ ...form, telefone: e.target.value.replace(/\D/g, '') })} placeholder="5511999990000" /></Campo>
          </div>
          <div className="k-campo">
            <span>Cor</span>
            <div className="k-cores">
              {CORES.map((c) => <button key={c} type="button" data-ativo={form.cor === c} style={{ background: c }} aria-label={`Cor ${c}`} onClick={() => setForm({ ...form, cor: c })} />)}
            </div>
          </div>
          <div className="k-campo">
            <span>Equipes que atendem este número</span>
            <div className="k-especiais k-especiais-linha">
              {equipes.map((e) => {
                const on = form.setores.includes(e.id);
                return (
                  <button key={e.id} type="button" data-ativo={on} onClick={() => setForm({ ...form, setores: on ? form.setores.filter((x) => x !== e.id) : [...form.setores, e.id] })}>
                    <span className="k-marca" data-ativo={on}>{on && <Check className="w-3.5 h-3.5" strokeWidth={2.4} />}</span>
                    <span><b>{e.nome}</b></span>
                  </button>
                );
              })}
            </div>
          </div>
          <div className="k-campo">
            <span>Como conecta</span>
            <div className="k-abas">
              {provedores.map((p) => <button key={p.id} type="button" data-ativo={form.provedor === p.id} onClick={() => setForm({ ...form, provedor: p.id, campos: {} })}>{p.nome}</button>)}
            </div>
            {prov && <small className="k-campo-dica">{prov.dica}</small>}
          </div>
          {prov && prov.campos.length > 0 && (
            <div className="grid grid-cols-2 gap-3">
              {prov.campos.map((f) => {
                const salvo = form.id ? numeros.find((n) => n.id === form.id)?.campos?.[f.key] : undefined;
                const definido = typeof salvo === 'object' && salvo?.definido;
                return (
                  <Campo key={f.key} rotulo={`${f.label}${f.required ? '' : ' (opcional)'}`}>
                    <input
                      className="k-input"
                      type={f.secret ? 'password' : 'text'}
                      autoComplete="off"
                      value={form.campos[f.key] ?? ''}
                      onChange={(e) => setForm({ ...form, campos: { ...form.campos, [f.key]: e.target.value } })}
                      placeholder={definido ? `guardado ••••${(salvo as { fim?: string }).fim || ''}` : f.placeholder}
                    />
                  </Campo>
                );
              })}
            </div>
          )}
          {form.id && (
            <label className="flex items-center gap-2 text-[13.5px]">
              <input type="checkbox" checked={form.ativo} onChange={(e) => setForm({ ...form, ativo: e.target.checked })} />
              Número ligado (desligado, ninguém responde por ele)
            </label>
          )}
        </div>
      </Modal>
    );
  }

  return (
    <Modal titulo="Números do escritório" sub="O número principal fica em Configurações › Conexões. Aqui ficam os números de cada equipe." onFechar={onFechar} largura={720}
      rodape={podeCadastrar ? <Botao escuro icone={Plus} onClick={() => { setErro(null); setForm(novo()); }}>Novo número</Botao> : undefined}>
      {erro && <div className="k-aviso-linha mb-3" data-tom="urgente">{erro}</div>}
      {numeros.length === 0 ? (
        <Vazio icone={Phone} titulo="Só o número principal por enquanto">
          Cadastre um número por equipe: cada equipe vê só as conversas do número dela.
        </Vazio>
      ) : (
        <div className="k-numeros">
          {numeros.map((n) => (
            <div key={n.id} className="k-numero" data-ativo={n.ativo}>
              <span className="k-numero-icone" style={{ background: n.cor }}><Phone className="w-4 h-4" /></span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <b>{n.nome}</b>
                  {!n.ativo ? <Pilula tom="suave">desligado</Pilula> : n.conectado ? <Pilula tom="ok">conectado</Pilula> : <Pilula tom="urgente">desconectado</Pilula>}
                </div>
                <small>
                  {n.provedor_nome}{n.telefone ? ` · +${n.telefone}` : ''} · {n.conversas_abertas} conversa{n.conversas_abertas === 1 ? '' : 's'} aberta{n.conversas_abertas === 1 ? '' : 's'}
                </small>
                <div className="k-numero-equipes">
                  {n.setores.length === 0 ? <span>sem equipe: entra na fila geral</span> : n.setores.map((id) => {
                    const e = nomeEquipe(id);
                    return <span key={id}><i style={{ background: e?.cor || '#71717a' }} />{e?.nome || 'Equipe'}</span>;
                  })}
                </div>
                {n.webhook && (
                  <button type="button" className="k-numero-webhook" onClick={() => { void navigator.clipboard.writeText(n.webhook as string); setCopiado(n.id); }}>
                    {copiado === n.id ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />} {copiado === n.id ? 'Endereço copiado' : 'Copiar endereço do webhook'}
                  </button>
                )}
              </div>
              {podeCadastrar && (
                <div className="flex items-center gap-1.5">
                  {n.ativo && !n.conectado && <Botao icone={Plug} onClick={() => void conectar(n)}>Conectar</Botao>}
                  <Botao onClick={() => { setErro(null); setForm({ id: n.id, nome: n.nome, cor: n.cor, telefone: n.telefone || '', provedor: n.provedor, setores: n.setores, campos: {}, ativo: n.ativo }); }}>Editar</Botao>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}

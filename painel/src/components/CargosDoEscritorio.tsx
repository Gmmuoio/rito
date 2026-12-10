// Cargos do escritório (Equipe › Cargos): cada cargo diz o que a pessoa vê e faz em cada tela.
// Modelo do Zapflow (EquipeCargos): matriz módulo × ação, ações especiais, alcance do WhatsApp e nível.
// A API confere tudo de novo em cada requisição (api/src/cargos.js): aqui é só a tela.
import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { BadgeCheck, Check, Eye, Lock, Plus, Trash2, UsersRound } from 'lucide-react';
import { cargosApi, ErroApi, type AcaoCargo, type Cargo, type CatalogoCargos, type ModeloCargo, type ModuloCargo, type PermissoesCargo } from '../lib/api';
import { Botao, Modal, Vazio } from '../ui/kit';

const CORES = ['#27272a', '#3f3f46', '#52525b', '#71717a', '#3f6212', '#1f3b57'];
const PAPEL_BASE: Record<Cargo['papel_base'], { nome: string; dica: string }> = {
  advogado: { nome: 'Advogado', dica: 'Pratica atos de advogado (prazo, cadastro de processo, resumo ao cliente).' },
  estagiario: { nome: 'Estagiário', dica: 'Lê e trabalha os processos liberados; não pratica ato de advogado.' },
  secretaria: { nome: 'Secretaria', dica: 'Vê a lista de processos, nunca o conteúdo jurídico.' },
};
const NOME_ACAO: Record<AcaoCargo, string> = { ver: 'Ver', criar: 'Criar', editar: 'Editar', apagar: 'Apagar' };
const NIVEIS: Record<number, string> = { 2: 'Sócio', 3: 'Coordenação', 4: 'Advogado', 5: 'Apoio sênior', 6: 'Atendimento', 7: 'Estágio', 8: 'Temporário', 9: 'Externo' };

type Rascunho = Omit<Cargo, 'id' | 'pessoas'> & { id?: number; pessoas?: number };

const vazio = (): Rascunho => ({
  nome: '', cor: '#3f3f46', descricao: '', papel_base: 'secretaria', nivel: 6,
  permissoes: { modulos: { radar: ['ver'], chat: ['ver', 'criar'] }, especiais: [], alcance: 'meus' },
});

function resumoModulos(p: PermissoesCargo, cat: CatalogoCargos) {
  return cat.modulos.filter((m) => p.modulos[m.id]?.length).map((m) => ({ nome: m.nome, so_ver: (p.modulos[m.id] || []).length === 1 }));
}

export function CargosDoEscritorio({ alvoAcoes }: { alvoAcoes?: HTMLElement | null }) {
  const [cargos, setCargos] = useState<Cargo[]>([]);
  const [cat, setCat] = useState<CatalogoCargos | null>(null);
  const [modelos, setModelos] = useState<ModeloCargo[]>([]);
  const [editando, setEditando] = useState<Rascunho | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  async function carregar() {
    try {
      const r = await cargosApi.listar();
      setCargos(r.cargos);
      setCat(r.catalogo);
      setModelos(r.modelos);
    } catch (e) {
      setErro(e instanceof ErroApi ? e.message : 'Não foi possível carregar os cargos.');
    }
  }
  useEffect(() => { void carregar(); }, []);

  const livres = useMemo(() => modelos.filter((m) => !cargos.some((c) => c.nome.toLowerCase() === m.nome.toLowerCase())), [modelos, cargos]);

  async function salvar() {
    if (!editando) return;
    setSalvando(true);
    setErro(null);
    try {
      const dados = { nome: editando.nome, cor: editando.cor, descricao: editando.descricao, papel_base: editando.papel_base, nivel: editando.nivel, permissoes: editando.permissoes };
      if (editando.id) await cargosApi.atualizar(editando.id, dados);
      else await cargosApi.criar(dados);
      setEditando(null);
      await carregar();
    } catch (e) {
      setErro(e instanceof ErroApi ? e.message : 'Não foi possível salvar o cargo.');
    } finally {
      setSalvando(false);
    }
  }

  async function apagar() {
    if (!editando?.id) return;
    setSalvando(true);
    try {
      await cargosApi.apagar(editando.id);
      setEditando(null);
      await carregar();
    } catch (e) {
      setErro(e instanceof ErroApi ? e.message : 'Não foi possível apagar.');
    } finally {
      setSalvando(false);
    }
  }

  const acoes = <Botao escuro icone={Plus} onClick={() => { setErro(null); setEditando(vazio()); }}>Novo cargo</Botao>;

  return (
    <div className="space-y-5">
      {alvoAcoes ? createPortal(acoes, alvoAcoes) : <div className="flex justify-end">{acoes}</div>}
      {erro && !editando && <div className="k-aviso-linha" data-tom="urgente">{erro}</div>}

      {cat && cargos.length === 0 && (
        <Vazio icone={BadgeCheck} titulo="Nenhum cargo ainda">
          Comece por um modelo e ajuste: cada cargo diz o que a pessoa vê e faz em cada tela.
        </Vazio>
      )}

      {cat && (
        <div className="k-cargos">
          {cargos.map((c) => (
            <button key={c.id} type="button" className="k-cargo" onClick={() => { setErro(null); setEditando({ ...c, descricao: c.descricao || '' }); }}>
              <div className="k-cargo-topo">
                <span className="k-cargo-icone" style={{ background: c.cor }}><BadgeCheck className="w-4 h-4" strokeWidth={1.8} /></span>
                <div className="min-w-0 flex-1">
                  <b>{c.nome}</b>
                  <small>{PAPEL_BASE[c.papel_base].nome} · nível {c.nivel} · {NIVEIS[c.nivel]}</small>
                </div>
                <span className="k-cargo-pessoas"><UsersRound className="w-3.5 h-3.5" />{c.pessoas}</span>
              </div>
              {c.descricao && <p className="k-cargo-desc">{c.descricao}</p>}
              <div className="k-cargo-mods">
                {resumoModulos(c.permissoes, cat).map((m) => (
                  <span key={m.nome} data-so-ver={m.so_ver}>{m.so_ver && <Eye className="w-3 h-3" />}{m.nome}</span>
                ))}
              </div>
              <div className="k-cargo-rodape">
                <span>WhatsApp: {cat.alcances.find((a) => a.id === c.permissoes.alcance)?.nome.toLowerCase()}</span>
                <span>{c.permissoes.especiais.includes('ver_valores') ? 'Vê valores' : <><Lock className="w-3 h-3" /> Sem valores</>}</span>
              </div>
            </button>
          ))}
          {livres.map((m) => (
            <button key={m.nome} type="button" className="k-cargo k-cargo-modelo" onClick={() => { setErro(null); setEditando({ ...m }); }}>
              <div className="k-cargo-topo">
                <span className="k-cargo-icone k-cargo-icone-vazio"><Plus className="w-4 h-4" /></span>
                <div className="min-w-0 flex-1">
                  <b>{m.nome}</b>
                  <small>Modelo pronto · {PAPEL_BASE[m.papel_base].nome}</small>
                </div>
              </div>
              <p className="k-cargo-desc">{m.descricao}</p>
            </button>
          ))}
        </div>
      )}

      {editando && cat && (
        <EditorCargo
          rascunho={editando}
          catalogo={cat}
          erro={erro}
          salvando={salvando}
          onMudar={setEditando}
          onSalvar={() => void salvar()}
          onApagar={editando.id && !editando.pessoas ? () => void apagar() : undefined}
          onFechar={() => setEditando(null)}
        />
      )}
    </div>
  );
}

function EditorCargo({ rascunho: r, catalogo: cat, erro, salvando, onMudar, onSalvar, onApagar, onFechar }: {
  rascunho: Rascunho; catalogo: CatalogoCargos; erro: string | null; salvando: boolean;
  onMudar: (r: Rascunho) => void; onSalvar: () => void; onApagar?: () => void; onFechar: () => void;
}) {
  const p = r.permissoes;
  const mudarP = (np: PermissoesCargo) => onMudar({ ...r, permissoes: np });
  const tem = (m: ModuloCargo, a: AcaoCargo) => !!p.modulos[m]?.includes(a);
  function alternar(m: ModuloCargo, a: AcaoCargo) {
    const atual = new Set(p.modulos[m] || []);
    if (atual.has(a)) {
      atual.delete(a);
      if (a === 'ver') atual.clear(); // sem ver, nada
    } else {
      atual.add(a);
      atual.add('ver'); // criar, editar ou apagar implicam ver
    }
    const lista = cat.acoes.filter((x) => atual.has(x));
    const modulos = { ...p.modulos };
    if (lista.length) modulos[m] = lista; else delete modulos[m];
    mudarP({ ...p, modulos });
  }
  function linhaToda(m: ModuloCargo) {
    const cheio = cat.acoes.every((a) => tem(m, a));
    const modulos = { ...p.modulos };
    if (cheio) delete modulos[m]; else modulos[m] = [...cat.acoes];
    mudarP({ ...p, modulos });
  }
  const grupos = [...new Set(cat.modulos.map((m) => m.grupo))];

  return (
    <Modal
      titulo={r.id ? `Cargo: ${r.nome}` : r.nome ? `Novo cargo: ${r.nome}` : 'Novo cargo'}
      onFechar={onFechar}
      largura={880}
      rodape={
        <>
          {onApagar && <Botao icone={Trash2} onClick={onApagar} disabled={salvando} className="mr-auto">Apagar cargo</Botao>}
          <Botao onClick={onFechar}>Cancelar</Botao>
          <Botao escuro icone={Check} onClick={onSalvar} disabled={salvando || !r.nome.trim()}>{salvando ? 'Salvando…' : 'Salvar cargo'}</Botao>
        </>
      }
    >
      <div className="k-editor-cargo">
        {erro && <div className="k-aviso-linha" data-tom="urgente">{erro}</div>}
        <div className="k-editor-linha">
          <label className="k-campo flex-1">
            <span>Nome</span>
            <input className="k-input" value={r.nome} maxLength={60} onChange={(e) => onMudar({ ...r, nome: e.target.value })} placeholder="Ex.: Recepcionista" autoFocus />
          </label>
          <div className="k-campo">
            <span>Cor</span>
            <div className="k-cores">
              {CORES.map((c) => (
                <button key={c} type="button" aria-label={`Cor ${c}`} data-ativo={r.cor === c} style={{ background: c }} onClick={() => onMudar({ ...r, cor: c })} />
              ))}
            </div>
          </div>
        </div>
        <label className="k-campo">
          <span>Para que serve</span>
          <input className="k-input" value={r.descricao || ''} maxLength={300} onChange={(e) => onMudar({ ...r, descricao: e.target.value })} placeholder="Uma linha: o que essa pessoa faz no escritório" />
        </label>

        <div className="k-editor-linha">
          <div className="k-campo flex-1">
            <span>Base do acesso</span>
            <div className="k-segmento">
              {(Object.keys(PAPEL_BASE) as Cargo['papel_base'][]).map((id) => (
                <button key={id} type="button" data-ativo={r.papel_base === id} onClick={() => onMudar({ ...r, papel_base: id })}>{PAPEL_BASE[id].nome}</button>
              ))}
            </div>
            <small className="k-campo-dica">{PAPEL_BASE[r.papel_base].dica}</small>
          </div>
          <label className="k-campo">
            <span>Nível</span>
            <select className="k-select" value={r.nivel} onChange={(e) => onMudar({ ...r, nivel: Number(e.target.value) })}>
              {Object.entries(NIVEIS).map(([n, nome]) => <option key={n} value={n}>{n} · {nome}</option>)}
            </select>
          </label>
        </div>

        <div className="k-matriz">
          <div className="k-matriz-cab">
            <span>Tela</span>
            {cat.acoes.map((a) => <span key={a}>{NOME_ACAO[a]}</span>)}
          </div>
          {grupos.map((g) => (
            <div key={g} className="k-matriz-grupo">
              <div className="k-matriz-grupo-nome">{g}</div>
              {cat.modulos.filter((m) => m.grupo === g).map((m) => (
                <div key={m.id} className="k-matriz-linha" data-ligado={!!p.modulos[m.id]?.length}>
                  <button type="button" className="k-matriz-nome" onClick={() => linhaToda(m.id)} title="Marcar ou desmarcar a linha toda">{m.nome}</button>
                  {cat.acoes.map((a) => (
                    <button
                      key={a}
                      type="button"
                      className="k-marca"
                      data-ativo={tem(m.id, a)}
                      aria-pressed={tem(m.id, a)}
                      aria-label={`${NOME_ACAO[a]} em ${m.nome}`}
                      onClick={() => alternar(m.id, a)}
                    >
                      {tem(m.id, a) && <Check className="w-3.5 h-3.5" strokeWidth={2.4} />}
                    </button>
                  ))}
                </div>
              ))}
            </div>
          ))}
        </div>

        <div className="k-editor-linha k-editor-linha-topo">
          <div className="k-campo flex-1">
            <span>Conversas do WhatsApp</span>
            <div className="k-segmento k-segmento-col">
              {cat.alcances.map((a) => (
                <button key={a.id} type="button" data-ativo={p.alcance === a.id} onClick={() => mudarP({ ...p, alcance: a.id })}>{a.nome}</button>
              ))}
            </div>
          </div>
          <div className="k-campo flex-1">
            <span>Pode também</span>
            <div className="k-especiais">
              {cat.especiais.map((e) => {
                const on = p.especiais.includes(e.id);
                return (
                  <button key={e.id} type="button" data-ativo={on} onClick={() => mudarP({ ...p, especiais: on ? p.especiais.filter((x) => x !== e.id) : [...p.especiais, e.id] })}>
                    <span className="k-marca" data-ativo={on}>{on && <Check className="w-3.5 h-3.5" strokeWidth={2.4} />}</span>
                    <span><b>{e.nome}</b><small>{e.dica}</small></span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </Modal>
  );
}

// Equipes do escritório (migração 044): os setores do atendimento valem para o painel inteiro.
//   GET   /api/equipes                    → equipes, quem é de cada uma e quanto cada uma tem aberto
//   PUT   /api/equipes/:id/membros        → o dono define quem é da equipe ({ usuarios: [ids] })
//   PATCH /api/processos/:id/equipe       → advogado põe o processo numa equipe ({ equipe_id } ou null)
// O painel manda a equipe escolhida no cabeçalho X-Rito-Equipe; Radar, prazos e processos usam
// equipeDoPedido() para recortar a lista. É recorte de trabalho, não permissão: o que cada um vê
// continua decidido pela RLS de processos (acesso_processos / processo_acessos).
import { linha, linhas, query, transacao } from './db.js';
import { falha, inteiro } from './http.js';
import { exigirAdvogado, exigirDono } from './auth.js';
import { garantirSetoresPadrao } from './atendimento.js';
import { registrarAuditoria } from './auditoria.js';

/** Equipe escolhida no painel (cabeçalho X-Rito-Equipe) ou null para "todas". */
export function equipeDoPedido(req) {
  const bruto = req?.headers?.['x-rito-equipe'];
  if (bruto === undefined || bruto === '' || bruto === 'todas') return null;
  const n = Number(bruto);
  return Number.isInteger(n) && n > 0 && n <= 2147483647 ? n : null; // acima de int4 o banco dava erro 500
}

/** Recorta o Radar para uma equipe: itens de processo e de WhatsApp só da equipe; o resto (leads, tarefas, lembretes) fica. */
export async function filtrarRadarPorEquipe(radar, equipe, { niveis, tipos }) {
  if (!equipe) return radar;
  const procs = new Set((await linhas('SELECT id FROM processos WHERE setor_id = $1', [equipe])).map((x) => x.id));
  const convs = new Set((await linhas('SELECT id FROM wa_conversas WHERE setor_id = $1', [equipe])).map((x) => `whatsapp:${x.id}`));
  const itens = radar.itens.filter((i) => {
    if (i.processo?.id) return procs.has(i.processo.id);
    if (i.tipo === 'whatsapp') return convs.has(i.id);
    return true;
  });
  const contagem = Object.fromEntries(niveis.map((n) => [n, 0]));
  const porTipo = Object.fromEntries(tipos.map((t) => [t, 0]));
  for (const i of itens) { contagem[i.urgencia]++; porTipo[i.tipo]++; }
  return { ...radar, equipe, contagem, por_tipo: porTipo, itens };
}

async function setorExiste(id) {
  const s = await linha('SELECT id, nome, ativo FROM wa_setores WHERE id = $1', [id]);
  if (!s) falha(404, 'Equipe não encontrada.');
  return s;
}

export async function rotasEquipes(req, caminho, corpo, u) {
  const m = req.method;
  let r;

  if (caminho === '/api/equipes' && m === 'GET') {
    await garantirSetoresPadrao();
    // contagens passam pela RLS: cada um conta só os processos que pode ver
    const equipes = await linhas(`SELECT s.id, s.nome, s.cor, s.descricao, s.ativo, s.ordem,
        (SELECT count(*)::int FROM processos p WHERE p.setor_id = s.id AND p.arquivado_em IS NULL) AS processos,
        (SELECT count(*)::int FROM prazos z JOIN processos p ON p.id = z.processo_id
          WHERE p.setor_id = s.id AND z.situacao = 'aberto') AS prazos_abertos,
        (SELECT count(*)::int FROM wa_conversas c WHERE c.setor_id = s.id AND c.status = 'aberta') AS conversas_abertas,
        EXISTS (SELECT 1 FROM equipe_membros e WHERE e.setor_id = s.id AND e.usuario_id = $1) AS minha
      FROM wa_setores s ORDER BY s.ordem, s.id`, [u.id]);
    const membros = await linhas(`SELECT e.setor_id, us.id, us.nome, us.papel
      FROM equipe_membros e JOIN usuarios us ON us.id = e.usuario_id AND us.ativo
      ORDER BY us.nome`);
    const sem = await linha(`SELECT count(*)::int AS n FROM processos WHERE setor_id IS NULL AND arquivado_em IS NULL`);
    return [200, {
      equipes: equipes.map((s) => ({ ...s, membros: membros.filter((x) => x.setor_id === s.id).map(({ setor_id: _s, ...p }) => p) })),
      processos_sem_equipe: sem.n,
    }];
  }

  if ((r = caminho.match(/^\/api\/equipes\/(\d+)\/membros$/)) && m === 'PUT') {
    exigirDono(u);
    const id = Number(r[1]);
    await setorExiste(id);
    if (!Array.isArray(corpo.usuarios) || corpo.usuarios.length > 200) falha(400, 'Envie usuarios: uma lista de ids.');
    const ids = [...new Set(corpo.usuarios.map((x) => inteiro(x, { campo: 'usuário', obrigatorio: true })))];
    if (ids.length) {
      const ok = await linhas('SELECT id FROM usuarios WHERE id = ANY($1::int[]) AND conta_id = $2 AND ativo', [ids, u.conta_id]);
      if (ok.length !== ids.length) falha(400, 'Alguém da lista não está ativo na equipe do escritório.');
    }
    const antes = (await linhas('SELECT usuario_id FROM equipe_membros WHERE setor_id = $1 ORDER BY usuario_id', [id])).map((x) => x.usuario_id);
    await transacao(async () => {
      await query('DELETE FROM equipe_membros WHERE setor_id = $1', [id]);
      for (const uid of ids) await query('INSERT INTO equipe_membros (setor_id, usuario_id) VALUES ($1, $2)', [id, uid]);
    });
    await registrarAuditoria({ usuario: u, acao: 'setor.membros', entidade: 'setor', entidadeId: id,
      antes: { usuarios: antes }, depois: { usuarios: [...ids].sort((a, b) => a - b) }, req });
    return [200, { equipe_id: id, usuarios: ids }];
  }

  if ((r = caminho.match(/^\/api\/processos\/(\d+)\/equipe$/)) && m === 'PATCH') {
    exigirAdvogado(u);
    const id = Number(r[1]);
    const proc = await linha('SELECT id, setor_id FROM processos WHERE id = $1', [id]); // RLS: só processo que ele vê
    if (!proc) falha(404, 'Processo não encontrado.');
    const equipe = corpo.equipe_id === null ? null : inteiro(corpo.equipe_id, { campo: 'equipe', obrigatorio: true });
    if (equipe && !(await setorExiste(equipe)).ativo) falha(400, 'Esta equipe está desativada.');
    await query('UPDATE processos SET setor_id = $2 WHERE id = $1', [id, equipe]);
    await registrarAuditoria({ usuario: u, acao: 'processo.equipe', entidade: 'processo', entidadeId: id,
      antes: { equipe_id: proc.setor_id }, depois: { equipe_id: equipe }, req });
    return [200, { processo_id: id, equipe_id: equipe }];
  }

  return null;
}

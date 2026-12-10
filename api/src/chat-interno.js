// Chat da equipe: o escritório conversando dentro do Rito, sem WhatsApp (modelo do Zapflow, server/chat-interno.mjs).
//
// Salas (o nome diz quem participa; ninguém é cadastrado na mão):
//   escritorio   todo mundo do escritório;
//   eq:<id>      uma equipe (quem está em equipe_membros dela, e o responsável);
//   dm:<a>:<b>   duas pessoas (a < b). Só as duas leem: nem o responsável.
// Entrou na equipe, entrou na sala; saiu, sai junto. O texto fica cifrado no banco (AES-256-GCM, src/segredos.js,
// com o contexto da sala: copiar a linha para outra sala ou escritório não abre). A auditoria registra que houve
// mensagem, nunca o conteúdo. Até 30 mensagens por minuto por pessoa; a própria mensagem some até 15 min depois.
import { linha, linhas, query } from './db.js';
import { falha, texto, inteiro } from './http.js';
import { cifrar, decifrar, podeGuardarSegredos } from './segredos.js';

const MAX_TEXTO = 4000;
const POR_MINUTO = 30;
const APAGAR_ATE_MS = 15 * 60_000;
const envios = new Map();
const contexto = (contaId, sala) => `chat:conta:${contaId}:${sala}`;
const SALA = /^(escritorio|eq:[0-9]{1,9}|dm:[0-9]{1,9}:[0-9]{1,9})$/;

function salaDireta(a, b) {
  const [x, y] = [Number(a), Number(b)].sort((p, q) => p - q);
  return `dm:${x}:${y}`;
}

async function equipesDe(u) {
  if (u.papel === 'dono') return linhas('SELECT id, nome, cor FROM wa_setores WHERE ativo ORDER BY ordem, id');
  return linhas(`SELECT s.id, s.nome, s.cor FROM wa_setores s JOIN equipe_membros m ON m.setor_id = s.id
    WHERE m.usuario_id = $1 AND s.ativo ORDER BY s.ordem, s.id`, [u.id]);
}

/** A pessoa participa da sala? Sala fora do alcance responde 404 (não confirma que existe). */
async function exigirSala(u, sala) {
  if (!SALA.test(sala)) falha(404, 'Conversa não encontrada.');
  if (sala === 'escritorio') return;
  if (sala.startsWith('eq:')) {
    const id = Number(sala.slice(3));
    if (!(await equipesDe(u)).some((e) => e.id === id)) falha(404, 'Conversa não encontrada.');
    return;
  }
  const [, a, b] = sala.split(':').map(Number);
  if (a >= b || (u.id !== a && u.id !== b)) falha(404, 'Conversa não encontrada.');
  const outro = u.id === a ? b : a;
  if (!(await linha('SELECT 1 FROM usuarios WHERE id = $1 AND conta_id = $2', [outro, u.conta_id]))) falha(404, 'Conversa não encontrada.');
}

function excedeu(usuarioId) {
  const agora = Date.now();
  const lista = (envios.get(usuarioId) || []).filter((t) => agora - t < 60_000);
  if (lista.length >= POR_MINUTO) return true;
  lista.push(agora);
  envios.set(usuarioId, lista);
  if (envios.size > 5000) envios.clear();
  return false;
}

const apresentar = (u, m) => ({
  id: Number(m.id), sala: m.sala, autor_id: m.autor_id, autor_nome: m.autor_nome, criado_em: m.criado_em,
  apagada: !!m.apagada_em, texto: m.apagada_em ? '' : (decifrar(m.texto, contexto(u.conta_id, m.sala), { avisar: false }) ?? '[mensagem ilegível]'),
  minha: m.autor_id === u.id,
  pode_apagar: m.autor_id === u.id && !m.apagada_em && Date.now() - new Date(m.criado_em).getTime() < APAGAR_ATE_MS,
});

// o painel manda a sala codificada na URL ("eq:1" vira "eq%3A1"): decodifica e só aceita o formato das salas
function salaDaRota(bruto) {
  let sala;
  try { sala = decodeURIComponent(bruto); } catch { falha(404, 'Sala não encontrada.'); }
  if (!/^(escritorio|eq:\d{1,9}|dm:\d{1,9}:\d{1,9})$/.test(sala)) falha(404, 'Sala não encontrada.');
  return sala;
}

export async function rotasChat(req, caminho, corpo, u, params) {
  if (!caminho.startsWith('/api/chat')) return null;
  const m = req.method;
  let r;

  // salas da pessoa, com a última mensagem e quantas não leu
  if (caminho === '/api/chat/salas' && m === 'GET') {
    const equipes = await equipesDe(u);
    const pessoas = await linhas(`SELECT id, nome, papel FROM usuarios WHERE conta_id = $1 AND ativo AND id <> $2 ORDER BY nome`, [u.conta_id, u.id]);
    const salas = [
      { sala: 'escritorio', tipo: 'escritorio', nome: 'Escritório todo' },
      ...equipes.map((e) => ({ sala: `eq:${e.id}`, tipo: 'equipe', nome: e.nome, cor: e.cor })),
      ...pessoas.map((p) => ({ sala: salaDireta(u.id, p.id), tipo: 'pessoa', nome: p.nome, pessoa_id: p.id })),
    ];
    const nomes = salas.map((s) => s.sala);
    const ultimas = await linhas(`SELECT DISTINCT ON (c.sala) c.sala, c.id, c.texto, c.criado_em, c.apagada_em, c.autor_id, us.nome AS autor_nome
      FROM chat_mensagens c JOIN usuarios us ON us.id = c.autor_id WHERE c.sala = ANY($1::text[]) ORDER BY c.sala, c.id DESC`, [nomes]);
    const naoLidas = await linhas(`SELECT c.sala, count(*)::int AS n FROM chat_mensagens c
      LEFT JOIN chat_lidos l ON l.sala = c.sala AND l.usuario_id = $2
      WHERE c.sala = ANY($1::text[]) AND c.autor_id <> $2 AND c.apagada_em IS NULL AND c.id > COALESCE(l.ultimo_id, 0)
      GROUP BY c.sala`, [nomes, u.id]);
    const ult = new Map(ultimas.map((x) => [x.sala, x]));
    const nl = new Map(naoLidas.map((x) => [x.sala, x.n]));
    return [200, {
      salas: salas.map((s) => {
        const x = ult.get(s.sala);
        return { ...s, nao_lidas: nl.get(s.sala) || 0, ultima: x ? { ...apresentar(u, x), texto: apresentar(u, x).texto.slice(0, 120) } : null };
      }),
      nao_lidas: [...nl.values()].reduce((a, b) => a + b, 0),
    }];
  }

  if ((r = caminho.match(/^\/api\/chat\/salas\/([a-zA-Z0-9:%]{1,40})\/mensagens$/)) && m === 'GET') {
    const sala = salaDaRota(r[1]);
    await exigirSala(u, sala);
    const antes = params?.get('antes') ? inteiro(params.get('antes'), { campo: 'antes', min: 1, max: Number.MAX_SAFE_INTEGER }) : null;
    const msgs = await linhas(`SELECT * FROM (SELECT c.*, us.nome AS autor_nome FROM chat_mensagens c JOIN usuarios us ON us.id = c.autor_id
      WHERE c.sala = $1 ${antes ? 'AND c.id < $2' : ''} ORDER BY c.id DESC LIMIT 80) x ORDER BY id`, antes ? [sala, antes] : [sala]);
    const ultimo = msgs.length ? Number(msgs[msgs.length - 1].id) : 0;
    if (ultimo && !antes) {
      await query(`INSERT INTO chat_lidos (sala, usuario_id, ultimo_id) VALUES ($1, $2, $3)
        ON CONFLICT (conta_id, sala, usuario_id) DO UPDATE SET ultimo_id = GREATEST(chat_lidos.ultimo_id, EXCLUDED.ultimo_id)`, [sala, u.id, ultimo]);
    }
    return [200, { mensagens: msgs.map((x) => apresentar(u, x)) }];
  }

  if ((r = caminho.match(/^\/api\/chat\/salas\/([a-zA-Z0-9:%]{1,40})\/mensagens$/)) && m === 'POST') {
    const sala = salaDaRota(r[1]);
    await exigirSala(u, sala);
    if (!podeGuardarSegredos()) falha(409, 'Para usar o chat da equipe, defina RITO_CHAVE_SEGREDOS no servidor (as mensagens ficam cifradas).');
    const t = texto(corpo.texto, { campo: 'a mensagem', max: MAX_TEXTO, obrigatorio: true });
    if (excedeu(u.id)) falha(429, 'Muitas mensagens em pouco tempo. Espere um minuto.');
    const nova = await linha(`INSERT INTO chat_mensagens (sala, autor_id, texto) VALUES ($1, $2, $3) RETURNING *`,
      [sala, u.id, cifrar(t, contexto(u.conta_id, sala))]);
    await query(`INSERT INTO chat_lidos (sala, usuario_id, ultimo_id) VALUES ($1, $2, $3)
      ON CONFLICT (conta_id, sala, usuario_id) DO UPDATE SET ultimo_id = GREATEST(chat_lidos.ultimo_id, EXCLUDED.ultimo_id)`, [sala, u.id, nova.id]);
    return [201, { mensagem: apresentar(u, { ...nova, autor_nome: u.nome }) }];
  }

  // apagar a própria mensagem (até 15 min): o texto some do banco, fica o aviso "mensagem apagada"
  if ((r = caminho.match(/^\/api\/chat\/mensagens\/(\d{1,15})$/)) && m === 'DELETE') {
    const msg = await linha('SELECT * FROM chat_mensagens WHERE id = $1', [Number(r[1])]);
    if (!msg) falha(404, 'Mensagem não encontrada.');
    await exigirSala(u, msg.sala);
    if (msg.autor_id !== u.id) falha(403, 'Só quem escreveu apaga a mensagem.');
    if (Date.now() - new Date(msg.criado_em).getTime() > APAGAR_ATE_MS) falha(409, 'Só dá para apagar até 15 minutos depois de enviar.');
    await query(`UPDATE chat_mensagens SET texto = '', apagada_em = now() WHERE id = $1`, [msg.id]);
    return [200, { ok: true }];
  }
  return null;
}

// Integração servidor-a-servidor com o painel do escritório.
//
// WhatsApp (WHATSAPP_PROVEDOR=painel): o número fica conectado no painel (WAHA); o Rito é o "cérebro jurídico".
//   1. O responsável cria uma chave de integração no Rito (aparece uma vez) e cola no painel.
//   2. O painel chama, com  Authorization: Bearer <chave>:
//        POST /api/integracao/whatsapp/conexao   { situacao: conectado|desconectado, numero?, nome? }  (a cada mudança e a cada ~5 min)
//        POST /api/integracao/whatsapp/recebida  { telefone | jid, nome?, texto, id? }  → { acao, saida: [...] } envie já
//        GET  /api/integracao/whatsapp/saida                                            → mensagens para enviar (lembretes etc.)
//        POST /api/integracao/whatsapp/saida/:id { ok: true, wa_id? } | { ok: false, erro } (confirma o envio)
//   3. Mensagem que o painel pegou e não confirmou em 2 minutos volta para a fila.
// A chave dá acesso só a essas rotas e só ao escritório dela. Fica guardada como SHA-256; dá para revogar.
import crypto from 'node:crypto';
import { banco, comConta, linha, linhas, query } from './db.js';
import { falha, texto } from './http.js';
import { jidDoTelefone, numeroDoJid, soDigitos } from './whatsapp.js';
import { receber } from './atendimento.js';

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const REENTREGA_MS = 2 * 60000;

// ---------- chaves (o responsável administra, com login) ----------
export async function rotasIntegracoes(req, caminho, corpo, u) {
  if (!caminho.startsWith('/api/integracoes')) return null;
  if (u.papel !== 'dono') falha(403, 'Só o responsável pelo escritório administra as integrações.');
  let r;
  if (caminho === '/api/integracoes' && req.method === 'GET') {
    const lista = await linhas(`SELECT id, nome, fim, criado_em, ultimo_uso, revogada_em FROM integracoes WHERE conta_id = $1 ORDER BY id DESC`, [u.conta_id]);
    return [200, { integracoes: lista.map((i) => ({ ...i, chave: `rito_${i.id}_••••${i.fim}` })) }];
  }
  if (caminho === '/api/integracoes' && req.method === 'POST') {
    const nome = texto(corpo.nome, { campo: 'o nome', max: 80 }) || 'Painel do escritório';
    const ativas = Number((await linha('SELECT count(*) AS n FROM integracoes WHERE conta_id = $1 AND revogada_em IS NULL', [u.conta_id])).n);
    if (ativas >= 5) falha(409, 'Limite de 5 chaves ativas. Revogue uma antes.');
    const segredo = crypto.randomBytes(32).toString('base64url');
    const nova = await linha(`INSERT INTO integracoes (conta_id, nome, hash, fim, criado_por) VALUES ($1, $2, $3, $4, $5) RETURNING id, nome, criado_em`,
      [u.conta_id, nome, sha(segredo), segredo.slice(-4), u.id]);
    // a chave inteira só aparece agora: o banco guarda o hash
    return [201, { integracao: nova, chave: `rito_${nova.id}_${segredo}`, aviso: 'Copie agora: a chave não aparece de novo.' }];
  }
  if ((r = caminho.match(/^\/api\/integracoes\/(\d+)$/)) && req.method === 'DELETE') {
    const n = (await query(`UPDATE integracoes SET revogada_em = now() WHERE id = $1 AND conta_id = $2 AND revogada_em IS NULL`, [Number(r[1]), u.conta_id])).rowCount;
    if (!n) falha(404, 'Chave não encontrada (ou já revogada).');
    return [200, { ok: true }];
  }
  return null;
}

// confere a chave do cabeçalho; devolve o escritório
async function contaDaChave(req) {
  const m = String(req.headers.authorization || '').match(/^Bearer rito_(\d+)_([A-Za-z0-9_-]{20,100})$/);
  if (!m) return null;
  const i = (await banco().query(`SELECT i.id, i.conta_id, i.hash FROM integracoes i JOIN contas c ON c.id = i.conta_id
    WHERE i.id = $1 AND i.revogada_em IS NULL AND c.ativo`, [Number(m[1])])).rows[0];
  if (!i) return null;
  const a = Buffer.from(sha(m[2]), 'hex'), b = Buffer.from(i.hash, 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  banco().query('UPDATE integracoes SET ultimo_uso = now() WHERE id = $1', [i.id]).catch(() => {});
  return i.conta_id;
}

const apresentarSaida = (s) => ({ id: s.id, jid: s.jid, telefone: numeroDoJid(s.jid), texto: s.texto, criado_em: s.criado_em });

// a saída falhou de vez: a mensagem na conversa e o lembrete da fila (marcado "enviada" quando entrou na saída) deixam
// de parecer enviados (a caixa de entrada mostra o erro; o "1/2" do cliente não responde a lembrete que não chegou)
async function propagarErro(mensagemIds, erro) {
  const ids = mensagemIds.filter(Boolean);
  if (!ids.length) return;
  await query('UPDATE wa_mensagens SET erro = $2 WHERE id = ANY($1::int[]) AND erro IS NULL', [ids, erro]);
  await query(`UPDATE wa_fila SET situacao = 'erro', erro = $2, enviada_em = NULL WHERE mensagem_id = ANY($1::int[]) AND situacao = 'enviada'`, [ids, erro]);
}

// pega da fila o que está para enviar (e marca como entregue ao painel; volta se não confirmar em 2 min)
async function pegarSaida(limite, desdeId = null) {
  // sem confirmação depois de 5 entregas ou 12 h na fila: desiste (o cliente não recebe a mesma mensagem para sempre,
  // nem um lembrete de "hoje às 14h" dias depois)
  const vencidas = await linhas(`UPDATE wa_saida SET situacao = 'erro', erro = 'Sem confirmação do painel.'
    WHERE situacao = 'pendente' AND (tentativas >= 5 OR criado_em < now() - interval '12 hours') RETURNING mensagem_id`);
  await propagarErro(vencidas.map((v) => v.mensagem_id), 'Sem confirmação do painel.');
  return linhas(`UPDATE wa_saida SET entregue_em = now(), tentativas = tentativas + 1 WHERE id IN (
      SELECT id FROM wa_saida WHERE situacao = 'pendente' AND (entregue_em IS NULL OR entregue_em < now() - make_interval(secs => $2))
        AND ($3::int IS NULL OR id > $3) ORDER BY id LIMIT $1 FOR UPDATE SKIP LOCKED)
    RETURNING *`, [limite, REENTREGA_MS / 1000, desdeId]).then((l) => l.sort((x, y) => x.id - y.id));
}

// ---------- rotas que o painel chama (chave no cabeçalho, sem login) ----------
export async function rotasIntegracao(req, caminho, corpo) {
  if (!caminho.startsWith('/api/integracao/')) return null;
  const contaId = await contaDaChave(req);
  if (!contaId) falha(401, 'Chave de integração inválida ou revogada.');
  const m = req.method;
  let r;
  return comConta(contaId, async () => {
    if (caminho === '/api/integracao/whatsapp/conexao' && m === 'POST') {
      const situacao = ['conectado', 'desconectado'].includes(corpo.situacao) ? corpo.situacao : falha(400, 'situacao: conectado ou desconectado.');
      const numero = soDigitos(corpo.numero).slice(0, 15) || null;
      await query(`INSERT INTO wa_conexoes (provedor, situacao, numero, nome, conectado_em) VALUES ('painel', $1, $2, $3, CASE WHEN $1 = 'conectado' THEN now() END)
        ON CONFLICT (conta_id) DO UPDATE SET provedor = 'painel', situacao = EXCLUDED.situacao, numero = COALESCE(EXCLUDED.numero, wa_conexoes.numero),
          nome = COALESCE(EXCLUDED.nome, wa_conexoes.nome), ultimo_erro = NULL, atualizado_em = now(),
          conectado_em = CASE WHEN EXCLUDED.situacao = 'conectado' AND wa_conexoes.situacao <> 'conectado' THEN now() ELSE wa_conexoes.conectado_em END`,
      [situacao, numero, texto(corpo.nome, { campo: 'o nome', max: 100 })]);
      return [200, { ok: true }];
    }
    if (caminho === '/api/integracao/whatsapp/recebida' && m === 'POST') {
      const jid = corpo.jid ? String(corpo.jid).slice(0, 120) : jidDoTelefone(corpo.telefone);
      if (!jid || !/@(s\.whatsapp\.net|lid)$/.test(jid)) falha(400, 'Informe telefone (DDD + número) ou jid de conversa individual.');
      const t = texto(corpo.texto, { campo: 'o texto', max: 4000, obrigatorio: true });
      const antes = Number((await linha('SELECT coalesce(max(id), 0) AS m FROM wa_saida')).m);
      const res = await receber(contaId, { jid, numero: numeroDoJid(jid), nome: texto(corpo.nome, { campo: 'o nome', max: 100 }), texto: t,
        waId: corpo.id ? String(corpo.id).slice(0, 120) : null });
      // as respostas geradas por esta mensagem vão direto na resposta (o painel envia na hora)
      const saida = res.duplicada ? [] : await pegarSaida(10, antes);
      return [200, { acao: res.acao || (res.duplicada ? 'duplicada' : null), saida: saida.map(apresentarSaida) }];
    }
    if (caminho === '/api/integracao/whatsapp/saida' && m === 'GET') {
      return [200, { saida: (await pegarSaida(20)).map(apresentarSaida) }];
    }
    if ((r = caminho.match(/^\/api\/integracao\/whatsapp\/saida\/(\d+)$/)) && m === 'POST') {
      const ok = corpo.ok === true;
      const s = await linha(`UPDATE wa_saida SET situacao = $2, enviada_em = CASE WHEN $3 THEN now() END, wa_id = $4, erro = $5
        WHERE id = $1 AND situacao = 'pendente' RETURNING *`,
      [Number(r[1]), ok ? 'enviada' : (corpo.definitivo === false ? 'pendente' : 'erro'), ok, ok && corpo.wa_id ? String(corpo.wa_id).slice(0, 120) : null,
        ok ? null : texto(corpo.erro, { campo: 'o erro', max: 300 }) || 'Falha no envio pelo painel.']);
      if (!s) falha(404, 'Mensagem não encontrada na fila (ou já confirmada).');
      if (s.mensagem_id) await query('UPDATE wa_mensagens SET wa_id = COALESCE($2, wa_id), erro = $3 WHERE id = $1', [s.mensagem_id, s.wa_id, s.erro]);
      if (s.situacao === 'erro') await propagarErro([s.mensagem_id], s.erro);
      return [200, { ok: true, situacao: s.situacao }];
    }
    return null;
  });
}

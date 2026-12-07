// Atendimento pelo WhatsApp: o que fazer com cada mensagem que chega.
//
// Regras (Provimento OAB 205/2021, Código de Ética e LGPD):
//   • Número que não é de cliente → vira LEAD (aparece no Radar) e recebe só uma mensagem fixa, sem IA, no máximo
//     1 vez a cada 24 h. A IA nunca conversa com quem não é cliente.
//   • Cliente → menu de secretária: 1 andamento do processo (só os processos liberados: a configuração do escritório
//     diz se TODOS os clientes podem consultar, NENHUM, ou só ALGUNS, que o advogado libera processo por processo),
//     2 falar com a equipe, 3 próximos compromissos. Qualquer outra pergunta (dúvida jurídica, valores, chances) vai
//     para a equipe, que vê no Radar.
//   • Lembretes de agenda (src/secretaria.js) só para quem autorizou (clientes.whatsapp_autorizado); 1/2/SAIR
//     respondem ao lembrete.
//   • Processo em segredo de justiça → nada de detalhe pelo WhatsApp; vai para a equipe.
//   • A equipe assumiu a conversa (ia_pausada) → o assistente fica quieto até alguém religar. A equipe respondeu
//     → o assistente fica quieto por algumas horas (pausa_horas).
//   • Fora do expediente, quem escreve fica sabendo o horário de atendimento.
import { comConta, linha, linhas, query } from './db.js';
import { enviarTexto, jidDoTelefone, soDigitos, status as statusWhatsapp } from './whatsapp.js';
import { lerConfig, tratarRespostaLembrete, processosConsultaveis, agendaDoCliente, foraDoExpediente, expedienteTexto, preencher, definirEnvio } from './secretaria.js';
import { resumoParaCliente, RODAPE } from './resumo.js';

const semAcento = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

// O que o cliente quer. Palavras simples: não precisa de IA para isso (e não erra de forma criativa).
export function entenderPedido(texto) {
  const t = semAcento(texto).replace(/[^\w\s]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t) return 'outro';
  if (/^(2|atendente|advogad[oa]|humano|pessoa)$/.test(t) || /\b(falar com|quero falar|chama[r]? (o|a|um|uma)|atendente|advogad[oa])\b/.test(t)) return 'atendente';
  if (/^(3|agenda|compromisso|compromissos|audiencia|horario)$/.test(t)
    || /\b(minha audiencia|meu atendimento|meus compromissos|proximo compromisso|quando e (a|minha|o)|horario marcado|minha agenda)\b/.test(t)) return 'agenda';
  if (/^(1|resumo|processo|processos|andamento|status|novidade|novidades)$/.test(t)
    || /\b(meu processo|meus processos|andamento|como (esta|ta|anda)|alguma novidade|novidades?|resum[oa]|situacao do)\b/.test(t)) return 'processo';
  if (/^(oi|ola|bom dia|boa tarde|boa noite|menu|inicio|ajuda|opa|e ai|eai)( .*)?$/.test(t) && t.split(' ').length <= 4) return 'menu';
  return 'outro';
}

// Chave para comparar telefones do Brasil: DDD + 8 últimos dígitos (resolve o 9º dígito e o +55).
export function chaveTelefone(tel) {
  let d = soDigitos(tel);
  if ((d.length === 12 || d.length === 13) && d.startsWith('55')) d = d.slice(2);
  if (d.length !== 10 && d.length !== 11) return null;
  return `${d.slice(0, 2)}${d.slice(-8)}`;
}

async function acharCliente(numero) {
  const chave = chaveTelefone(numero);
  if (!chave) return null;
  const candidatos = await linhas(`SELECT id, telefone FROM clientes WHERE ativo AND telefone IS NOT NULL
    AND right(regexp_replace(telefone, '\\D', '', 'g'), 8) = $1 ORDER BY id`, [chave.slice(2)]);
  return candidatos.find((c) => chaveTelefone(c.telefone) === chave) || null;
}

const nomeEscritorio = async () => (await linha('SELECT nome FROM contas WHERE id = conta_atual()'))?.nome || 'escritório';
const primeiroNome = (n) => String(n || '').trim().split(/\s+/)[0] || '';

// Grava e envia uma mensagem do escritório. autor: ia | modelo | equipe | sistema
export async function responder(contaId, conversa, texto, { autor, usuarioId = null } = {}) {
  const m = await linha(`INSERT INTO wa_mensagens (conversa_id, direcao, autor, usuario_id, texto) VALUES ($1, 'saida', $2, $3, $4) RETURNING *`,
    [conversa.id, autor, usuarioId, texto]);
  try {
    const r = await enviarTexto(contaId, conversa.jid, texto, { mensagemId: m.id });
    if (r.wa_id) await query('UPDATE wa_mensagens SET wa_id = $2 WHERE id = $1', [m.id, r.wa_id]);
  } catch (e) {
    await query('UPDATE wa_mensagens SET erro = $2 WHERE id = $1', [m.id, e.message]);
    m.erro = e.message;
  }
  await query('UPDATE wa_conversas SET ultima_saida_em = now() WHERE id = $1', [conversa.id]);
  return m;
}

const paraEquipe = (conversaId, pausar = false) => query(`UPDATE wa_conversas SET aguardando_equipe_desde = COALESCE(aguardando_equipe_desde, now())
  ${pausar ? ', ia_pausada = true' : ''} WHERE id = $1`, [conversaId]);

// Ponto de entrada: mensagem recebida (do WhatsApp real ou do simulador). Roda fora de requisição: usa comConta.
export async function receber(contaId, { jid, numero = null, nome = null, texto, waId = null }, { fetchFn } = {}) {
  return comConta(contaId, async () => {
    if (waId && await linha('SELECT 1 FROM wa_mensagens WHERE wa_id = $1', [waId])) return { duplicada: true };
    let conv = await linha(`INSERT INTO wa_conversas (jid, numero, nome, ultima_entrada_em) VALUES ($1, $2, $3, now())
      ON CONFLICT (conta_id, jid) DO UPDATE SET numero = COALESCE(EXCLUDED.numero, wa_conversas.numero),
        nome = COALESCE(EXCLUDED.nome, wa_conversas.nome), ultima_entrada_em = now()
      RETURNING *`, [jid, numero, nome]);
    if (!conv.cliente_id && conv.numero) {
      const c = await acharCliente(conv.numero);
      if (c) conv = await linha('UPDATE wa_conversas SET cliente_id = $2 WHERE id = $1 RETURNING *', [conv.id, c.id]);
    }
    await query(`INSERT INTO wa_mensagens (conversa_id, direcao, autor, texto, wa_id) VALUES ($1, 'entrada', 'contato', $2, $3)`, [conv.id, texto, waId]);

    const cliente = conv.cliente_id ? await linha('SELECT id, nome, whatsapp_autorizado FROM clientes WHERE id = $1 AND ativo', [conv.cliente_id]) : null;
    const cfg = await lerConfig();
    if (!cliente) return { acao: 'lead', ...(await atenderDesconhecido(contaId, conv, texto, cfg)) };

    // resposta a lembrete (1 confirma, 2 remarca, SAIR) vale sempre, até com a equipe na conversa
    const lembrete = await tratarRespostaLembrete(cliente, texto);
    if (lembrete) {
      if (lembrete.paraEquipe) await paraEquipe(conv.id);
      return { acao: lembrete.acao, compromisso_id: lembrete.compromisso_id, resposta: await responder(contaId, conv, lembrete.texto, { autor: 'sistema' }) };
    }

    const conexao = await linha('SELECT ia_ligada FROM wa_conexoes');
    const pausado = conv.ia_pausada || (conv.pausado_ate && new Date(conv.pausado_ate) > new Date());
    if (pausado || conexao?.ia_ligada === false) {
      await paraEquipe(conv.id);
      return { acao: 'equipe', motivo: conv.ia_pausada ? 'equipe assumiu a conversa' : pausado ? 'a equipe respondeu há pouco' : 'assistente desligado' };
    }

    const pedido = entenderPedido(texto);
    const nomeCli = primeiroNome(cliente.nome);
    const fora = foraDoExpediente(cfg) ? `\n\n${preencher(cfg.modelos.fora_expediente, { expediente: expedienteTexto(cfg) })}` : '';
    const consultaveis = await processosConsultaveis(cliente.id, cfg);
    if (pedido === 'atendente') {
      await paraEquipe(conv.id, true);
      return { acao: 'atendente', resposta: await responder(contaId, conv, `Certo${nomeCli ? `, ${nomeCli}` : ''}! Avisei a equipe, que vai responder por aqui assim que possível.${fora}`, { autor: 'sistema' }) };
    }
    if (pedido === 'menu') {
      const opcoes = [consultaveis.length && '1 - Andamento do seu processo', '2 - Falar com a equipe', '3 - Seus próximos compromissos'].filter(Boolean);
      return { acao: 'menu', resposta: await responder(contaId, conv, `Olá${nomeCli ? `, ${nomeCli}` : ''}! Aqui é a secretaria virtual do ${await nomeEscritorio()}.\nPosso ajudar com:\n${opcoes.join('\n')}\nResponda com o número.${fora}`, { autor: 'sistema' }) };
    }
    if (pedido === 'agenda') return { acao: 'agenda', resposta: await responder(contaId, conv, await agendaDoCliente(cliente.id), { autor: 'sistema' }) };
    if (pedido === 'processo') {
      if (!consultaveis.length) {
        await paraEquipe(conv.id);
        return { acao: 'equipe', motivo: 'consulta não liberada', resposta: await responder(contaId, conv, `A consulta do andamento por aqui não está liberada para o seu cadastro. Avisei a equipe, que vai responder por aqui.${fora}`, { autor: 'sistema' }) };
      }
      return { acao: 'resumo', ...(await enviarResumos(contaId, conv, cliente, consultaveis, { fetchFn })) };
    }

    // pergunta livre: a secretaria não responde dúvida jurídica
    await paraEquipe(conv.id);
    return { acao: 'equipe', resposta: await responder(contaId, conv, `Recebi sua mensagem e passei para a equipe, que vai responder por aqui.${consultaveis.length ? ' Se quiser o resumo do andamento do seu processo, responda 1.' : ''}${fora}`, { autor: 'sistema' }) };
  });
}

async function enviarResumos(contaId, conv, cliente, processos, { fetchFn } = {}) {
  const partes = [];
  let fonte = 'modelo';
  let sigilo = false;
  for (const p of processos) {
    const r = await resumoParaCliente(p.id, { primeiroNome: primeiroNome(cliente.nome), fetchFn });
    if (!r) continue;
    partes.push(r.texto);
    if (r.fonte === 'ia') fonte = 'ia';
    if (r.sigilo) sigilo = true;
  }
  if (sigilo) await paraEquipe(conv.id);
  const texto = `${partes.join('\n\n')}\n\n${RODAPE}`;
  return { fonte, resposta: await responder(contaId, conv, texto, { autor: fonte }) };
}

const AVISO_LEAD = (escritorio) => `Olá! Recebemos sua mensagem no ${escritorio}. Uma pessoa da equipe vai responder por aqui assim que possível.`;

async function atenderDesconhecido(contaId, conv, texto, cfg) {
  if (conv.lead_id) {
    await query(`UPDATE leads SET ultima_entrada_em = now(), mensagem = $2,
      situacao = CASE WHEN situacao = 'arquivado' THEN 'novo' ELSE situacao END WHERE id = $1`, [conv.lead_id, texto.slice(0, 5000)]);
  } else {
    const lead = await linha(`INSERT INTO leads (nome, telefone, mensagem, origem, wa_contato_id) VALUES ($1, $2, $3, 'whatsapp', $4) RETURNING id`,
      [conv.nome, conv.numero, texto.slice(0, 5000), conv.id]);
    await query('UPDATE wa_conversas SET lead_id = $2 WHERE id = $1', [conv.id, lead.id]);
    conv.lead_id = lead.id;
  }
  // mensagem fixa, no máximo 1 vez por dia
  if (conv.aviso_lead_em && Date.now() - new Date(conv.aviso_lead_em).getTime() < 24 * 3600000) return { lead_id: conv.lead_id };
  await query('UPDATE wa_conversas SET aviso_lead_em = now() WHERE id = $1', [conv.id]);
  const fora = foraDoExpediente(cfg) ? ` ${preencher(cfg.modelos.fora_expediente, { expediente: expedienteTexto(cfg) })}` : '';
  return { lead_id: conv.lead_id, resposta: await responder(contaId, conv, AVISO_LEAD(await nomeEscritorio()) + fora, { autor: 'sistema' }) };
}

// Equipe responde pelo painel: tira do Radar e marca o lead como respondido.
export async function respostaDaEquipe(contaId, conversaId, texto, usuarioId) {
  const conv = await linha('SELECT * FROM wa_conversas WHERE id = $1', [conversaId]);
  if (!conv) return null;
  const m = await responder(contaId, conv, texto, { autor: 'equipe', usuarioId });
  if (!m.erro) {
    const { pausa_horas: horas } = await lerConfig();
    await query(`UPDATE wa_conversas SET aguardando_equipe_desde = NULL, pausado_ate = now() + make_interval(hours => $2) WHERE id = $1`, [conv.id, horas]);
    if (conv.lead_id) await query(`UPDATE leads SET ultima_resposta_em = now(), situacao = CASE WHEN situacao = 'novo' THEN 'em_atendimento' ELSE situacao END WHERE id = $1`, [conv.lead_id]);
  }
  return m;
}

// Conversa do cliente (para o escritório mandar o resumo por iniciativa própria).
export async function conversaDoCliente(cliente) {
  const jid = jidDoTelefone(cliente.telefone);
  if (!jid) return null;
  return linha(`INSERT INTO wa_conversas (jid, numero, nome, cliente_id) VALUES ($1, $2, $3, $4)
    ON CONFLICT (conta_id, jid) DO UPDATE SET cliente_id = COALESCE(wa_conversas.cliente_id, EXCLUDED.cliente_id)
    RETURNING *`, [jid, jid.split('@')[0], cliente.nome, cliente.id]);
}

// a fila de lembretes (src/secretaria.js) envia por aqui: a mensagem aparece na conversa do cliente
definirEnvio(async (contaId, item) => {
  if (!(await statusWhatsapp(contaId)).conectado) return { erro: 'WhatsApp desconectado', desconectado: true };
  const conv = await linha(`INSERT INTO wa_conversas (jid, numero, cliente_id) VALUES ($1, $2, $3)
    ON CONFLICT (conta_id, jid) DO UPDATE SET cliente_id = COALESCE(wa_conversas.cliente_id, EXCLUDED.cliente_id) RETURNING *`,
  [item.jid, item.jid.split('@')[0], item.cliente_id]);
  const m = await responder(contaId, conv, item.texto, { autor: 'sistema' });
  return { mensagem_id: m.id, erro: m.erro || null };
});

// Atendimento pelo WhatsApp: o que fazer com cada mensagem que chega.
//
// Regras (Provimento OAB 205/2021, Código de Ética e LGPD):
//   • Número que não é de cliente → vira LEAD (aparece no Radar) e recebe só uma mensagem fixa, sem IA, no máximo
//     1 vez a cada 24 h. Exceção: o assistente de atendimento (src/triagem.js, quando o escritório liga; o
//     escritório pode desligar) — ele acolhe, faz a triagem sem falar de preço nem opinar sobre o caso e marca a reunião; a equipe
//     assume quando quiser (e sempre nos casos urgentes).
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
import { comConta, linha, linhas, query, transacao } from './db.js';
import { enviarTexto, enviarMidia, jidDoTelefone, soDigitos, status as statusWhatsapp } from './whatsapp.js';
import { gravarArquivo } from './wa-midia.js';
import { lerConfig, tratarRespostaLembrete, processosConsultaveis, agendaDoCliente, foraDoExpediente, expedienteTexto, preencher, definirEnvio } from './secretaria.js';
import { resumoParaCliente, RODAPE } from './resumo.js';
import { ehJuridico, veTodosProcessos } from './auth.js';
import { atenderNovoContato, iaDoAssistente } from './triagem.js';

// ---------- o que cada pessoa da equipe lê na conversa ----------
// Resumo de processo enviado ao cliente (pela IA/modelo, ou pelo advogado na tela do processo: resumo_processo) só para
// quem é jurídico E vê todos os processos. Secretaria e quem vê só processos selecionados veem que saiu, sem o texto.
export const podeLerResumo = (u) => ehJuridico(u) && veTodosProcessos(u);
const ehResumo = (autor, resumo) => ['ia', 'modelo'].includes(autor) || resumo === true;
export const apresentarMensagem = (m, u) => (podeLerResumo(u) || m.direcao === 'entrada' || !ehResumo(m.autor, m.resumo_processo)
  ? m : { ...m, texto: '[resumo do processo enviado ao cliente]' });
// última mensagem na lista de conversas (ultimo_autor + ultimo_resumo vêm da consulta)
export const ultimaMensagemVisivel = (c, u) => (podeLerResumo(u) || !ehResumo(c.ultimo_autor, c.ultimo_resumo) ? c.ultima_mensagem : '[resumo do processo]');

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
  const iguais = candidatos.filter((c) => chaveTelefone(c.telefone) === chave);
  // dois clientes com o mesmo telefone: não adivinha (a conversa vai para a equipe como contato novo)
  return iguais.length === 1 ? iguais[0] : null;
}

const nomeEscritorio = async () => (await linha('SELECT nome FROM contas WHERE id = conta_atual()'))?.nome || 'escritório';
const primeiroNome = (n) => String(n || '').trim().split(/\s+/)[0] || '';

// id do WhatsApp na mensagem já enviada. Se o provedor repetir um id (único por escritório), a mensagem saiu do mesmo
// jeito: fica sem o id em vez de virar "erro de envio". Devolve true se gravou.
async function gravarWaId(mensagemId, waId) {
  try {
    // transacao(): dentro de outra transação vira SAVEPOINT (a falha aqui não estraga a de fora, ex.: fila da secretaria)
    await transacao(() => query('UPDATE wa_mensagens SET wa_id = $2 WHERE id = $1', [mensagemId, waId]));
    return true;
  } catch (e) {
    if (e.code === '23505') return false;
    throw e;
  }
}

// Grava e envia uma mensagem do escritório. autor: ia | modelo | equipe | sistema. resumoProcesso: conteúdo de processo
// (a caixa de entrada mascara para quem não lê processo)
export async function responder(contaId, conversa, texto, { autor, usuarioId = null, resumoProcesso = false } = {}) {
  const m = await linha(`INSERT INTO wa_mensagens (conversa_id, direcao, autor, usuario_id, texto, resumo_processo) VALUES ($1, 'saida', $2, $3, $4, $5) RETURNING *`,
    [conversa.id, autor, usuarioId, texto, resumoProcesso]);
  try {
    const r = await enviarTexto(contaId, conversa.jid, texto, { mensagemId: m.id, numeroId: conversa.numero_id ?? null });
    if (r.wa_id && await gravarWaId(m.id, r.wa_id)) m.wa_id = r.wa_id;
  } catch (e) {
    await query('UPDATE wa_mensagens SET erro = $2 WHERE id = $1', [m.id, e.message]);
    m.erro = e.message;
  }
  await query('UPDATE wa_conversas SET ultima_saida_em = now() WHERE id = $1', [conversa.id]);
  return m;
}

const paraEquipe = (conversaId, pausar = false) => query(`UPDATE wa_conversas SET aguardando_equipe_desde = COALESCE(aguardando_equipe_desde, now())
  ${pausar ? ', ia_pausada = true' : ''} WHERE id = $1`, [conversaId]);

// ---------- setores da caixa de entrada (tela de Atendimento) ----------
export const SETORES_PADRAO = [
  { nome: 'Recepção', cor: '#4f46e5', descricao: 'Triagem inicial, novos contatos e agendamentos', ordem: 1 },
  { nome: 'Cível & Família', cor: '#0d9488', descricao: 'Ações cíveis, contratos, pensão e inventário', ordem: 2 },
  { nome: 'Trabalhista', cor: '#d97706', descricao: 'Reclamações trabalhistas, acordos e audiências', ordem: 3 },
  { nome: 'Financeiro', cor: '#db2777', descricao: 'Honorários, boletos, faturas e comprovantes', ordem: 4 },
];
// cria os setores padrão na primeira vez (dentro de comConta)
export async function garantirSetoresPadrao() {
  if (await linha('SELECT 1 FROM wa_setores LIMIT 1')) return;
  for (const x of SETORES_PADRAO) {
    await query('INSERT INTO wa_setores (nome, cor, descricao, ordem) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING', [x.nome, x.cor, x.descricao, x.ordem]);
  }
}
// sugestão de setor pelas palavras da mensagem (a equipe pode transferir depois)
export function classificarSetorPorTexto(txt, setores) {
  const t = String(txt || '').toLowerCase();
  const achar = (re) => setores.find((x) => re.test(x.nome.toLowerCase()));
  if (/(trabalh|clt|rescis|fgts|demiss|hora extra)/.test(t)) return achar(/trabalh/) || null;
  if (/(boleto|pix|pagar|pagamento|honor[áa]rio|fatura|parcela|quanto custa)/.test(t)) return achar(/financ/) || null;
  if (/(pens[ãa]o|div[óo]rcio|guarda|invent[áa]rio|contrato|processo|andamento|despacho|juiz)/.test(t)) return achar(/c[íi]vel|fam[íi]lia/) || null;
  return achar(/recep/) || setores[0] || null;
}

// Respostas automáticas por conversa e por hora: mensagem forjada ou em laço não vira enxurrada para o cliente nem gasta
// a IA. Resumo (IA/modelo) tem o teto menor; o teto geral conta também os textos fixos (menu, agenda, lembretes).
const limiteResumosHora = () => Math.max(1, Number(process.env.WA_RESUMOS_HORA) || 6);
const limiteAutomaticasHora = () => Math.max(1, Number(process.env.WA_RESPOSTAS_AUTO_HORA) || 30);
const automaticasNaHora = (conversaId) => linha(`SELECT count(*) FILTER (WHERE autor IN ('ia', 'modelo'))::int AS resumos, count(*)::int AS todas
  FROM wa_mensagens WHERE conversa_id = $1 AND direcao = 'saida' AND autor IN ('ia', 'modelo', 'sistema') AND criado_em > now() - interval '1 hour'`, [conversaId]);

// Ponto de entrada: mensagem recebida (do WhatsApp real ou do simulador). Roda fora de requisição: usa comConta.
// numeroId: por qual número do escritório chegou (src/wa-numeros.js); null = o número principal (Conexões)
export async function receber(contaId, { jid, numero = null, nome = null, texto, waId = null, canal = 'whatsapp' }, { fetchFn, numeroId = null } = {}) {
  return comConta(contaId, async () => {
    if (waId && await linha('SELECT 1 FROM wa_mensagens WHERE wa_id = $1', [waId])) return { duplicada: true };
    // Registro numa transação: o upsert trava a linha da conversa até o COMMIT, então duas primeiras mensagens
    // simultâneas do mesmo número entram uma depois da outra (antes, cada uma criava o seu lead). O envio da resposta
    // fica fora (rede lenta não segura a trava).
    const reg = await transacao(async () => {
      // a conversa fica no número pelo qual o contato escreveu por último (a resposta sai por ele)
      let conv = await linha(`INSERT INTO wa_conversas (jid, numero, nome, ultima_entrada_em, canal, numero_id) VALUES ($1, $2, $3, now(), $4, $5)
        ON CONFLICT (conta_id, jid) DO UPDATE SET numero = COALESCE(EXCLUDED.numero, wa_conversas.numero),
          nome = COALESCE(EXCLUDED.nome, wa_conversas.nome), ultima_entrada_em = now(),
          numero_id = CASE WHEN EXCLUDED.canal = 'whatsapp' THEN EXCLUDED.numero_id ELSE wa_conversas.numero_id END
        RETURNING *`, [jid, numero, nome, canal === 'instagram' ? 'instagram' : 'whatsapp', numeroId]);
      // a mesma mensagem chegando em paralelo (provedor reenviando): a segunda vê a primeira só depois da trava
      if (waId && await linha('SELECT 1 FROM wa_mensagens WHERE wa_id = $1', [waId])) return null;
      // vínculo conferido a cada mensagem: se o telefone do cliente mudou (ou estava errado), a conversa se desliga dele
      if (conv.cliente_id) {
        const atual = await linha('SELECT telefone FROM clientes WHERE id = $1 AND ativo', [conv.cliente_id]);
        if (!atual || !conv.numero || chaveTelefone(atual.telefone) !== chaveTelefone(conv.numero)) {
          conv = await linha('UPDATE wa_conversas SET cliente_id = NULL WHERE id = $1 RETURNING *', [conv.id]);
        }
      }
      if (!conv.cliente_id && conv.numero) {
        const c = await acharCliente(conv.numero);
        if (c) conv = await linha('UPDATE wa_conversas SET cliente_id = $2 WHERE id = $1 RETURNING *', [conv.id, c.id]);
      }
      await query(`INSERT INTO wa_mensagens (conversa_id, direcao, autor, texto, wa_id) VALUES ($1, 'entrada', 'contato', $2, $3)`, [conv.id, texto, waId]);
      // caixa de entrada: conta como não lida, reabre se estava resolvida e, sem setor, recebe a sugestão da triagem
      let setorId = conv.setor_id;
      // número de uma equipe só: a conversa nova já entra nela
      // número de várias equipes: a triagem escolhe só entre as equipes dele
      if (!setorId && numeroId) {
        const doNumero = await linhas(`SELECT s.id, s.nome FROM wa_numero_setores ns JOIN wa_setores s ON s.id = ns.setor_id
          WHERE ns.numero_id = $1 AND s.ativo ORDER BY s.ordem, s.id`, [numeroId]);
        setorId = doNumero.length === 1 ? doNumero[0].id : doNumero.length ? classificarSetorPorTexto(texto, doNumero)?.id || null : null;
      }
      if (!setorId && !numeroId) {
        await garantirSetoresPadrao();
        setorId = classificarSetorPorTexto(texto, await linhas('SELECT id, nome FROM wa_setores WHERE ativo ORDER BY ordem, id'))?.id || null;
      }
      conv = await linha(`UPDATE wa_conversas SET nao_lidas = nao_lidas + 1, status = 'aberta', resolvida_em = NULL, setor_id = $2
        WHERE id = $1 RETURNING *`, [conv.id, setorId]);
      const cliente = conv.cliente_id ? await linha('SELECT id, nome, whatsapp_autorizado FROM clientes WHERE id = $1 AND ativo', [conv.cliente_id]) : null;
      const lead = cliente ? null : await registrarLead(conv, texto);
      return { conv, cliente, lead };
    });
    if (!reg) return { duplicada: true };
    const { conv, cliente } = reg;
    const cfg = await lerConfig();
    if (!cliente) {
      const triagem = await assistenteDeAtendimento(contaId, conv, texto, { fetchFn });
      if (triagem) return { lead_id: reg.lead.lead_id, ...triagem };
      if (!reg.lead.avisar) return { acao: 'lead', lead_id: reg.lead.lead_id };
      const fora = foraDoExpediente(cfg) ? ` ${preencher(cfg.modelos.fora_expediente, { expediente: expedienteTexto(cfg) })}` : '';
      return { acao: 'lead', lead_id: reg.lead.lead_id, resposta: await responder(contaId, conv, AVISO_LEAD(await nomeEscritorio()) + fora, { autor: 'sistema' }) };
    }

    const feitas = await automaticasNaHora(conv.id);
    if (feitas.todas >= limiteAutomaticasHora()) {
      await paraEquipe(conv.id);
      return { acao: 'equipe', motivo: 'limite de respostas automáticas por hora' };
    }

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
    if (pedido === 'agenda') return { acao: 'agenda', resposta: await responder(contaId, conv, await agendaDoCliente(cliente.id, cfg.fuso), { autor: 'sistema' }) };
    if (pedido === 'processo') {
      if (!consultaveis.length) {
        await paraEquipe(conv.id);
        return { acao: 'equipe', motivo: 'consulta não liberada', resposta: await responder(contaId, conv, `A consulta do andamento por aqui não está liberada para o seu cadastro. Avisei a equipe, que vai responder por aqui.${fora}`, { autor: 'sistema' }) };
      }
      // resumos demais na mesma hora: a equipe assume, sem mais uma mensagem automática
      if (feitas.resumos >= limiteResumosHora()) {
        await paraEquipe(conv.id);
        return { acao: 'equipe', motivo: 'limite de resumos automáticos por hora' };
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

// Assistente de atendimento (src/triagem.js), se o escritório ligou. null = desligado (segue a mensagem fixa).
// Fica quieto quando a equipe assumiu ou respondeu há pouco, e respeita o teto de respostas automáticas por hora.
async function assistenteDeAtendimento(contaId, conv, texto, { fetchFn } = {}) {
  const pausado = conv.ia_pausada || (conv.pausado_ate && new Date(conv.pausado_ate) > new Date());
  const desligado = (await linha('SELECT ia_ligada FROM wa_conexoes'))?.ia_ligada === false;
  // desligado por padrão: só atende quando o escritório ligou o assistente (dados.ativo = true)
  const ligado = (await linha("SELECT (dados->>'ativo')::boolean AS ativo FROM triagem_config"))?.ativo === true;
  if (!ligado) return null;
  if (pausado || desligado) {
    await query('UPDATE wa_conversas SET com_assistente = false WHERE id = $1', [conv.id]);
    await paraEquipe(conv.id);
    return { acao: 'equipe', motivo: conv.ia_pausada ? 'equipe assumiu a conversa' : pausado ? 'a equipe respondeu há pouco' : 'assistente desligado' };
  }
  if ((await automaticasNaHora(conv.id)).todas >= limiteAutomaticasHora()) {
    await paraEquipe(conv.id);
    return { acao: 'equipe', motivo: 'limite de respostas automáticas por hora' };
  }
  const ia = await iaDoAssistente({ nomes: [conv.nome].filter(Boolean), fetchFn }).catch(() => null);
  return atenderNovoContato(conv, texto, {
    escritorio: await nomeEscritorio(), ia,
    responder: (m) => responder(contaId, conv, m, { autor: 'sistema' }),
    paraEquipe,
  });
}

const AVISO_LEAD = (escritorio) => `Olá! Recebemos sua mensagem no ${escritorio}. Uma pessoa da equipe vai responder por aqui assim que possível.`;

// lead do número desconhecido (dentro da transação do receber, com a conversa travada). avisar: a mensagem fixa sai
// agora (no máximo 1 vez por dia; a marca é gravada aqui, então duas mensagens juntas não mandam dois avisos)
async function registrarLead(conv, texto) {
  if (conv.lead_id) {
    await query(`UPDATE leads SET ultima_entrada_em = now(), mensagem = $2,
      situacao = CASE WHEN situacao = 'arquivado' THEN 'novo' ELSE situacao END WHERE id = $1`, [conv.lead_id, texto.slice(0, 5000)]);
  } else {
    const lead = await linha(`INSERT INTO leads (nome, telefone, mensagem, origem, wa_contato_id) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [conv.nome, conv.numero, texto.slice(0, 5000), conv.canal === 'instagram' ? 'instagram' : 'whatsapp', conv.id]);
    await query('UPDATE wa_conversas SET lead_id = $2 WHERE id = $1', [conv.id, lead.id]);
    conv.lead_id = lead.id;
  }
  const avisar = !!(await linha(`UPDATE wa_conversas SET aviso_lead_em = now()
    WHERE id = $1 AND (aviso_lead_em IS NULL OR aviso_lead_em < now() - interval '24 hours') RETURNING id`, [conv.id]));
  return { lead_id: conv.lead_id, avisar };
}

// Equipe responde pelo painel: tira do Radar e marca o lead como respondido.
// um número para a equipe toda (como na GPI): o cliente vê quem respondeu ("*Ana:* ...")
async function assinar(texto, usuarioId) {
  const ligado = (await linha('SELECT assinar_equipe FROM wa_conexoes'))?.assinar_equipe !== false;
  // primeiro nome sem o tratamento ("Dra. Ana Souza" assina "Ana")
  const semTitulo = (n) => String(n || '').trim().replace(/^((dr|dra|sr|sra|srta)\.?\s+)+/i, '');
  const nome = ligado && usuarioId ? primeiroNome(semTitulo((await linha('SELECT nome FROM usuarios WHERE id = $1', [usuarioId]))?.nome)) : '';
  return nome && !texto.startsWith(`*${nome}:*`) ? `*${nome}:* ${texto}` : texto;
}

// Equipe manda mídia (áudio, imagem, vídeo, documento) já conferida por src/wa-midia.js. A legenda vai assinada; o áudio
// não tem legenda. Grava a mídia, a mensagem (texto = legenda ou o tipo) e depois de enviar faz o mesmo que o texto.
const ROTULO_MIDIA = { audio: '[áudio]', imagem: '[imagem]', video: '[vídeo]', documento: '[documento]' };
export async function respostaMidiaDaEquipe(contaId, conversaId, midia, usuarioId) {
  const conv = await linha('SELECT * FROM wa_conversas WHERE id = $1', [conversaId]);
  if (!conv) return null;
  const legenda = midia.tipo !== 'audio' && midia.legenda ? await assinar(midia.legenda, usuarioId) : null;
  const { sha256, caminho } = await gravarArquivo(contaId, midia.buf, midia.ext);
  const md = await linha(`INSERT INTO wa_midias (conversa_id, tipo, mime, nome, tamanho, sha256, caminho, voz, criado_por)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id, tipo, mime, nome, tamanho, voz`,
  [conv.id, midia.tipo, midia.mime, midia.nome, midia.buf.length, sha256, caminho, !!midia.voz, usuarioId]);
  const m = await linha(`INSERT INTO wa_mensagens (conversa_id, direcao, autor, usuario_id, texto, midia_id) VALUES ($1, 'saida', 'equipe', $2, $3, $4) RETURNING *`,
    [conv.id, usuarioId, legenda || (midia.tipo === 'documento' ? `${ROTULO_MIDIA.documento} ${midia.nome}` : ROTULO_MIDIA[midia.tipo]), md.id]);
  try {
    const r = await enviarMidia(contaId, conv.jid, { ...midia, legenda }, { numeroId: conv.numero_id ?? null });
    if (r.wa_id && await gravarWaId(m.id, r.wa_id)) m.wa_id = r.wa_id;
  } catch (e) {
    await query('UPDATE wa_mensagens SET erro = $2 WHERE id = $1', [m.id, e.message]);
    m.erro = e.message;
  }
  await query('UPDATE wa_conversas SET ultima_saida_em = now() WHERE id = $1', [conv.id]);
  if (!m.erro) await depoisDaEquipeResponder(conv, usuarioId);
  return { ...m, midia: md };
}

async function depoisDaEquipeResponder(conv, usuarioId) {
  const { pausa_horas: horas } = await lerConfig();
  // quem responde uma conversa sem responsável fica com ela
  await query(`UPDATE wa_conversas SET aguardando_equipe_desde = NULL, com_assistente = false, pausado_ate = now() + make_interval(hours => $2),
    responsavel_desde = CASE WHEN responsavel_id IS NULL AND $3::int IS NOT NULL THEN now() ELSE responsavel_desde END,
    responsavel_id = COALESCE(responsavel_id, $3::int) WHERE id = $1`, [conv.id, horas, usuarioId]);
  if (conv.lead_id) await query(`UPDATE leads SET ultima_resposta_em = now(), situacao = CASE WHEN situacao = 'novo' THEN 'em_atendimento' ELSE situacao END WHERE id = $1`, [conv.lead_id]);
}

export async function respostaDaEquipe(contaId, conversaId, texto, usuarioId) {
  const conv = await linha('SELECT * FROM wa_conversas WHERE id = $1', [conversaId]);
  if (!conv) return null;
  const assinado = await assinar(texto, usuarioId);
  const m = await responder(contaId, conv, assinado, { autor: 'equipe', usuarioId });
  if (!m.erro) {
    const { pausa_horas: horas } = await lerConfig();
    // quem responde uma conversa sem responsável fica com ela
    await query(`UPDATE wa_conversas SET aguardando_equipe_desde = NULL, com_assistente = false, pausado_ate = now() + make_interval(hours => $2),
      responsavel_desde = CASE WHEN responsavel_id IS NULL AND $3::int IS NOT NULL THEN now() ELSE responsavel_desde END,
      responsavel_id = COALESCE(responsavel_id, $3::int) WHERE id = $1`, [conv.id, horas, usuarioId]);
    if (conv.lead_id) await query(`UPDATE leads SET ultima_resposta_em = now(), situacao = CASE WHEN situacao = 'novo' THEN 'em_atendimento' ELSE situacao END WHERE id = $1`, [conv.lead_id]);
  }
  return m;
}

// Conversa do cliente (para o escritório mandar o resumo por iniciativa própria).
export async function conversaDoCliente(cliente) {
  const jid = jidDoTelefone(cliente.telefone);
  if (!jid) return null;
  const ligar = (await acharCliente(jid.split('@')[0]))?.id === cliente.id ? cliente.id : null; // telefone dividido: não liga
  return linha(`INSERT INTO wa_conversas (jid, numero, nome, cliente_id) VALUES ($1, $2, $3, $4)
    ON CONFLICT (conta_id, jid) DO UPDATE SET cliente_id = COALESCE(wa_conversas.cliente_id, EXCLUDED.cliente_id)
    RETURNING *`, [jid, jid.split('@')[0], cliente.nome, ligar]);
}

// a fila de lembretes (src/secretaria.js) envia por aqui: a mensagem aparece na conversa do cliente
definirEnvio(async (contaId, item) => {
  if (!(await statusWhatsapp(contaId)).conectado) return { erro: 'WhatsApp desconectado', desconectado: true };
  // só liga a conversa ao cliente se o telefone não for de outro cliente também (o mesmo cuidado do receber)
  const ligar = item.cliente_id && (await acharCliente(item.jid.split('@')[0]))?.id === item.cliente_id ? item.cliente_id : null;
  const conv = await linha(`INSERT INTO wa_conversas (jid, numero, cliente_id) VALUES ($1, $2, $3)
    ON CONFLICT (conta_id, jid) DO UPDATE SET cliente_id = COALESCE(wa_conversas.cliente_id, EXCLUDED.cliente_id) RETURNING *`,
  [item.jid, item.jid.split('@')[0], ligar]);
  // aviso de processo é "modelo": a caixa de entrada mascara para quem não lê resumo de processo
  const m = await responder(contaId, conv, item.texto, { autor: item.tipo === 'atualizacao' ? 'modelo' : 'sistema' });
  return { mensagem_id: m.id, erro: m.erro || null };
});

// Rotas do WhatsApp: conexão por QR code, conversas, simulador e resumo do processo para o cliente.
import { linha, linhas, query } from './db.js';
import { falha, texto, inteiro, booleano } from './http.js';
import { exigirAdvogado } from './auth.js';
import * as wa from './whatsapp.js';
import { receber, respostaDaEquipe, responder, conversaDoCliente, apresentarMensagem, ultimaMensagemVisivel } from './atendimento.js';
import { resumoParaCliente, RODAPE } from './resumo.js';
import { lerIa, apresentarIa, PROVEDORES, gerarTexto, SISTEMA_RESUMO, respostaConfiavel } from './ia.js';
import { cifrar, podeGuardarSegredos, CONTEXTO } from './segredos.js';
import { iniciarLogin, situacaoLogin, cancelarLogin, sairDaConta, modelosDaConta, contaChatgptLigada } from './chatgpt-conta.js';
import { statusConta as statusContaClaude, conectarConta as conectarContaClaude, sairDaContaClaude, contaClaudeLigada, MODELOS_CLAUDE_CONTA } from './claude-conta.js';

const exigirDono = (u) => { if (u.papel !== 'dono') falha(403, 'Só o responsável pelo escritório conecta ou desconecta o WhatsApp.'); };

// a secretaria atende as conversas, mas não lê o resumo de processo enviado ao cliente: apresentarMensagem (atendimento.js)

export async function rotasWhatsapp(req, caminho, corpo, u, params) {
  const m = req.method;
  if (!caminho.startsWith('/api/whatsapp') && !/^\/api\/processos\/\d+\/(resumo-cliente|avisar-cliente)$/.test(caminho)) return null;
  let r;

  // ---------- conexão (login por QR) ----------
  if (caminho === '/api/whatsapp' && m === 'GET') {
    const cfg = await linha('SELECT ia_ligada FROM wa_conexoes');
    const ia = await lerIa();
    return [200, { conexao: await wa.status(u.conta_id), assistente: { ligado: cfg?.ia_ligada !== false, ia: ia.provedor === 'nenhum' ? 'sem IA (texto-modelo)' : `${PROVEDORES[ia.provedor].nome} · ${ia.modelo}` } }];
  }

  // ---------- IA do assistente: Ollama, Claude API, ChatGPT API, Gemini API ou nenhuma ----------
  if (caminho === '/api/whatsapp/ia' && m === 'GET') {
    const provedores = Object.fromEntries(Object.entries(PROVEDORES).filter(([k]) =>
      (k !== 'chatgpt_conta' || contaChatgptLigada()) && (k !== 'claude_conta' || contaClaudeLigada(u.conta_id))));
    return [200, { ia: apresentarIa(await lerIa()), provedores, pode_guardar_chave: podeGuardarSegredos() }];
  }
  if (caminho === '/api/whatsapp/ia' && m === 'PATCH') {
    exigirDono(u);
    const salva = (await linha('SELECT ia FROM wa_conexoes'))?.ia || {};
    const novo = { ...salva };
    if (corpo.provedor !== undefined) {
      if (corpo.provedor === 'chatgpt_conta' && !contaChatgptLigada()) falha(403, 'O login com a conta do ChatGPT está desligado neste servidor.');
      if (corpo.provedor === 'claude_conta' && !contaClaudeLigada(u.conta_id)) falha(403, 'O login com a conta da Claude está desligado neste servidor.');
      if (!(corpo.provedor in PROVEDORES)) falha(400, `provedor inválido (use: ${Object.keys(PROVEDORES).join(', ')}).`);
      if (corpo.provedor !== salva.provedor) { delete novo.chave_cifrada; delete novo.chave_fim; delete novo.modelo; novo.aceite_nuvem = false; }
      novo.provedor = corpo.provedor;
    }
    if (corpo.modelo !== undefined) {
      const mo = texto(corpo.modelo, { campo: 'modelo', max: 80 });
      if (mo && !/^[\w.:/-]+$/.test(mo)) falha(400, 'Nome de modelo inválido.');
      novo.modelo = mo || undefined;
    }
    if (corpo.chave !== undefined) {
      const ch = String(corpo.chave || '').trim();
      if (!ch) { delete novo.chave_cifrada; delete novo.chave_fim; }
      else {
        if (ch.length < 20 || ch.length > 300 || /\s/.test(ch)) falha(400, 'Chave de API com formato inválido.');
        if (!PROVEDORES[novo.provedor || 'ollama']?.chave) falha(400, 'Este provedor não usa chave de API.');
        novo.chave_cifrada = cifrar(ch, CONTEXTO.iaChave(u.conta_id));
        novo.chave_fim = ch.slice(-4);
      }
    }
    if (corpo.aceite_nuvem !== undefined) {
      novo.aceite_nuvem = booleano(corpo.aceite_nuvem, false);
      novo.aceite_em = novo.aceite_nuvem ? new Date().toISOString() : null;
      novo.aceite_por = novo.aceite_nuvem ? u.id : null;
    }
    await query(`INSERT INTO wa_conexoes (provedor, ia) VALUES ($1, $2) ON CONFLICT (conta_id) DO UPDATE SET ia = EXCLUDED.ia, atualizado_em = now()`, [wa.provedor(), JSON.stringify(novo)]);
    // provedor de IA e aceite de mandar dado para a nuvem: auditoria (sem a chave)
    const { registrarAuditoria } = await import('./auditoria.js');
    await registrarAuditoria({ usuario: u, acao: 'whatsapp.ia', entidade: 'wa_conexao', antes: { provedor: salva.provedor ?? null, aceite_nuvem: !!salva.aceite_nuvem },
      depois: { provedor: novo.provedor ?? null, aceite_nuvem: !!novo.aceite_nuvem, chave_trocada: novo.chave_cifrada !== salva.chave_cifrada }, req });
    return [200, { ia: apresentarIa(await lerIa()) }];
  }
  // ---------- ChatGPT com a conta (experimental): login por código de dispositivo ----------
  if (caminho === '/api/whatsapp/ia/conta' && m === 'GET') {
    if (u.papel !== 'dono') falha(403, 'Só o responsável pelo escritório vê a conta do ChatGPT ligada.');
    const cfg = await lerIa();
    return [200, { ligado: contaChatgptLigada(), login: situacaoLogin(u.conta_id), conta: cfg.conta ? { email: cfg.conta_email, plano: cfg.conta_plano } : null }];
  }
  if (caminho === '/api/whatsapp/ia/conta/entrar' && m === 'POST') {
    exigirDono(u);
    return [200, { login: await iniciarLogin(u.conta_id) }];
  }
  if (caminho === '/api/whatsapp/ia/conta/sair' && m === 'POST') {
    exigirDono(u);
    cancelarLogin(u.conta_id);
    await sairDaConta();
    return [200, { ia: apresentarIa(await lerIa()) }];
  }
  if (caminho === '/api/whatsapp/ia/conta/modelos' && m === 'GET') {
    exigirDono(u);
    const cfg = await lerIa();
    if (!cfg.conta) falha(409, 'Entre com a conta do ChatGPT primeiro.');
    return [200, { modelos: await modelosDaConta(cfg) }];
  }

  // ---------- Claude com a conta (experimental): assinatura claude.ai pelo Claude Code, no servidor ----------
  if (caminho === '/api/whatsapp/ia/conta-claude' && m === 'GET') {
    if (u.papel !== 'dono') falha(403, 'Só o responsável pelo escritório vê a conta da Claude ligada.');
    const cfg = await lerIa();
    return [200, { ligado: contaClaudeLigada(u.conta_id), status: await statusContaClaude(), conta: cfg.conta_claude || null, modelos: MODELOS_CLAUDE_CONTA }];
  }
  if (caminho === '/api/whatsapp/ia/conta-claude/entrar' && m === 'POST') {
    exigirDono(u);
    if (!contaClaudeLigada(u.conta_id)) falha(403, 'O login com a conta da Claude não está liberado para este escritório.');
    return [200, { conectado: await conectarContaClaude(), ia: apresentarIa(await lerIa()) }];
  }
  if (caminho === '/api/whatsapp/ia/conta-claude/sair' && m === 'POST') {
    exigirDono(u);
    await sairDaContaClaude();
    return [200, { ia: apresentarIa(await lerIa()) }];
  }

  if (caminho === '/api/whatsapp/ia/testar' && m === 'POST') {
    exigirDono(u);
    const cfg = await lerIa();
    if (cfg.provedor === 'nenhum') return [200, { ok: true, texto: null, aviso: 'Sem IA: o cliente recebe o texto-modelo.' }];
    // processo fictício: o teste não manda dado de cliente para o provedor
    const exemplo = ['Processo 0000000-00.2026.8.26.0001 (TJSP · Procedimento Comum)', 'Últimas novidades:',
      '• 04/12/2026: o juiz deu um despacho (um andamento simples do processo).',
      'O escritório está acompanhando e avisa você se precisar fazer alguma coisa.'].join('\n');
    const inicio = Date.now();
    try {
      const t = await gerarTexto({ sistema: SISTEMA_RESUMO, usuario: `Texto:\n${exemplo}` }, { cfg, ignorarPausa: true, lancarErro: true });
      return [200, { ok: !!t, ms: Date.now() - inicio, texto: t, confiavel: respostaConfiavel(exemplo, t || ''), exemplo }];
    } catch (e) {
      return [200, { ok: false, ms: Date.now() - inicio, erro: e.message }];
    }
  }
  if (caminho === '/api/whatsapp' && m === 'PATCH') {
    exigirDono(u);
    const ligada = booleano(corpo.ia_ligada);
    if (ligada === null) falha(400, 'Envie { "ia_ligada": true|false }.');
    await query(`INSERT INTO wa_conexoes (ia_ligada) VALUES ($1) ON CONFLICT (conta_id) DO UPDATE SET ia_ligada = EXCLUDED.ia_ligada, atualizado_em = now()`, [ligada]);
    return [200, { assistente: { ligado: ligada } }];
  }
  if (caminho === '/api/whatsapp/qr/iniciar' && m === 'POST') { exigirDono(u); return [200, await wa.iniciarQr(u.conta_id)]; }
  if (caminho === '/api/whatsapp/qr/consultar' && m === 'POST') { exigirDono(u); return [200, await wa.consultarQr(u.conta_id)]; }
  if (caminho === '/api/whatsapp/sair' && m === 'POST') { exigirDono(u); return [200, await wa.sair(u.conta_id)]; }

  // ---------- conversas ----------
  if (caminho === '/api/whatsapp/conversas' && m === 'GET') {
    const aguardando = params.get('aguardando') === '1';
    const lista = await linhas(`SELECT c.id, c.jid, c.numero, c.nome, c.cliente_id, cl.nome AS cliente_nome, cl.whatsapp_autorizado, c.lead_id,
        c.ia_pausada, c.aguardando_equipe_desde, c.ultima_entrada_em, c.ultima_saida_em,
        (SELECT texto FROM wa_mensagens w WHERE w.conversa_id = c.id ORDER BY w.id DESC LIMIT 1) AS ultima_mensagem,
        (SELECT autor FROM wa_mensagens w WHERE w.conversa_id = c.id ORDER BY w.id DESC LIMIT 1) AS ultimo_autor,
        (SELECT resumo_processo FROM wa_mensagens w WHERE w.conversa_id = c.id ORDER BY w.id DESC LIMIT 1) AS ultimo_resumo
      FROM wa_conversas c LEFT JOIN clientes cl ON cl.id = c.cliente_id
      WHERE ($1::boolean IS FALSE OR c.aguardando_equipe_desde IS NOT NULL)
      ORDER BY GREATEST(c.ultima_entrada_em, c.ultima_saida_em) DESC NULLS LAST LIMIT 200`, [aguardando]);
    return [200, { conversas: lista.map((c) => ({ ...c, ultima_mensagem: ultimaMensagemVisivel(c, u) })) }];
  }
  if ((r = caminho.match(/^\/api\/whatsapp\/conversas\/(\d+)$/)) && m === 'GET') {
    const c = await linha(`SELECT c.*, cl.nome AS cliente_nome, cl.whatsapp_autorizado FROM wa_conversas c LEFT JOIN clientes cl ON cl.id = c.cliente_id WHERE c.id = $1`, [Number(r[1])]);
    if (!c) falha(404, 'Conversa não encontrada.');
    const msgs = await linhas('SELECT * FROM (SELECT * FROM wa_mensagens WHERE conversa_id = $1 ORDER BY id DESC LIMIT 200) x ORDER BY id', [c.id]);
    return [200, { conversa: c, mensagens: msgs.map((x) => apresentarMensagem(x, u)) }];
  }
  if ((r = caminho.match(/^\/api\/whatsapp\/conversas\/(\d+)\/responder$/)) && m === 'POST') {
    const t = texto(corpo.texto, { campo: 'a mensagem', max: 4000, obrigatorio: true });
    const msg = await respostaDaEquipe(u.conta_id, Number(r[1]), t, u.id);
    if (!msg) falha(404, 'Conversa não encontrada.');
    if (msg.erro) falha(409, msg.erro, { mensagem: msg });
    return [201, { mensagem: msg, saiu_do_radar: true }];
  }
  if ((r = caminho.match(/^\/api\/whatsapp\/conversas\/(\d+)\/assistente$/)) && m === 'POST') {
    // { ligado: false } = a equipe assume; { ligado: true } = o assistente volta a responder
    const ligado = booleano(corpo.ligado);
    if (ligado === null) falha(400, 'Envie { "ligado": true|false }.');
    const c = await linha(`UPDATE wa_conversas SET ia_pausada = $2, com_assistente = CASE WHEN $2 THEN false ELSE com_assistente END, aguardando_equipe_desde = CASE WHEN $2 THEN aguardando_equipe_desde ELSE NULL END
      WHERE id = $1 RETURNING id, ia_pausada`, [Number(r[1]), !ligado]);
    if (!c) falha(404, 'Conversa não encontrada.');
    return [200, { conversa: c }];
  }

  // ---------- simulador (o painel de teste faz o papel do celular do cliente) ----------
  if (caminho === '/api/whatsapp/simulador/mensagem' && m === 'POST') {
    if (wa.provedor() !== 'simulador' || process.env.NODE_ENV === 'production') falha(404, 'Simulador desligado.');
    const jid = wa.jidDoTelefone(corpo.numero);
    if (!jid) falha(400, 'Número inválido: use DDD + número (ex.: 11987654321).');
    const t = texto(corpo.texto, { campo: 'a mensagem', max: 4000, obrigatorio: true });
    const conexao = await wa.status(u.conta_id);
    if (!conexao.conectado) falha(409, 'Conecte o WhatsApp (simulador) pelo QR antes de simular mensagens.');
    const resultado = await receber(u.conta_id, { jid, numero: jid.split('@')[0], nome: texto(corpo.nome, { campo: 'o nome', max: 100 }), texto: t });
    return [200, { ...resultado, ...(resultado.resposta ? { resposta: apresentarMensagem(resultado.resposta, u) } : {}) }];
  }

  // ---------- resumo do processo para o cliente (o advogado revisa antes de mandar) ----------
  if ((r = caminho.match(/^\/api\/processos\/(\d+)\/resumo-cliente$/)) && m === 'POST') {
    exigirAdvogado(u);
    const pid = Number(r[1]);
    const clientes = await linhas(`SELECT c.id, c.nome, c.telefone, c.whatsapp_autorizado FROM clientes c
      JOIN processo_clientes pc ON pc.cliente_id = c.id WHERE pc.processo_id = $1 AND c.ativo ORDER BY c.nome`, [pid]);
    const res = await resumoParaCliente(pid, { primeiroNome: clientes.length === 1 ? clientes[0].nome.split(' ')[0] : '' });
    if (!res) falha(404, 'Processo não encontrado.');
    const conectado = (await wa.status(u.conta_id)).conectado;
    return [200, {
      texto: `${res.texto}\n\n${RODAPE}`, fonte: res.fonte, sigilo: res.sigilo,
      clientes: clientes.map((c) => ({ id: c.id, nome: c.nome, pode_enviar: conectado && c.whatsapp_autorizado && !!wa.jidDoTelefone(c.telefone),
        motivo: !c.whatsapp_autorizado ? 'cliente não autorizou o WhatsApp' : !wa.jidDoTelefone(c.telefone) ? 'telefone ausente ou inválido' : !conectado ? 'WhatsApp desconectado' : null })),
      aviso: res.sigilo ? 'Processo em segredo de justiça: não mande detalhes pelo WhatsApp.' : 'Revise antes de enviar. Datas e fatos vêm do DataJud e do DJEN.',
    }];
  }
  if ((r = caminho.match(/^\/api\/processos\/(\d+)\/avisar-cliente$/)) && m === 'POST') {
    exigirAdvogado(u);
    const pid = Number(r[1]);
    const clienteId = inteiro(corpo.cliente_id, { campo: 'o cliente', obrigatorio: true });
    const t = texto(corpo.texto, { campo: 'a mensagem', max: 4000, obrigatorio: true });
    const c = await linha(`SELECT c.id, c.nome, c.telefone, c.whatsapp_autorizado FROM clientes c JOIN processo_clientes pc ON pc.cliente_id = c.id
      WHERE pc.processo_id = $1 AND c.id = $2 AND c.ativo`, [pid, clienteId]);
    if (!c) falha(404, 'Esse cliente não está ligado a este processo.');
    if (!c.whatsapp_autorizado) falha(409, 'O cliente não autorizou receber mensagens pelo WhatsApp (marque no cadastro dele depois de ter o aceite).');
    const conv = await conversaDoCliente(c);
    if (!conv) falha(400, 'Telefone do cliente ausente ou inválido.');
    // conteúdo do processo: marcado para a caixa de entrada esconder de quem não lê processo (secretaria)
    const msg = await responder(u.conta_id, conv, t, { autor: 'equipe', usuarioId: u.id, resumoProcesso: true });
    const { registrarAuditoria } = await import('./auditoria.js');
    await registrarAuditoria({ usuario: u, acao: 'whatsapp.avisar_cliente', entidade: 'processo', entidadeId: pid,
      depois: { cliente_id: clienteId, mensagem_id: msg.id, erro: !!msg.erro }, req });
    if (msg.erro) falha(409, msg.erro, { mensagem: msg });
    return [201, { mensagem: msg, conversa_id: conv.id }];
  }
  return null;
}

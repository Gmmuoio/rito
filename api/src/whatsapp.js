// Conexão do WhatsApp do escritório: login por QR code, sessão salva em disco, envio e recebimento.
//
// Feito com o Baileys (MIT): conexão multi-dispositivo por WebSocket, como um WhatsApp Web, sem navegador.
// Fluxo:
//   status → (se já tem sessão salva, reconecta sozinho) · qr/iniciar → devolve o QR · qr/consultar (o front repete a
//   cada 2 s até o celular escanear) · sair → encerra no WhatsApp e apaga a sessão do disco.
//
// Provedores (WHATSAPP_PROVEDOR no .env):
//   simulador (padrão) → nada sai do computador; o painel de teste faz o papel do celular do cliente.
//   qr                 → WhatsApp de verdade pelo Baileys (npm install baileys qrcode). NÃO é a API oficial da Meta:
//                        os termos do WhatsApp não permitem cliente não oficial e o número pode ser bloqueado. Use um
//                        número de teste e decida com a equipe antes de produção (a oficial é a Cloud API, paga por
//                        mensagem fora da janela de 24 h).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { comConta, query, banco, linha } from './db.js';
import { GATEWAYS, contextoProvedor, camposDecifrados, situacao as situacaoGateway, pegarQr, enviar as enviarGateway, enviarMidia as enviarMidiaGateway } from './wa-provedores.js';

const PASTA_API = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pastaSessoes = () => path.resolve(PASTA_API, process.env.WA_PASTA || '.whatsapp-sessoes');
const pastaSessao = (contaId) => path.join(pastaSessoes(), `conta-${Number(contaId)}`);
//   painel    → o número é conectado no painel do escritório (WAHA); o Rito só decide o que responder e enviar.
//               O painel repassa cada mensagem recebida e busca a fila de saída (src/integracao.js).
export const provedor = () => (['qr', 'painel'].includes(process.env.WHATSAPP_PROVEDOR) ? process.env.WHATSAPP_PROVEDOR : 'simulador');
// Provedor de cada escritório (tela de Conexões, src/rotas-conexoes.js). Sem escolha, vale o do servidor (acima).
// Devolve { modo, cfg }: modo = 'simulador' | 'qr' (Baileys) | 'painel' | um dos GATEWAYS (meta, evolution, waha, zapi,
// uazapi); cfg = credenciais decifradas do provedor (só para usar aqui, nunca para devolver na API).
// Guardado 30 s por escritório (cada mensagem, status e polling consultava o banco e decifrava as credenciais de novo).
// Trocar de provedor limpa na hora (trocouProvedor); credencial editada sem trocar de provedor vale em até 30 s.
const PROVEDOR_CACHE_MS = 30000;
const provedores = new Map();
export function esquecerProvedor(contaId) { provedores.delete(contaId); }
export async function provedorDaConta(contaId) {
  const em = provedores.get(contaId);
  if (em && em.ate > Date.now()) return em.valor ?? { modo: provedor(), cfg: {} };
  // erro do banco não vira "provedor padrão" (a mensagem sairia pelo simulador e ficaria como enviada): tenta de novo
  // uma vez e, falhando, o erro sobe e o envio falha à vista
  const ler = () => comConta(contaId, () => linha('SELECT provedor_ativo, config_provedores FROM wa_conexoes'));
  const r = await ler().catch(() => ler());
  const escolhido = r?.provedor_ativo;
  const valor = !escolhido ? { modo: provedor(), cfg: {} }
    : escolhido === 'baileys' ? { modo: 'qr', cfg: {} }
      : !GATEWAYS.includes(escolhido) ? { modo: 'simulador', cfg: {} }
        : { modo: escolhido, cfg: camposDecifrados(r.config_provedores?.[escolhido], contextoProvedor(contaId, escolhido)) };
  // sem escolha própria, guarda só "segue o padrão": o padrão do servidor é lido na hora
  if (r) provedores.set(contaId, { valor: escolhido ? valor : null, ate: Date.now() + PROVEDOR_CACHE_MS });
  return valor;
}
// o responsável trocou de provedor: a conexão em memória do anterior (QR aberto, situação do gateway) deixa de valer.
// O Baileys é só fechado (a sessão salva fica: voltando ao QR, reconecta sem escanear de novo).
export async function trocouProvedor(contaId, novo) {
  esquecerProvedor(contaId);
  const c = estado(contaId);
  if (c.sock && novo !== 'baileys') {
    c.desejada = false;
    try { c.sock.end?.(undefined); } catch { /* já caiu */ }
    c.sock = null;
  }
  if (novo === 'baileys' && c.sock) return;
  Object.assign(c, { situacao: 'desconectado', qr: null, qrPng: null, qrTexto: null, qrExpira: 0, gateway: null, gatewayAte: 0, erro: null });
  await gravar(contaId, c);
}
// simulador da tela de Atendimento: "escaneia" na hora (só no modo simulador; nada sai do computador)
export async function conectarSimulador(contaId) {
  if ((await provedorDaConta(contaId)).modo !== 'simulador') throw Object.assign(new Error('Simulador desligado neste escritório.'), { status: 409 });
  const c = estado(contaId);
  if (c.situacao === 'conectado') return retrato(contaId, 'simulador');
  Object.assign(c, { situacao: 'conectado', numero: '5500000000000', nome: 'Simulador do Rito', qrPng: null, erro: null });
  await gravar(contaId, c);
  return retrato(contaId, 'simulador');
}
const GATEWAY_STATUS_MS = 30000; // situação do gateway consultada no máximo a cada 30 s por escritório
const PAINEL_SEM_SINAL_MS = 15 * 60000; // painel que não informa a conexão há 15 min: tratado como desconectado

// situação informada pelo painel (dentro de comConta)
async function situacaoDoPainel(contaId) {
  const c = estado(contaId);
  const r = await linha('SELECT situacao, numero, nome, atualizado_em FROM wa_conexoes').catch(() => null);
  if (!r) return Object.assign(c, { situacao: 'desconectado', erro: 'O painel ainda não conectou o WhatsApp.' });
  const antigo = Date.now() - new Date(r.atualizado_em).getTime() > PAINEL_SEM_SINAL_MS;
  return Object.assign(c, { situacao: antigo ? 'desconectado' : r.situacao, numero: r.numero, nome: r.nome,
    erro: antigo && r.situacao === 'conectado' ? 'O painel não informa a conexão há mais de 15 minutos.' : null });
}
const soNoPainel = () => { throw Object.assign(new Error('O número do WhatsApp é conectado no painel do escritório (Conexões).'), { status: 409 }); };

const QR_VALIDADE_MS = 60000;
const simuladorEscaneiaEm = () => Number(process.env.WA_SIMULADOR_MS ?? 3000); // o "celular" do simulador lê o QR em 3 s

// estado em memória, por escritório
const conexoes = new Map();
const estado = (contaId) => {
  if (!conexoes.has(contaId)) conexoes.set(contaId, { situacao: 'desconectado', sock: null, qr: null, qrPng: null, qrExpira: 0, numero: null, nome: null, erro: null, desejada: false, iniciadoEm: 0 });
  return conexoes.get(contaId);
};

let aoReceber = async () => {};
export function definirAoReceber(fn) { aoReceber = fn; }

async function gravar(contaId, c) {
  await comConta(contaId, () => query(`INSERT INTO wa_conexoes (provedor, situacao, numero, nome, ultimo_erro, conectado_em)
      VALUES ($1, $2, $3, $4, $5, CASE WHEN $2 = 'conectado' THEN now() END)
    ON CONFLICT (conta_id) DO UPDATE SET provedor = EXCLUDED.provedor, situacao = EXCLUDED.situacao,
      numero = COALESCE(EXCLUDED.numero, wa_conexoes.numero), nome = COALESCE(EXCLUDED.nome, wa_conexoes.nome),
      ultimo_erro = EXCLUDED.ultimo_erro,
      conectado_em = CASE WHEN EXCLUDED.situacao = 'conectado' AND wa_conexoes.situacao <> 'conectado' THEN now() ELSE wa_conexoes.conectado_em END,
      atualizado_em = now()`, [provedor(), c.situacao, c.numero, c.nome, c.erro])).catch((e) => console.error('WhatsApp (gravar):', e.message));
}

// ---------- JIDs ----------
export const soDigitos = (s) => String(s || '').replace(/\D/g, '');
// número do Brasil → JID. Aceita "(11) 98765-4321", "11987654321", "5511987654321".
export function jidDoTelefone(tel) {
  let d = soDigitos(tel);
  if (d.length === 10 || d.length === 11) d = `55${d}`;
  if (d.length < 12 || d.length > 13) return null;
  return `${d}@s.whatsapp.net`;
}
export function numeroDoJid(jid) {
  if (!jid || !String(jid).endsWith('@s.whatsapp.net')) return null;
  return String(jid).split('@')[0].split(':')[0];
}
const ehConversaIndividual = (jid) => !!jid && !jid.endsWith('@g.us') && jid !== 'status@broadcast' && !jid.endsWith('@newsletter') && !jid.endsWith('@broadcast');

// ---------- Baileys (opcional) ----------
let baileys = null;
async function carregarBaileys() {
  if (baileys) return baileys;
  try {
    const b = await import('baileys');
    const qr = await import('qrcode');
    baileys = {
      criar: b.makeWASocket || b.default?.default || b.default,
      authArquivos: b.useMultiFileAuthState,
      motivos: b.DisconnectReason,
      navegador: b.Browsers,
      qrPng: (texto) => (qr.toDataURL || qr.default.toDataURL)(texto, { margin: 1, width: 280 }),
    };
    return baileys;
  } catch (e) {
    throw Object.assign(new Error('O WhatsApp por QR precisa das bibliotecas opcionais: rode "npm install baileys qrcode" na pasta api.'), { status: 503, causa: e.message });
  }
}
// o Baileys pede um logger no formato do pino; este não imprime nada
const MUDO = { level: 'silent', child() { return MUDO; }, trace() {}, debug() {}, info() {}, warn() {}, error() {}, fatal() {} };

function textoDaMensagem(m) {
  let msg = m.message;
  if (!msg) return null;
  msg = msg.ephemeralMessage?.message || msg.viewOnceMessage?.message || msg.viewOnceMessageV2?.message || msg;
  const t = msg.conversation || msg.extendedTextMessage?.text || msg.imageMessage?.caption || msg.videoMessage?.caption || msg.documentMessage?.caption;
  if (t) return t;
  if (msg.audioMessage || msg.imageMessage || msg.videoMessage || msg.documentMessage || msg.stickerMessage) return '(mensagem sem texto: áudio, foto, vídeo ou arquivo)';
  return null; // reações, confirmações de leitura, mensagens de protocolo
}

async function conectarQr(contaId) {
  const B = await carregarBaileys();
  const c = estado(contaId);
  if (c.sock) return;
  c.desejada = true;
  c.situacao = 'conectando';
  c.erro = null;
  fs.mkdirSync(pastaSessao(contaId), { recursive: true, mode: 0o700 }); // credenciais do WhatsApp: só o dono do processo
  const { state, saveCreds } = await B.authArquivos(pastaSessao(contaId));
  const sock = B.criar({ auth: state, logger: MUDO, printQRInTerminal: false, browser: B.navegador?.ubuntu ? B.navegador.ubuntu('Rito') : undefined, markOnlineOnConnect: false, syncFullHistory: false });
  c.sock = sock;
  // nenhum evento da biblioteca derruba a API (gravar credenciais numa pasta já apagada, erro de arquivo no Windows...)
  sock.ev.on('creds.update', () => Promise.resolve(saveCreds()).catch((e) => { c.erro = `Credenciais do WhatsApp: ${e.message}`; }));
  sock.ev.on('connection.update', (u) => tratarConexao(u).catch((e) => { c.erro = e.message; console.error('WhatsApp (conexão):', e.message); }));
  async function tratarConexao(u) {
    if (u.qr) {
      c.qr = u.qr;
      c.qrPng = await B.qrPng(u.qr).catch(() => null);
      c.qrExpira = Date.now() + QR_VALIDADE_MS;
      c.situacao = 'aguardando_qr';
      gravar(contaId, c);
    }
    if (u.connection === 'open') {
      c.tentativas = 0;
      Object.assign(c, { situacao: 'conectado', qr: null, qrPng: null, erro: null, numero: numeroDoJid(sock.user?.id?.replace(/:\d+@/, '@')) || soDigitos(sock.user?.id?.split(':')[0]), nome: sock.user?.name || null });
      gravar(contaId, c);
    }
    if (u.connection === 'close') {
      c.sock = null;
      const codigo = u.lastDisconnect?.error?.output?.statusCode;
      if (codigo === B.motivos?.loggedOut) {
        // saiu no celular (ou removeu o aparelho): a sessão salva não vale mais
        fs.rmSync(pastaSessao(contaId), { recursive: true, force: true });
        Object.assign(c, { situacao: 'desconectado', desejada: false, numero: null, nome: null, erro: 'Sessão encerrada pelo WhatsApp (saiu no celular). Gere um novo QR para reconectar.' });
        gravar(contaId, c);
      } else if (codigo === 403 || codigo === 440) {
        // número bloqueado (403) ou sessão aberta em outro lugar (440): reconectar sozinho não resolve
        Object.assign(c, { situacao: 'desconectado', desejada: false, erro: codigo === 403 ? 'O WhatsApp recusou este número (bloqueio).' : 'A sessão foi aberta em outro lugar. Gere um novo QR se quiser voltar.' });
        gravar(contaId, c);
      } else if (c.desejada) {
        // queda de rede ou "reinicie" logo depois de escanear (código 515): reconecta, esperando cada vez mais (até 5 min)
        c.situacao = 'conectando';
        c.tentativas = (c.tentativas || 0) + 1;
        const espera = Math.min(300000, 3000 * 2 ** Math.min(c.tentativas - 1, 7));
        setTimeout(() => conectarQr(contaId).catch((e) => { c.erro = e.message; }), espera).unref();
      } else {
        c.situacao = 'desconectado';
        gravar(contaId, c);
      }
    }
  }
  sock.ev.on('messages.upsert', ({ messages, type }) => {
    if (type !== 'notify') return;
    for (const m of messages) {
      const jid = m.key?.remoteJid;
      if (m.key?.fromMe || !ehConversaIndividual(jid)) continue;
      const texto = textoDaMensagem(m);
      if (!texto) continue;
      // conta nova do WhatsApp pode vir com endereço "@lid" (sem telefone); o telefone vem no campo alternativo
      const numero = [jid, m.key.remoteJidAlt, m.key.senderPn].map(numeroDoJid).find(Boolean) || null;
      aoReceber(contaId, { jid, numero, nome: m.pushName || null, texto: texto.slice(0, 4000), waId: m.key.id })
        .catch((e) => console.error('WhatsApp (receber):', e.message));
    }
  });
}

// ---------- operações (login por QR, sessão salva, envio) ----------
const temSessaoSalva = (contaId) => fs.existsSync(path.join(pastaSessao(contaId), 'creds.json'));

function retrato(contaId, modo = provedor()) {
  const c = estado(contaId);
  return {
    provedor: modo, situacao: c.situacao, conectado: c.situacao === 'conectado', numero: c.numero, nome: c.nome, erro: c.erro,
    qr_png: c.situacao === 'aguardando_qr' ? c.qrPng : null,
    qr_texto: c.situacao === 'aguardando_qr' && !c.qrPng ? c.qrTexto || null : null,
    qr_expira_em: c.situacao === 'aguardando_qr' && c.qrExpira ? new Date(c.qrExpira).toISOString() : null,
    aviso: modo === 'meta' ? 'API oficial da Meta: o número é verificado no painel da Meta; mensagens fora da janela de 24 h exigem modelo aprovado.'
      : GATEWAYS.includes(modo) ? `Gateway não oficial (${modo}): o número é conectado no servidor do gateway e pode ser bloqueado pelo WhatsApp.`
      : modo === 'qr'
      ? 'WhatsApp por QR (não oficial): use um número de teste; os termos do WhatsApp não permitem e o número pode ser bloqueado.'
      : modo === 'painel'
        ? 'O número é conectado no painel do escritório (Conexões). O Rito decide as respostas e os lembretes; o painel envia.'
        : 'Simulador: nada é enviado de verdade. O painel de teste faz o papel do celular do cliente.',
  };
}

export async function status(contaId) {
  const { modo, cfg } = await provedorDaConta(contaId);
  if (modo === 'painel') { await situacaoDoPainel(contaId); return retrato(contaId, modo); }
  if (GATEWAYS.includes(modo)) { await statusDoGateway(contaId, modo, cfg); return retrato(contaId, modo); }
  const c = estado(contaId);
  // autocorreção: com sessão salva e sem conexão, reconecta sem pedir QR
  if (modo === 'qr' && !c.sock && c.situacao !== 'conectado' && temSessaoSalva(contaId)) {
    await conectarQr(contaId).catch((e) => { c.erro = e.message; });
    await esperar(() => c.situacao === 'conectado' || c.situacao === 'aguardando_qr', 3000);
  }
  return retrato(contaId, modo);
}

// situação no gateway/Meta (guardada 30 s; { forcar: true } consulta na hora)
// forcar: no máximo uma consulta a cada 5 s (o painel consulta o QR a cada 1,5 s); várias telas pedindo ao mesmo tempo
// esperam a mesma consulta (antes, cada uma chamava o gateway); grava no banco só se a situação mudou
const GATEWAY_FORCADO_MS = 5000;
async function statusDoGateway(contaId, modo, cfg, { forcar = false, agora = false } = {}) {
  const c = estado(contaId);
  const recente = !agora && c.gateway === modo && (forcar ? Date.now() - (c.gatewayEm || 0) < GATEWAY_FORCADO_MS : c.gatewayAte > Date.now());
  if (recente) return c;
  if (c.gatewayPendente) return c.gatewayPendente;
  c.gatewayPendente = consultarGateway(contaId, modo, cfg).finally(() => { c.gatewayPendente = null; });
  return c.gatewayPendente;
}
async function consultarGateway(contaId, modo, cfg) {
  const c = estado(contaId);
  const antes = c.situacao;
  try {
    const st = await situacaoGateway(modo, cfg);
    Object.assign(c, { situacao: st.conectado ? 'conectado' : c.situacao === 'aguardando_qr' ? 'aguardando_qr' : 'desconectado',
      numero: st.numero || c.numero, nome: st.nome || c.nome, erro: st.conectado ? null : `Não conectado no provedor${st.detalhe ? ` (${st.detalhe})` : ''}.` });
  } catch (e) {
    Object.assign(c, { situacao: 'desconectado', erro: e.message });
  }
  Object.assign(c, { gateway: modo, gatewayAte: Date.now() + GATEWAY_STATUS_MS, gatewayEm: Date.now() });
  if (c.situacao !== antes) await gravar(contaId, c);
  return c;
}

// QR do gateway: imagem pronta ou o texto do QR (desenhado aqui se a biblioteca opcional qrcode estiver instalada)
async function qrDoGateway(contaId, modo, cfg) {
  const c = estado(contaId);
  const q = await pegarQr(modo, cfg);
  if (q.conectado) { c.gatewayAte = 0; c.gatewayEm = 0; await statusDoGateway(contaId, modo, cfg, { forcar: true }); return; }
  let png = q.qr_png;
  if (!png && q.qr_texto) {
    try { const qr = await import('qrcode'); png = await (qr.toDataURL || qr.default.toDataURL)(q.qr_texto, { margin: 1, width: 280 }); } catch { /* sem a biblioteca: vai o texto */ }
  }
  Object.assign(c, { situacao: 'aguardando_qr', qrPng: png || null, qrTexto: png ? null : q.qr_texto || null, qrExpira: Date.now() + QR_VALIDADE_MS, erro: null, gatewayAte: 0 });
}

const esperar = async (condicao, ms) => {
  const fim = Date.now() + ms;
  while (Date.now() < fim && !condicao()) await new Promise((r) => setTimeout(r, 100));
};

export async function iniciarQr(contaId) {
  const { modo, cfg } = await provedorDaConta(contaId);
  if (modo === 'painel') soNoPainel();
  const c = estado(contaId);
  if (GATEWAYS.includes(modo)) {
    await statusDoGateway(contaId, modo, cfg, { forcar: true, agora: true }); // clique da pessoa: sem reaproveitar
    if (c.situacao !== 'conectado') await qrDoGateway(contaId, modo, cfg);
    return { status: c.situacao === 'conectado' ? 'ja_conectado' : 'aguardando', ...retrato(contaId, modo) };
  }
  if (c.situacao === 'conectado') return { status: 'ja_conectado', ...retrato(contaId, modo) };
  if (modo === 'simulador') {
    Object.assign(c, { situacao: 'aguardando_qr', qrPng: QR_SIMULADOR, qrExpira: Date.now() + QR_VALIDADE_MS, iniciadoEm: Date.now(), erro: null });
    gravar(contaId, c);
    return { status: 'aguardando', ...retrato(contaId, modo) };
  }
  await conectarQr(contaId);
  // o QR (ou a sessão restaurada) chega em alguns segundos
  await esperar(() => c.situacao === 'conectado' || !!c.qrPng, 12000);
  return { status: c.situacao === 'conectado' ? 'ja_conectado' : 'aguardando', ...retrato(contaId, modo) };
}

export async function consultarQr(contaId) {
  const { modo, cfg } = await provedorDaConta(contaId);
  const c = estado(contaId);
  if (GATEWAYS.includes(modo)) {
    await statusDoGateway(contaId, modo, cfg, { forcar: true });
    if (c.situacao === 'conectado') return { status: 'conectado', ...retrato(contaId, modo) };
    // QR do gateway troca a cada ~20 s: renova quando o anterior venceu
    if (!c.qrExpira || Date.now() > c.qrExpira - 30000) await qrDoGateway(contaId, modo, cfg).catch((e) => { c.erro = e.message; });
    return { status: c.qrPng || c.qrTexto ? 'aguardando' : 'erro', ...retrato(contaId, modo) };
  }
  if (modo === 'simulador' && c.situacao === 'aguardando_qr' && Date.now() - c.iniciadoEm >= simuladorEscaneiaEm()) {
    Object.assign(c, { situacao: 'conectado', numero: '5500000000000', nome: 'Simulador do Rito', qrPng: null });
    gravar(contaId, c);
  }
  if (c.situacao === 'conectado') return { status: 'conectado', ...retrato(contaId, modo) };
  if (c.situacao === 'aguardando_qr') return { status: Date.now() > c.qrExpira + 5000 ? 'expirado' : 'aguardando', ...retrato(contaId, modo) };
  if (c.situacao === 'conectando') return { status: 'aguardando', ...retrato(contaId, modo) };
  return { status: c.erro ? 'erro' : 'nao_iniciado', ...retrato(contaId, modo) };
}

export async function sair(contaId) {
  const { modo } = await provedorDaConta(contaId);
  if (modo === 'painel') soNoPainel();
  if (GATEWAYS.includes(modo)) throw Object.assign(new Error(modo === 'meta' ? 'Na API oficial, o número é desligado no painel da Meta.' : 'Desconecte o número no painel do gateway (o Rito não desliga a instância de lá).'), { status: 409 });
  const c = estado(contaId);
  c.desejada = false;
  if (c.sock) {
    try { await c.sock.logout(); } catch { /* já caiu: só limpa */ }
    try { c.sock.end?.(undefined); } catch { /* idem */ }
  }
  fs.rmSync(pastaSessao(contaId), { recursive: true, force: true });
  Object.assign(c, { sock: null, situacao: 'desconectado', qr: null, qrPng: null, numero: null, nome: null, erro: null });
  await gravar(contaId, c);
  return retrato(contaId, modo);
}

// Envia texto. Devolve { wa_id } ou lança erro (quem chama grava a falha na mensagem).
export async function enviarTexto(contaId, jid, texto, { mensagemId = null, numeroId = null } = {}) {
  // conversa do Direct do Instagram (src/meta.js): sai pela Send API da página, não pelo WhatsApp
  if (String(jid).startsWith('ig:')) return (await import('./meta.js')).enviarInstagram(contaId, jid, texto);
  // conversa que chegou por outro número do escritório: a resposta sai por ele (src/wa-numeros.js)
  if (numeroId) return (await import('./wa-numeros.js')).enviarPeloNumero(contaId, numeroId, jid, { texto });
  const { modo, cfg } = await provedorDaConta(contaId);
  // Meta e gateways: o próprio provedor diz se está desconectado (a resposta vira o erro gravado na mensagem)
  if (GATEWAYS.includes(modo)) {
    const numero = numeroDoJid(jid);
    if (!numero) throw Object.assign(new Error('Contato sem telefone conhecido (endereço @lid): responda pelo celular.'), { status: 409 });
    return enviarGateway(modo, cfg, numero, texto);
  }
  const c = modo === 'painel' ? await situacaoDoPainel(contaId) : estado(contaId);
  if (c.situacao !== 'conectado') throw Object.assign(new Error(modo === 'painel' ? 'WhatsApp do escritório desconectado no painel (Conexões).' : 'WhatsApp do escritório desconectado. Conecte pelo QR code.'), { status: 409 });
  if (modo === 'simulador') return { wa_id: null, simulado: true };
  // o painel busca a fila de saída e envia (src/integracao.js)
  if (modo === 'painel') { await query('INSERT INTO wa_saida (jid, texto, mensagem_id) VALUES ($1, $2, $3)', [jid, texto, mensagemId]); return { wa_id: null, na_fila: true }; }
  const r = await c.sock.sendMessage(jid, { text: texto });
  return { wa_id: r?.key?.id || null };
}

// Envia mídia (src/wa-midia.js já conferiu tipo e tamanho). midia: { tipo, mime, nome, buf, legenda, voz }.
// Devolve { wa_id } ou lança erro (quem chama grava a falha na mensagem).
export async function enviarMidia(contaId, jid, midia, { numeroId = null } = {}) {
  if (numeroId && !String(jid).startsWith('ig:')) return (await import('./wa-numeros.js')).enviarPeloNumero(contaId, numeroId, jid, { midia });
  if (String(jid).startsWith('ig:')) throw Object.assign(new Error('No Instagram, por enquanto, a resposta pelo Rito é só texto: mande o arquivo pelo app do Instagram.'), { status: 409 });
  const { modo, cfg } = await provedorDaConta(contaId);
  if (GATEWAYS.includes(modo)) {
    const numero = numeroDoJid(jid);
    if (!numero) throw Object.assign(new Error('Contato sem telefone conhecido (endereço @lid): responda pelo celular.'), { status: 409 });
    return enviarMidiaGateway(modo, cfg, numero, midia);
  }
  if (modo === 'painel') throw Object.assign(new Error('O painel do escritório (integração) só envia texto. Mande o arquivo pelo celular ou troque o provedor em Conexões.'), { status: 409 });
  const c = estado(contaId);
  if (c.situacao !== 'conectado') throw Object.assign(new Error('WhatsApp do escritório desconectado. Conecte pelo QR code.'), { status: 409 });
  if (modo === 'simulador') return { wa_id: null, simulado: true };
  // Baileys: áudio OGG/Opus marcado como voz (ptt) aparece como mensagem de voz no celular
  const legenda = midia.legenda || undefined;
  const conteudo = midia.tipo === 'imagem' ? { image: midia.buf, mimetype: midia.mime, caption: legenda }
    : midia.tipo === 'video' ? { video: midia.buf, mimetype: midia.mime, caption: legenda }
      : midia.tipo === 'audio' ? { audio: midia.buf, mimetype: midia.mime, ptt: !!midia.voz && midia.mime.startsWith('audio/ogg') }
        : { document: midia.buf, mimetype: midia.mime, fileName: midia.nome, caption: legenda };
  const r = await c.sock.sendMessage(jid, conteudo);
  return { wa_id: r?.key?.id || null };
}

// No início do servidor: religa as sessões salvas (o escritório não precisa escanear de novo a cada reinício).
export async function iniciarWhatsapp(receber) {
  definirAoReceber(receber);
  if (!fs.existsSync(pastaSessoes())) return;
  for (const nome of fs.readdirSync(pastaSessoes())) {
    const id = Number(nome.replace('conta-', ''));
    if (!Number.isInteger(id) || !temSessaoSalva(id)) continue;
    const ativa = (await banco().query('SELECT 1 FROM contas WHERE id = $1 AND ativo', [id])).rowCount;
    // religa só quem continua no QR (no servidor ou escolhido na tela de Conexões)
    const modo = ativa ? (await provedorDaConta(id).catch((e) => { console.error(`WhatsApp (conta ${id}):`, e.message); return null; }))?.modo : null;
    if (modo === 'qr') conectarQr(id).catch((e) => console.error(`WhatsApp (conta ${id}):`, e.message));
  }
}


const QR_SIMULADOR = `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="280" height="280" viewBox="0 0 28 28">
<rect width="28" height="28" fill="#fff"/>${Array.from({ length: 160 }, (_, i) => { const x = (i * 7) % 24 + 2; const y = Math.floor((i * 11) % 24) + 2; return (x * y + i) % 3 ? `<rect x="${x}" y="${y}" width="1" height="1"/>` : ''; }).join('')}
<rect x="1" y="1" width="7" height="7" fill="none" stroke="#000"/><rect x="20" y="1" width="7" height="7" fill="none" stroke="#000"/><rect x="1" y="20" width="7" height="7" fill="none" stroke="#000"/>
<rect x="7" y="11" width="14" height="6" fill="#fff"/><text x="14" y="15.3" font-size="3" text-anchor="middle" font-family="sans-serif">SIMULADOR</text></svg>`)}`;

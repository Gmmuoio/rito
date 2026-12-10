// Segredos do escritório guardados no banco (chave de API da IA, conta do ChatGPT, segredo de webhook, senha e
// certificado do PJe): cifrados com AES-256-GCM. A chave mestra fica só no servidor: RITO_CHAVE_SEGREDOS no .env
// (gere com: node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"). Sem ela, o Rito não aceita
// guardar segredo (falha com mensagem clara) e o segredo nunca volta para a tela.
//
// Formato v2 (atual): "v2:iv:tag:dados", com AAD "rito:<contexto>". O contexto amarra o texto cifrado ao lugar de onde
// ele veio (ex.: "ia:chave:conta:7"): copiar o valor cifrado de um escritório para outro no banco não abre nada.
// O formato v1 (sem AAD) continua sendo lido; `npm run segredos:trocar` regrava tudo em v2.
//
// Troca da chave mestra: ponha a chave nova em RITO_CHAVE_SEGREDOS e a anterior em RITO_CHAVE_SEGREDOS_ANTIGA; o
// Rito lê com as duas enquanto `npm run segredos:trocar -- --aplicar` regrava tudo com a nova (passo a passo no README).
import crypto from 'node:crypto';

const derivar = (s) => (s && s.length >= 16 ? crypto.createHash('sha256').update(s).digest() : null); // qualquer texto longo vira 32 bytes
const mestra = () => derivar(process.env.RITO_CHAVE_SEGREDOS);
const antiga = () => derivar(process.env.RITO_CHAVE_SEGREDOS_ANTIGA);
export const podeGuardarSegredos = () => !!mestra();

// contextos (AAD) usados pelo Rito: o mesmo contexto precisa ser passado ao cifrar e ao decifrar
export const CONTEXTO = {
  iaChave: (contaId) => `ia:chave:conta:${contaId}`,
  chatgptConta: (contaId) => `ia:chatgpt:conta:${contaId}`,
  webhook: (contaId) => `webhook:conta:${contaId}`,
  // senha e certificado do PJe: amarrados ao advogado dono da credencial (copiar a linha para outro usuário não abre)
  pje: (contaId, usuarioId) => `pje:usuario:${contaId}:${usuarioId}`,
  // credenciais do provedor de WhatsApp (Meta, Evolution, WAHA, Z-API, UAZAPI): amarradas ao escritório e ao provedor
  waProvedor: (contaId, provedor) => `wa:provedor:conta:${contaId}:${provedor}`,
  // token e App Secret do app da Meta (Instagram, Lead Ads, campanhas)
  meta: (contaId) => `meta:conta:${contaId}`,
};
const GERAL = 'geral'; // quem não passa contexto
const aad = (contexto) => Buffer.from(`rito:${contexto ?? GERAL}`, 'utf8');

export function cifrar(texto, contexto) {
  const k = mestra();
  if (!k) throw Object.assign(new Error('Para guardar chaves de API e senhas, defina RITO_CHAVE_SEGREDOS no .env do servidor (veja .env.example).'), { status: 503 });
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', k, iv);
  c.setAAD(aad(contexto));
  const dados = Buffer.concat([c.update(String(texto), 'utf8'), c.final()]);
  return `v2:${iv.toString('base64')}:${c.getAuthTag().toString('base64')}:${dados.toString('base64')}`;
}

function abrir(chave, versao, iv, tag, dados, contexto) {
  const d = crypto.createDecipheriv('aes-256-gcm', chave, Buffer.from(iv, 'base64'), { authTagLength: 16 }); // tag curta não passa
  if (versao === 'v2') d.setAAD(aad(contexto));
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(dados, 'base64')), d.final()]).toString('utf8');
}

// Segredo guardado que não abre NÃO é silencioso: vai para o log de erro com o motivo e o contexto (nunca o valor), no
// máximo uma vez a cada 10 min por contexto e motivo, para não inundar o log quando a mesma rotina tenta de novo.
const AVISO_MS = 10 * 60 * 1000;
const avisados = new Map();
function avisarIlegivel(contexto, motivo) {
  const k = `${contexto ?? GERAL}|${motivo}`;
  const agora = Date.now();
  if (agora - (avisados.get(k) ?? -Infinity) < AVISO_MS) return;
  if (avisados.size > 1000) avisados.clear();
  avisados.set(k, agora);
  console.error(`[segredos] segredo ilegível (${contexto ?? GERAL}): ${motivo}`);
}

/**
 * Abre o segredo e diz como abriu: { texto, versao: 'v1'|'v2', chave: 'atual'|'antiga' } ou null.
 * v1 (antigo, sem AAD) abre com qualquer contexto; v2 só com o contexto certo.
 * Quando não abre, devolve null (quem chama trata como "sem segredo": o webhook não sai sem assinatura, o PJe pede a
 * senha de novo) e registra o motivo no log. { avisar: false } cala o log (quem já relata por conta própria).
 */
export function decifrarDetalhado(guardado, contexto, { avisar = true } = {}) {
  if (!guardado) return null;
  const falhou = (motivo) => { if (avisar) avisarIlegivel(contexto, motivo); return null; };
  const [versao, iv, tag, dados, ...resto] = String(guardado).split(':');
  if ((versao !== 'v1' && versao !== 'v2') || !iv || !tag || dados === undefined || resto.length) return falhou('formato não reconhecido (dado corrompido?)');
  const chaves = [['atual', mestra()], ['antiga', antiga()]].filter(([, chave]) => chave);
  if (!chaves.length) return falhou('RITO_CHAVE_SEGREDOS não está definida no servidor');
  for (const [nome, chave] of chaves) {
    try { return { texto: abrir(chave, versao, iv, tag, dados, contexto), versao, chave: nome }; } catch { /* tenta a próxima chave */ }
  }
  return falhou(`não abre com ${chaves.length === 2 ? 'a chave atual nem com RITO_CHAVE_SEGREDOS_ANTIGA' : 'a RITO_CHAVE_SEGREDOS atual'}`
    + ' (chave mestra trocada sem a antiga, segredo copiado de outro lugar ou dado corrompido)');
}

export const decifrar = (guardado, contexto, opcoes) => decifrarDetalhado(guardado, contexto, opcoes)?.texto ?? null;

/** true se o valor já está no formato atual com a chave atual (nada a regravar). */
export const estaAtualizado = (guardado, contexto) => {
  const d = decifrarDetalhado(guardado, contexto);
  return !!d && d.versao === 'v2' && d.chave === 'atual';
};

export const mascarar = (s) => (s ? `••••${String(s).slice(-4)}` : null);

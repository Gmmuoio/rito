// Segredos do escritório guardados no banco (chave de API da IA): cifrados com AES-256-GCM.
// A chave mestra fica só no servidor: RITO_CHAVE_SEGREDOS no .env (gere com: node -e "console.log(require('crypto').randomBytes(32).toString('base64'))").
// Sem ela, o Rito não aceita guardar chave de API (falha com mensagem clara) e a chave nunca volta para a tela.
import crypto from 'node:crypto';

const mestra = () => {
  const s = process.env.RITO_CHAVE_SEGREDOS;
  if (!s || s.length < 16) return null;
  return crypto.createHash('sha256').update(s).digest(); // aceita qualquer texto longo; vira 32 bytes
};
export const podeGuardarSegredos = () => !!mestra();

export function cifrar(texto) {
  const k = mestra();
  if (!k) throw Object.assign(new Error('Para guardar chaves de API, defina RITO_CHAVE_SEGREDOS no .env do servidor (veja .env.example).'), { status: 503 });
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', k, iv);
  const dados = Buffer.concat([c.update(String(texto), 'utf8'), c.final()]);
  return `v1:${iv.toString('base64')}:${c.getAuthTag().toString('base64')}:${dados.toString('base64')}`;
}

export function decifrar(guardado) {
  const k = mestra();
  if (!k || !guardado) return null;
  try {
    const [v, iv, tag, dados] = String(guardado).split(':');
    if (v !== 'v1') return null;
    const d = crypto.createDecipheriv('aes-256-gcm', k, Buffer.from(iv, 'base64'));
    d.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([d.update(Buffer.from(dados, 'base64')), d.final()]).toString('utf8');
  } catch {
    return null; // chave mestra trocada ou dado corrompido: trata como "sem chave"
  }
}

export const mascarar = (s) => (s ? `••••${String(s).slice(-4)}` : null);

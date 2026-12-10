// Camada de segurança HTTP e proteção de cadastro (#29).
// - Re-exporta cabecalhosSeguranca() e verificarSetupTokenCadastro() de http.js (zero ciclo de imports).
// - Limite de escrita separado: por IP nas rotas públicas e por usuário/conta nas rotas logadas,
//   sem bloquear integração WAHA, webhook público do WhatsApp nem o coletor do token.
import { excedeu, ipDe } from './auth.js';
import { cabecalhosSeguranca, falha, verificarSetupTokenCadastro } from './http.js';

export { cabecalhosSeguranca, verificarSetupTokenCadastro };

const ROTAS_SEM_LIMITE_GLOBAL = [
  '/api/integracao/',
  '/api/publico/webhook-whatsapp',
  '/api/coletor/agente/',
];

export function limiteEscritaConfig(env = process.env) {
  const padrao = env.NODE_ENV === 'production' ? 120 : 600;
  const bruto = env.RATE_LIMIT_ESCRITA === undefined ? '' : String(env.RATE_LIMIT_ESCRITA).trim();
  // Variável ausente ou vazia (como no .env.example) mantém o padrão; apenas "0" explícito desliga.
  if (!bruto) return padrao;
  const n = Number(bruto);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function isentoDeLimiteGlobal(caminho) {
  return ROTAS_SEM_LIMITE_GLOBAL.some((p) => String(caminho || '').startsWith(p));
}

export function verificarLimiteEscritaPublico(req, caminho = '') {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || isentoDeLimiteGlobal(caminho)) return;
  const limite = limiteEscritaConfig();
  if (limite <= 0) return;
  if (excedeu(`escrita:ip:${ipDe(req)}`, limite, 1)) {
    falha(429, 'Muitas requisições de escrita em sequência. Aguarde um minuto e tente novamente.');
  }
}

export function verificarLimiteEscritaUsuario(req, usuario, caminho = '') {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || isentoDeLimiteGlobal(caminho)) return;
  const limite = limiteEscritaConfig();
  if (limite <= 0) return;
  const chave = usuario ? `escrita:u:${usuario.conta_id}:${usuario.id}` : `escrita:ip:${ipDe(req)}`;
  if (excedeu(chave, limite, 1)) {
    falha(429, 'Muitas requisições de escrita em sequência. Aguarde um minuto e tente novamente.');
  }
}

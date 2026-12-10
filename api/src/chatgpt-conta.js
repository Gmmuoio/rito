// ChatGPT com a conta do escritório (EXPERIMENTAL): "entrar com o ChatGPT" por código de dispositivo, como o Codex.
//
// Fluxo (o mesmo do Koharu, Apache-2.0, que usa o login do Codex):
//   1. pede um código à OpenAI; 2. o responsável abre auth.openai.com/codex/device e digita o código, na conta dele;
//   3. o servidor consulta até ser aprovado e troca por tokens (guardados cifrados, src/segredos.js);
//   4. a IA chama chatgpt.com/backend-api/codex/responses com esses tokens, usando a assinatura do ChatGPT;
//   5. o token é renovado sozinho quando vence.
//
// ATENÇÃO: não é uma API oficial para outros aplicativos. Usa a identificação do aplicativo Codex da OpenAI, pode parar de
// funcionar sem aviso e a OpenAI pode bloquear a conta. O resumo do processo passa pela conta pessoal de quem entrou.
// Desligue no servidor inteiro com IA_CONTA_CHATGPT=0.
import crypto from 'node:crypto';
import { comConta, linha, query } from './db.js';
import { cifrar, decifrar, podeGuardarSegredos, CONTEXTO } from './segredos.js';

const AUTH = 'https://auth.openai.com';
const CLIENT_ID = 'app_EMoamEEZ73f0CkXaXp7hrann';            // aplicativo Codex (o mesmo que o Koharu usa)
const REDIRECT = 'https://auth.openai.com/deviceauth/callback'; // identificador do fluxo de dispositivo (não é um endereço nosso)
const RESPOSTAS = 'https://chatgpt.com/backend-api/codex/responses';
const MODELOS = 'https://chatgpt.com/backend-api/codex/models?client_version=0.146.0';
const VALIDADE_LOGIN_MS = 15 * 60000;
const CLAIM_AUTH = 'https://api.openai.com/auth';
const CLAIM_PERFIL = 'https://api.openai.com/profile';

export const contaChatgptLigada = () => process.env.IA_CONTA_CHATGPT !== '0';

let fetchConta = (...a) => fetch(...a); // trocado nos testes
export function _definirFetchConta(fn) { fetchConta = fn; }

const erro = (msg, status = 400, detalhe) => Object.assign(new Error(msg), { status, detalhe });
async function exigirOk(r, etapa) {
  if (r.ok) return r;
  const corpo = (await r.text().catch(() => '')).slice(0, 300);
  throw erro(`ChatGPT (${etapa}): ${r.status === 401 || r.status === 403 ? 'acesso negado' : r.status === 429 ? 'limite de uso da conta atingido' : `erro ${r.status}`}`, 502, corpo);
}

function jwt(t) {
  try { return JSON.parse(Buffer.from(String(t).split('.')[1], 'base64url').toString('utf8')); } catch { return null; }
}
function lerTokens(resp) {
  const claims = jwt(resp.access_token) || jwt(resp.id_token);
  const auth = claims?.[CLAIM_AUTH];
  if (!auth?.chatgpt_account_id) throw erro('ChatGPT: o login não trouxe uma conta do ChatGPT.', 502);
  const expira = resp.expires_in ? Date.now() + resp.expires_in * 1000 : (jwt(resp.access_token)?.exp || 0) * 1000;
  if (!expira) throw erro('ChatGPT: o login não trouxe a validade do acesso.', 502);
  return {
    tokens: { access: resp.access_token, refresh: resp.refresh_token, id: resp.id_token || null, expira_ms: expira },
    conta: { id: auth.chatgpt_account_id, plano: auth.chatgpt_plan_type || null, email: claims?.[CLAIM_PERFIL]?.email || null },
  };
}

// grava os tokens (cifrados) na configuração de IA do escritório atual (dentro de comConta)
async function guardar({ tokens, conta }) {
  const salva = (await linha('SELECT ia FROM wa_conexoes'))?.ia || {};
  const contaId = (await linha('SELECT conta_atual() AS id')).id;
  const ia = { ...salva, conta_cifrada: cifrar(JSON.stringify(tokens), CONTEXTO.chatgptConta(contaId)), conta_id: conta.id, conta_email: conta.email, conta_plano: conta.plano, conta_em: new Date().toISOString() };
  await query(`INSERT INTO wa_conexoes (ia) VALUES ($1) ON CONFLICT (conta_id) DO UPDATE SET ia = EXCLUDED.ia, atualizado_em = now()`, [JSON.stringify(ia)]);
}

export async function sairDaConta() {
  const salva = (await linha('SELECT ia FROM wa_conexoes'))?.ia || {};
  for (const k of ['conta_cifrada', 'conta_id', 'conta_email', 'conta_plano', 'conta_em']) delete salva[k];
  if (salva.provedor === 'chatgpt_conta') { salva.provedor = 'ollama'; salva.aceite_nuvem = false; delete salva.modelo; }
  await query(`UPDATE wa_conexoes SET ia = $1, atualizado_em = now()`, [JSON.stringify(salva)]);
}

// ---------- login por código de dispositivo ----------
const logins = new Map(); // escritório → { situacao, codigo, url, expira, erro }

export async function iniciarLogin(contaId) {
  if (!contaChatgptLigada()) throw erro('O login com a conta do ChatGPT está desligado neste servidor (IA_CONTA_CHATGPT=0).', 403);
  if (!podeGuardarSegredos()) throw erro('Para entrar com a conta, defina RITO_CHAVE_SEGREDOS no .env do servidor.', 503);
  const atual = logins.get(contaId);
  if (atual?.situacao === 'aguardando' && Date.now() < atual.expira) return situacaoLogin(contaId);
  const r = await exigirOk(await fetchConta(`${AUTH}/api/accounts/deviceauth/usercode`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ client_id: CLIENT_ID }), signal: AbortSignal.timeout(20000),
  }), 'pedir código');
  const v = await r.json();
  const codigo = v.user_code || v.usercode;
  if (!v.device_auth_id || !codigo) throw erro('ChatGPT: resposta sem código de acesso.', 502);
  const login = { situacao: 'aguardando', codigo, id: v.device_auth_id, url: `${AUTH}/codex/device`, intervalo: Math.max(1, Number(v.interval) || 5) * 1000, expira: Date.now() + VALIDADE_LOGIN_MS, erro: null };
  logins.set(contaId, login);
  aguardarAprovacao(contaId, login); // em segundo plano
  return situacaoLogin(contaId);
}

async function aguardarAprovacao(contaId, login) {
  while (logins.get(contaId) === login && login.situacao === 'aguardando') {
    if (Date.now() > login.expira) { login.situacao = 'expirado'; return; }
    await new Promise((ok) => setTimeout(ok, login.intervalo).unref?.());
    try {
      const r = await fetchConta(`${AUTH}/api/accounts/deviceauth/token`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(20000),
        body: JSON.stringify({ device_auth_id: login.id, user_code: login.codigo }),
      });
      if (r.status === 403 || r.status === 404) continue; // ainda não aprovado
      await exigirOk(r, 'aprovação');
      const { authorization_code: code, code_verifier: verifier } = await r.json();
      const t = await exigirOk(await fetchConta(`${AUTH}/oauth/token`, {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(20000),
        body: new URLSearchParams({ grant_type: 'authorization_code', client_id: CLIENT_ID, code, code_verifier: verifier, redirect_uri: REDIRECT }),
      }), 'concluir login');
      const lido = lerTokens(await t.json());
      await comConta(contaId, () => guardar(lido));
      Object.assign(login, { situacao: 'conectado', email: lido.conta.email, plano: lido.conta.plano });
      return;
    } catch (e) {
      login.situacao = 'erro'; login.erro = e.message;
      return;
    }
  }
}

export function situacaoLogin(contaId) {
  const l = logins.get(contaId);
  if (!l) return { situacao: 'nenhum' };
  return { situacao: l.situacao, codigo: l.situacao === 'aguardando' ? l.codigo : null, url: l.url,
    expira_em: new Date(l.expira).toISOString(), erro: l.erro, email: l.email || null, plano: l.plano || null };
}
export function cancelarLogin(contaId) { logins.delete(contaId); }

// ---------- sessão (renova o acesso quando vence) ----------
const renovando = new Map();
async function sessao(cfg, { forcar = false } = {}) {
  const t = cfg.conta;
  if (!t?.access) throw erro('ChatGPT: entre com a conta primeiro.');
  if (!forcar && t.expira_ms > Date.now() + 60000) return t;
  const chave = cfg.conta_id;
  if (!renovando.has(chave)) {
    renovando.set(chave, (async () => {
      const r = await exigirOk(await fetchConta(`${AUTH}/oauth/token`, {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(20000),
        body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: t.refresh, client_id: CLIENT_ID }),
      }), 'renovar acesso');
      const lido = lerTokens(await r.json());
      if (!lido.tokens.refresh) lido.tokens.refresh = t.refresh;
      await guardar(lido); // dentro da conta atual (a IA roda dentro de comConta)
      return lido.tokens;
    })().finally(() => renovando.delete(chave)));
  }
  cfg.conta = await renovando.get(chave);
  return cfg.conta;
}

const cabecalhos = (t, cfg) => ({ Authorization: `Bearer ${t.access}`, 'chatgpt-account-id': cfg.conta_id, originator: 'rito' });

// ---------- chamada ----------
export async function chamarChatgptConta(cfg, { sistema, usuario }) {
  const id = crypto.randomUUID();
  const corpo = JSON.stringify({
    model: cfg.modelo, instructions: sistema, store: false, stream: true,
    input: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: usuario }] }],
    tools: [], tool_choice: 'auto', parallel_tool_calls: false,
    reasoning: { effort: 'low', summary: 'auto' }, text: { verbosity: 'low' }, include: [], prompt_cache_key: id,
  });
  const enviar = async (t) => fetchConta(RESPOSTAS, {
    method: 'POST', body: corpo, signal: AbortSignal.timeout(cfg.tempoMs || 60000),
    headers: { ...cabecalhos(t, cfg), 'Content-Type': 'application/json', 'OpenAI-Beta': 'responses=experimental', accept: 'text/event-stream', session_id: id, 'x-client-request-id': id },
  });
  let r = await enviar(await sessao(cfg));
  if (r.status === 401) r = await enviar(await sessao(cfg, { forcar: true }));
  await exigirOk(r, 'resposta');
  return lerEventos(await r.text());
}

// resposta em eventos (SSE): junta os pedaços de texto até "response.completed"
export function lerEventos(bruto) {
  let texto = '', fim = false;
  for (const linhaEv of String(bruto).split(/\r?\n/)) {
    if (!linhaEv.startsWith('data:')) continue;
    const dado = linhaEv.slice(5).trim();
    if (!dado || dado === '[DONE]') continue;
    let ev; try { ev = JSON.parse(dado); } catch { continue; }
    if (ev.type === 'response.output_text.delta' && typeof ev.delta === 'string') texto += ev.delta;
    else if (ev.type === 'response.completed' || ev.type === 'response.done') {
      fim = true;
      if (!texto) texto = (ev.response?.output || []).flatMap((o) => o.content || []).filter((c) => c.type === 'output_text').map((c) => c.text).join('');
    } else if (['response.failed', 'response.incomplete', 'error'].includes(ev.type)) {
      throw erro(`ChatGPT: ${ev.response?.error?.message || ev.error?.message || ev.message || 'a resposta falhou'}`, 502);
    }
  }
  if (!fim) throw erro('ChatGPT: a resposta terminou no meio.', 502);
  return texto;
}

export async function modelosDaConta(cfg) {
  const pedir = async (t) => fetchConta(MODELOS, { headers: { ...cabecalhos(t, cfg), accept: 'application/json' }, signal: AbortSignal.timeout(20000) });
  let r = await pedir(await sessao(cfg));
  if (r.status === 401) r = await pedir(await sessao(cfg, { forcar: true }));
  await exigirOk(r, 'listar modelos');
  const j = await r.json();
  return (j.models || []).filter((m) => (m.visibility || 'list').toLowerCase() === 'list' && m.show_in_picker !== false)
    .map((m) => String(m.slug || m.id || '').trim()).filter(Boolean);
}

export const decifrarConta = (guardado, contaId) => { const s = decifrar(guardado, CONTEXTO.chatgptConta(contaId)); try { return s ? JSON.parse(s) : null; } catch { return null; } };

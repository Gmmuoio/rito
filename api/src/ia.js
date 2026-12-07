// IA do assistente do WhatsApp. Cada escritório escolhe o provedor (Ajustes do WhatsApp):
//   ollama (padrão) → roda no próprio servidor, grátis, nada sai da máquina (https://ollama.com, MIT; modelo qwen3:4b, Apache-2.0)
//   gemini          → Gemini API (Google). Tem plano gratuito; nele o Google pode usar o conteúdo para melhorar produtos
//   claude          → Claude API (Anthropic). Pago por uso
//   openai          → ChatGPT API (OpenAI). Pago por uso
//   nenhum          → sem IA: vai o texto-modelo montado com os dados (já é correto)
// Provedor na nuvem só depois de o dono aceitar que o resumo do processo (sem o nome do cliente) sai do servidor.
// A chave de API fica cifrada no banco (src/segredos.js) ou no .env (ANTHROPIC_API_KEY, OPENAI_API_KEY, GEMINI_API_KEY).
//
// A IA nunca é a fonte da informação: ela só REESCREVE em linguagem simples um texto que o Rito montou com os dados
// do processo. Se a resposta trouxer algum número que não estava no texto original (data, valor, prazo inventado),
// é descartada e vai o texto-modelo. Todas as chamadas são HTTP direto (sem SDK), iguais para os quatro provedores.
import { linha } from './db.js';
import { decifrar, mascarar } from './segredos.js';
import { chamarChatgptConta, decifrarConta, contaChatgptLigada } from './chatgpt-conta.js';

export const PROVEDORES = {
  ollama: { nome: 'Ollama (no servidor, grátis)', modelo: 'qwen3:4b', nuvem: false, chave: false, custo: 'grátis; roda no servidor do escritório' },
  gemini: { nome: 'Gemini API (Google)', modelo: 'gemini-2.5-flash', nuvem: true, chave: true, env: 'GEMINI_API_KEY',
    custo: 'tem plano gratuito (chave em aistudio.google.com); no gratuito o Google pode usar o conteúdo para melhorar os produtos' },
  claude: { nome: 'Claude API (Anthropic)', modelo: 'claude-opus-5-5', nuvem: true, chave: true, env: 'ANTHROPIC_API_KEY', custo: 'pago por uso (chave em platform.claude.com)' },
  openai: { nome: 'ChatGPT API (OpenAI)', modelo: 'gpt-5-mini', nuvem: true, chave: true, env: 'OPENAI_API_KEY', custo: 'pago por uso (chave em platform.openai.com)' },
  chatgpt_conta: { nome: 'ChatGPT com a sua conta', modelo: 'gpt-5', nuvem: true, chave: false, conta: true, experimental: true,
    custo: 'usa a assinatura do ChatGPT (Plus/Pro). Não é oficial para outros apps: pode parar de funcionar e a OpenAI pode bloquear a conta' },
  nenhum: { nome: 'Sem IA (texto-modelo)', modelo: '', nuvem: false, chave: false, custo: 'grátis' },
};

const provedorPadrao = () => (process.env.IA_PROVEDOR in PROVEDORES ? process.env.IA_PROVEDOR : 'ollama');

// configuração pronta para chamar (sem banco: usa só o .env)
export function iaDoAmbiente(provedor = provedorPadrao()) {
  const p = PROVEDORES[provedor] || PROVEDORES.ollama;
  return {
    provedor, modelo: provedor === 'ollama' ? (process.env.IA_MODELO || p.modelo) : p.modelo, chave: p.env ? process.env[p.env] || null : null,
    url: (process.env.OLLAMA_URL || 'http://127.0.0.1:11434').replace(/\/+$/, ''), aceite_nuvem: false, tempoMs: Number(process.env.IA_TEMPO_MS) || 60000,
  };
}

// configuração do escritório atual (dentro de comConta)
export async function lerIa() {
  const salva = (await linha('SELECT ia FROM wa_conexoes'))?.ia || {};
  const provedor = salva.provedor in PROVEDORES ? salva.provedor : provedorPadrao();
  const base = iaDoAmbiente(provedor);
  return { ...base, modelo: salva.modelo || base.modelo, chave: decifrar(salva.chave_cifrada) || base.chave,
    chave_do_ambiente: !salva.chave_cifrada && !!base.chave, chave_fim: salva.chave_fim || null, aceite_nuvem: !!salva.aceite_nuvem,
    conta: decifrarConta(salva.conta_cifrada), conta_id: salva.conta_id || null, conta_email: salva.conta_email || null, conta_plano: salva.conta_plano || null };
}

export const apresentarIa = (cfg) => ({
  provedor: cfg.provedor, modelo: cfg.modelo, nuvem: PROVEDORES[cfg.provedor].nuvem, aceite_nuvem: cfg.aceite_nuvem,
  chave: cfg.chave_fim ? `••••${cfg.chave_fim}` : cfg.chave_do_ambiente ? `${mascarar(cfg.chave)} (do .env)` : null,
  pronta: cfg.provedor === 'nenhum' || cfg.provedor === 'ollama' || ((cfg.provedor === 'chatgpt_conta' ? !!cfg.conta : !!cfg.chave) && cfg.aceite_nuvem),
  conta_chatgpt: cfg.conta ? { email: cfg.conta_email, plano: cfg.conta_plano } : null,
});

// ---------- chamada a cada provedor (HTTP direto) ----------
const json = (r) => r.json().catch(() => ({}));
async function falhaHttp(r, quem) {
  const corpo = await r.text().catch(() => '');
  const motivo = r.status === 401 || r.status === 403 ? 'chave inválida ou sem acesso ao modelo' : r.status === 429 ? 'limite de uso atingido' : r.status === 404 ? 'modelo não encontrado' : `erro ${r.status}`;
  throw Object.assign(new Error(`${quem}: ${motivo}`), { detalhe: corpo.slice(0, 300) });
}

const CHAMADAS = {
  async ollama(cfg, { sistema, usuario }, fetchFn) {
    const r = await fetchFn(`${cfg.url}/api/chat`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(cfg.tempoMs),
      body: JSON.stringify({ model: cfg.modelo, stream: false, think: false, options: { temperature: 0.2, num_predict: 500 },
        messages: [{ role: 'system', content: sistema }, { role: 'user', content: usuario }] }),
    });
    if (!r.ok) await falhaHttp(r, 'Ollama');
    return (await json(r))?.message?.content;
  },

  // Claude Messages API. Modelos que pensam sempre: o esforço baixo basta para reescrever um texto curto.
  // fallbacks "default": se o modelo recusar por engano, a própria API tenta outro modelo (só nos modelos que aceitam).
  async claude(cfg, { sistema, usuario }, fetchFn) {
    const comFallback = /^claude-(fable-5-[12]|opus-5|sonnet-5-5)/.test(cfg.modelo);
    const comEsforco = /^claude-(fable|opus-5|opus-4-[678]|sonnet-5|haiku-5)/.test(cfg.modelo);
    const r = await fetchFn('https://api.anthropic.com/v1/messages', {
      method: 'POST', signal: AbortSignal.timeout(cfg.tempoMs),
      headers: { 'Content-Type': 'application/json', 'x-api-key': cfg.chave, 'anthropic-version': '2026-10-21',
        ...(comFallback ? { 'anthropic-beta': 'server-side-fallback-2026-07-01' } : {}) },
      body: JSON.stringify({ model: cfg.modelo, max_tokens: 16000, system: sistema, messages: [{ role: 'user', content: usuario }],
        ...(comEsforco ? { output_config: { effort: 'low' } } : {}), ...(comFallback ? { fallbacks: 'default' } : {}) }),
    });
    if (!r.ok) await falhaHttp(r, 'Claude API');
    const j = await json(r);
    if (j.stop_reason === 'refusal') throw new Error('Claude API: recusou o pedido');
    return (j.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
  },

  async openai(cfg, { sistema, usuario }, fetchFn) {
    const r = await fetchFn('https://api.openai.com/v1/chat/completions', {
      method: 'POST', signal: AbortSignal.timeout(cfg.tempoMs),
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.chave}` },
      body: JSON.stringify({ model: cfg.modelo, max_completion_tokens: 4000,
        messages: [{ role: 'system', content: sistema }, { role: 'user', content: usuario }] }),
    });
    if (!r.ok) await falhaHttp(r, 'ChatGPT API');
    return (await json(r))?.choices?.[0]?.message?.content;
  },

  chatgpt_conta: (cfg, prompt) => chamarChatgptConta(cfg, prompt),

  async gemini(cfg, { sistema, usuario }, fetchFn) {
    const r = await fetchFn(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cfg.modelo)}:generateContent`, {
      method: 'POST', signal: AbortSignal.timeout(cfg.tempoMs),
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cfg.chave },
      body: JSON.stringify({ systemInstruction: { parts: [{ text: sistema }] }, contents: [{ role: 'user', parts: [{ text: usuario }] }],
        generationConfig: { temperature: 0.2, maxOutputTokens: 1500, ...(/flash/.test(cfg.modelo) ? { thinkingConfig: { thinkingBudget: 0 } } : {}) } }),
    });
    if (!r.ok) await falhaHttp(r, 'Gemini API');
    return ((await json(r))?.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
  },
};

// erro de rede em linguagem de gente (o de HTTP já vem explicado por falhaHttp)
function explicar(e, cfg) {
  const nome = PROVEDORES[cfg.provedor].nome;
  if (e.name === 'TimeoutError' || e.name === 'AbortError') return new Error(`${nome}: demorou mais de ${Math.round(cfg.tempoMs / 1000)} s para responder.`);
  if (e instanceof TypeError || /fetch failed|ECONNREFUSED|ENOTFOUND/.test(e.message)) {
    return new Error(cfg.provedor === 'ollama'
      ? `O Ollama não respondeu em ${cfg.url}. Instale em ollama.com e rode "ollama pull ${cfg.modelo}" no servidor.`
      : `${nome}: sem conexão com a internet ou com o serviço.`);
  }
  return e;
}

const falhouEm = new Map(); // provedor+modelo → quando falhou (não fica esperando a cada mensagem)
const PAUSA_APOS_FALHA_MS = 5 * 60000;

// Devolve o texto gerado ou null (sem IA, não configurada, fora do ar). Com { lancarErro: true }, lança o erro (botão "Testar").
export async function gerarTexto({ sistema, usuario }, { fetchFn = fetch, cfg = iaDoAmbiente(), ignorarPausa = false, lancarErro = false } = {}) {
  if (cfg.provedor === 'nenhum') return null;
  const p = PROVEDORES[cfg.provedor];
  if (p.chave && !cfg.chave) { if (lancarErro) throw new Error(`${p.nome}: falta a chave de API.`); return null; }
  if (p.conta && (!cfg.conta || !contaChatgptLigada())) { if (lancarErro) throw new Error(contaChatgptLigada() ? `${p.nome}: entre com a conta primeiro.` : 'O login com a conta do ChatGPT está desligado neste servidor.'); return null; }
  if (p.nuvem && !cfg.aceite_nuvem) { if (lancarErro) throw new Error(`${p.nome}: o responsável ainda não autorizou enviar dados para a nuvem.`); return null; }
  const chave = `${cfg.provedor}:${cfg.modelo}`;
  if (!ignorarPausa && Date.now() - (falhouEm.get(chave) || 0) < PAUSA_APOS_FALHA_MS) return null;
  try {
    const texto = String((await CHAMADAS[cfg.provedor](cfg, { sistema, usuario }, fetchFn).catch((e) => { throw explicar(e, cfg); })) || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
    falhouEm.delete(chave);
    return texto || null;
  } catch (e) {
    falhouEm.set(chave, Date.now());
    if (lancarErro) throw e;
    console.warn(`IA indisponível (${e.message}). Usando o texto-modelo.`);
    return null;
  }
}

export function _zerarPausaIa() { falhouEm.clear(); }

// Todos os números da resposta precisam existir no texto original (barra datas, prazos e valores inventados).
export function respostaConfiavel(original, gerado, { max = 1200 } = {}) {
  if (!gerado || gerado.length > max) return false;
  const numeros = (s) => (s.match(/\d+/g) || []).map((n) => String(Number(n))); // "04" e "4" são o mesmo número
  const permitidos = new Set(numeros(original));
  if (!numeros(gerado).every((n) => permitidos.has(n))) return false;
  // o número de cada processo tem que continuar lá (o cliente pode ter mais de um)
  const cnj = /\d{7}-\d{2}\.\d{4}\.\d\.\d{2}\.\d{4}/g;
  if (!(original.match(cnj) || []).every((n) => gerado.includes(n))) return false;
  // promessa de resultado ou conselho: não pode
  if (/\b(vai ganhar|vai perder|garant|com certeza ganha|recomendo que|aconselho)/i.test(gerado)) return false;
  return true;
}

export const SISTEMA_RESUMO = [
  'Você reescreve, em português do Brasil simples e acolhedor, o resumo do andamento de um processo judicial para o cliente de um escritório de advocacia.',
  'Regras obrigatórias:',
  '- Use SOMENTE as informações do texto recebido. Não invente datas, números, valores, prazos, nomes ou próximos passos.',
  '- Não dê opinião nem conselho jurídico, não diga chances de ganhar ou perder.',
  '- Explique termos jurídicos em palavras do dia a dia.',
  '- No máximo 7 linhas, sem markdown, sem asteriscos, sem título.',
  '- Mantenha o número do processo e as datas exatamente como estão.',
].join('\n');

// Reescreve o texto-modelo; devolve { texto, fonte: 'ia' | 'modelo' }.
// Provedor na nuvem não recebe o nome do cliente.
export async function reescreverParaCliente(textoModelo, { primeiroNome, fetchFn, cfg } = {}) {
  const conf = cfg || iaDoAmbiente();
  const nome = PROVEDORES[conf.provedor]?.nuvem ? '' : primeiroNome;
  const gerado = await gerarTexto({ sistema: SISTEMA_RESUMO, usuario: `${nome ? `Nome do cliente: ${nome}\n` : ''}Texto:\n${textoModelo}` }, { fetchFn, cfg: conf });
  if (gerado && respostaConfiavel(textoModelo, gerado)) return { texto: gerado, fonte: 'ia' };
  return { texto: textoModelo, fonte: 'modelo' };
}

// export para compatibilidade
export const iaConfig = () => iaDoAmbiente();

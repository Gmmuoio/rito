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
import { linha, ctx } from './db.js';
import { decifrar, mascarar, CONTEXTO } from './segredos.js';
import { chamarChatgptConta, decifrarConta, contaChatgptLigada } from './chatgpt-conta.js';
import { chamarClaudeConta, contaClaudeLigada } from './claude-conta.js';

export const PROVEDORES = {
  ollama: { nome: 'Ollama (no servidor, grátis)', modelo: 'qwen3:4b', nuvem: false, chave: false, custo: 'grátis; roda no servidor do escritório' },
  gemini: { nome: 'Gemini API (Google)', modelo: 'gemini-2.5-flash', nuvem: true, chave: true, env: 'GEMINI_API_KEY',
    custo: 'tem plano gratuito (chave em aistudio.google.com); no gratuito o Google pode usar o conteúdo para melhorar os produtos' },
  claude: { nome: 'Claude API (Anthropic)', modelo: 'claude-opus-5-5', nuvem: true, chave: true, env: 'ANTHROPIC_API_KEY', custo: 'pago por uso (chave em platform.claude.com)' },
  openai: { nome: 'ChatGPT API (OpenAI)', modelo: 'gpt-5-mini', nuvem: true, chave: true, env: 'OPENAI_API_KEY', custo: 'pago por uso (chave em platform.openai.com)' },
  chatgpt_conta: { nome: 'ChatGPT com a sua conta', modelo: 'gpt-5', nuvem: true, chave: false, conta: true, experimental: true,
    custo: 'usa a assinatura do ChatGPT (Plus/Pro). Não é oficial para outros apps: pode parar de funcionar e a OpenAI pode bloquear a conta' },
  claude_conta: { nome: 'Claude com a sua conta (Claude Code)', modelo: 'sonnet', nuvem: true, chave: false, conta: true, experimental: true,
    custo: 'usa a sua assinatura claude.ai (Pro/Max) pelo Claude Code, sem chave de API. Não é oficial para outros apps: pode parar de funcionar e a Anthropic pode limitar a conta' },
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
  const linhaIa = await linha('SELECT conta_id, ia FROM wa_conexoes');
  const salva = linhaIa?.ia || {};
  const contaId = linhaIa?.conta_id;
  const provedor = salva.provedor in PROVEDORES ? salva.provedor : provedorPadrao();
  const base = iaDoAmbiente(provedor);
  return { ...base, modelo: salva.modelo || base.modelo, chave: decifrar(salva.chave_cifrada, CONTEXTO.iaChave(contaId)) || base.chave,
    chave_do_ambiente: !salva.chave_cifrada && !!base.chave, chave_fim: salva.chave_fim || null, aceite_nuvem: !!salva.aceite_nuvem,
    conta: decifrarConta(salva.conta_cifrada, contaId), conta_id: salva.conta_id || null, conta_email: salva.conta_email || null, conta_plano: salva.conta_plano || null,
    conta_claude: salva.conta_claude || null };
}

// provedor por conta (sem chave): "ligado" quando a conta está conectada
const contaConectada = (cfg) => (cfg.provedor === 'claude_conta' ? !!cfg.conta_claude : !!cfg.conta);

export const apresentarIa = (cfg) => ({
  provedor: cfg.provedor, modelo: cfg.modelo, nuvem: PROVEDORES[cfg.provedor].nuvem, aceite_nuvem: cfg.aceite_nuvem,
  chave: cfg.chave_fim ? `••••${cfg.chave_fim}` : cfg.chave_do_ambiente ? `${mascarar(cfg.chave)} (do .env)` : null,
  pronta: cfg.provedor === 'nenhum' || cfg.provedor === 'ollama' || ((PROVEDORES[cfg.provedor].conta ? contaConectada(cfg) : !!cfg.chave) && cfg.aceite_nuvem),
  conta_chatgpt: cfg.conta ? { email: cfg.conta_email, plano: cfg.conta_plano } : null,
  conta_claude: cfg.conta_claude ? { plano: cfg.conta_claude.plano || null } : null,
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
      body: JSON.stringify({ model: cfg.modelo, max_tokens: 4000, system: sistema, messages: [{ role: 'user', content: usuario }],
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

  claude_conta: (cfg, prompt) => chamarClaudeConta(cfg, prompt),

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

const falhouEm = new Map(); // escritório+provedor+modelo → quando falhou (não fica esperando a cada mensagem)
const PAUSA_APOS_FALHA_MS = 5 * 60000;

// Devolve o texto gerado ou null (sem IA, não configurada, fora do ar). Com { lancarErro: true }, lança o erro (botão "Testar").
export async function gerarTexto({ sistema, usuario }, { fetchFn = fetch, cfg = iaDoAmbiente(), ignorarPausa = false, lancarErro = false } = {}) {
  if (cfg.provedor === 'nenhum') return null;
  const p = PROVEDORES[cfg.provedor];
  if (p.chave && !cfg.chave) { if (lancarErro) throw new Error(`${p.nome}: falta a chave de API.`); return null; }
  if (p.conta) {
    const ehClaude = cfg.provedor === 'claude_conta';
    const ligadoNoServidor = ehClaude ? contaClaudeLigada() : contaChatgptLigada();
    const conectada = ehClaude ? !!cfg.conta_claude : !!cfg.conta;
    if (!conectada || !ligadoNoServidor) {
      if (lancarErro) throw new Error(ligadoNoServidor ? `${p.nome}: entre com a conta primeiro.`
        : `O login com a conta ${ehClaude ? 'da Claude' : 'do ChatGPT'} está desligado neste servidor.`);
      return null;
    }
  }
  if (p.nuvem && !cfg.aceite_nuvem) { if (lancarErro) throw new Error(`${p.nome}: o responsável ainda não autorizou enviar dados para a nuvem.`); return null; }
  // a pausa é por escritório: a chave inválida de um não derruba a IA dos outros
  const chave = `${ctx()?.contaId || 0}:${cfg.provedor}:${cfg.modelo}`;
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

const MESES_PT = {
  janeiro: 1, fevereiro: 2, marco: 3, abril: 4, maio: 5, junho: 6,
  julho: 7, agosto: 8, setembro: 9, outubro: 10, novembro: 11, dezembro: 12,
};
const UNIDADES_EXT = {
  zero: 0, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9,
  dez: 10, onze: 11, doze: 12, treze: 13, quatorze: 14, catorze: 14, quinze: 15,
  dezesseis: 16, dezessete: 17, dezoito: 18, dezenove: 19,
};
const DEZENAS_EXT = { vinte: 20, trinta: 30, quarenta: 40, cinquenta: 50, sessenta: 60, setenta: 70, oitenta: 80, noventa: 90 };
const CENTENAS_EXT = {
  cem: 100, cento: 100, duzentos: 200, duzentas: 200, trezentos: 300, trezentas: 300,
  quatrocentos: 400, quatrocentas: 400, quinhentos: 500, quinhentas: 500,
  seiscentos: 600, seiscentas: 600, setecentos: 700, setecentas: 700,
  oitocentos: 800, oitocentas: 800, novecentos: 900, novecentas: 900,
};
const MEDIDAS_UM = new Set(['dia', 'dias', 'mes', 'meses', 'ano', 'anos', 'semana', 'semanas', 'hora', 'horas', 'parcela', 'parcelas', 'real', 'reais', 'mil']);

function extrairNumerosComExtenso(texto) {
  const out = (String(texto || '').match(/\d+/g) || []).map((n) => String(Number(n)));
  const limpo = String(texto || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const toks = limpo.match(/[a-z]+/g) || [];
  for (let i = 0; i < toks.length;) {
    const t = toks[i];
    if (t in MESES_PT) { out.push(String(MESES_PT[t])); i++; continue; }
    if ((t === 'um' || t === 'uma') && i + 1 < toks.length && MEDIDAS_UM.has(toks[i + 1])) {
      if (toks[i + 1] === 'mil') { out.push('1000'); i += 2; continue; }
      out.push('1'); i++; continue;
    }
    let val = 0, usado = 0;
    if (t in CENTENAS_EXT) {
      val = CENTENAS_EXT[t]; usado = 1;
      if (i + 2 < toks.length && toks[i + 1] === 'e') {
        if (toks[i + 2] in DEZENAS_EXT) {
          val += DEZENAS_EXT[toks[i + 2]]; usado = 3;
          if (i + 4 < toks.length && toks[i + 3] === 'e' && toks[i + 4] in UNIDADES_EXT) { val += UNIDADES_EXT[toks[i + 4]]; usado = 5; }
        } else if (toks[i + 2] in UNIDADES_EXT) { val += UNIDADES_EXT[toks[i + 2]]; usado = 3; }
      }
    } else if (t in DEZENAS_EXT) {
      val = DEZENAS_EXT[t]; usado = 1;
      if (i + 2 < toks.length && toks[i + 1] === 'e' && toks[i + 2] in UNIDADES_EXT) { val += UNIDADES_EXT[toks[i + 2]]; usado = 3; }
    } else if (t in UNIDADES_EXT) { val = UNIDADES_EXT[t]; usado = 1; }
    else if (t === 'mil') { val = 1000; usado = 1; }
    if (usado > 0) {
      if (val !== 1000 && i + usado < toks.length && toks[i + usado] === 'mil') { val *= 1000; usado++; }
      out.push(String(val)); i += usado;
    } else i++;
  }
  return out;
}

// Todos os números da resposta (algarismos e por extenso) precisam existir no texto original (barra datas, prazos e valores inventados).
export function respostaConfiavel(original, gerado, { max = 1200 } = {}) {
  if (!gerado || gerado.length > max) return false;
  // dígito de largura total (０-９) ou outro sistema numérico: não aceita
  if (/[０-９٠-٩۰-۹]/.test(gerado)) return false;
  // cada número da resposta tem que aparecer INTEIRO no original (data inteira, valor inteiro, número do processo
  // inteiro): pedaços soltos do número do processo ou de uma data não viram números "permitidos"
  const tokens = (s) => (s.match(/\d[\d.,/:-]*\d|\d/g) || []).map((t) => t.replace(/[.,/:-]+$/, ''));
  const permitidos = new Set(tokens(original));
  // número solto vale se for parte de uma data ou valor do original ("04/12/2026" permite "4 de dezembro de 2026"),
  // mas nunca pedaço do número do processo (senão "8", "100", "2026" de um CNJ virariam números livres)
  const ehCnj = (t) => /^\d{7}-\d{2}\.\d{4}\.\d\.\d{2}\.\d{4}$/.test(t);
  const soltos = new Set(tokens(original).filter((t) => !ehCnj(t)).flatMap((t) => t.split(/[.,/:-]/)).filter(Boolean).map((n) => String(Number(n))));
  if (!tokens(gerado).every((t) => permitidos.has(t) || (/^\d+$/.test(t) && soltos.has(String(Number(t)))))) return false;
  // número por extenso: vale se o VALOR estiver no original ("quinze dias" para "15 dias"); inventado não ("trinta")
  // (sem o número do processo: pedaços dele, como o "8" de ".8.26.", não autorizam "oito dias")
  // (nem pedaços de data: o "4" e o "12" de 04/12/2026 não autorizam "quatro dias" nem "doze dias"). Os algarismos da
  // resposta já foram conferidos acima; aqui só contam os números ESCRITOS por extenso.
  const semCnj = (t) => t.replace(/\d{7}-\d{2}\.\d{4}\.\d\.\d{2}\.\d{4}/g, ' ');
  const MES = '(janeiro|fevereiro|mar[cç]o|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)';
  const semDatas = (t) => t
    .replace(/\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/g, ' ')
    .replace(new RegExp(`\\b(\\d{1,2}|primeiro)º?\\s+de\\s+${MES}(\\s+de\\s+\\d{4})?`, 'gi'), ' ')
    .replace(new RegExp(`\\b${MES}\\s+de\\s+\\d{4}`, 'gi'), ' ');
  const valoresOriginal = new Set(extrairNumerosComExtenso(semDatas(semCnj(original))));
  const porExtenso = semDatas(semCnj(gerado)).replace(/\d[\d.,/:-]*/g, ' ');
  if (!extrairNumerosComExtenso(porExtenso).every((n) => valoresOriginal.has(n))) return false;
  // o número de cada processo tem que continuar lá (o cliente pode ter mais de um)
  const cnj = /\d{7}-\d{2}\.\d{4}\.\d\.\d{2}\.\d{4}/g;
  if (!(original.match(cnj) || []).every((n) => gerado.includes(n))) return false;
  // promessa de resultado, palpite ou conselho: não pode
  if (/\b(causa ganha|vit[oó]ria garantida|sucesso garantido|100% de chance|recomendo que|aconselho|vai ganhar|vai perder|vamos ganhar|vamos vencer|vai vencer|garant|com certeza|certamente|boas? chances?|grandes? chances?|chance de|provavelmente|muito prov[aá]vel|fique tranquil|pode ficar tranquil|resultado favor[aá]vel|vai receber|vai sair (a|o) (sentença|decisão|pagamento|indeniza)|recomendo que|aconselho|sugiro que)/i.test(gerado)) return false;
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


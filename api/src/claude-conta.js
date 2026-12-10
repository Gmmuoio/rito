// Claude com a conta do escritório (EXPERIMENTAL): usa a assinatura claude.ai (Pro/Max) pelo Claude Code,
// sem chave de API — o mesmo esquema do ZapFlow (o Rito roda a CLI oficial já logada na conta e lê a resposta).
//
// Fluxo:
//   1. Instale o Claude Code no servidor (claude.com/code) e rode `claude auth login` uma vez, na conta claude.ai.
//   2. Em Configurações > WhatsApp > IA, conecte a conta: o Rito confere `claude auth status` e guarda só um marcador
//      (plano e quando). Nenhum segredo vai para o banco — as credenciais ficam no Claude Code, no próprio servidor.
//   3. A IA chama `claude -p --output-format json` em modo enxuto: sem ferramentas, sem MCP, sem configurações do
//      usuário e sem salvar sessão. As instruções do Rito substituem o prompt de sistema do Claude Code.
//
// ATENÇÃO: não é uma API oficial para outros aplicativos. Pode parar de funcionar sem aviso e a Anthropic pode limitar
// a conta. O resumo do processo (sem o nome do cliente) passa pela conta pessoal de quem conectou.
// Desligado por padrão: o login é um só no servidor (a conta de quem administra), então ligar vale para quem o
// administrador escolher: IA_CONTA_CLAUDE=1 e, de preferência, IA_CONTA_CLAUDE_CONTAS=1,4 (ids dos escritórios).
// Antes vinha ligado e qualquer escritório mandava resumo de processo e conversa de cliente pela conta pessoal de outra
// pessoa. Confira também os termos de uso da Anthropic para esse uso.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { linha, query } from './db.js';

const IS_WIN = process.platform === 'win32';
const TEMPO_CHAMADA_MS = Number(process.env.IA_CONTA_CLAUDE_TEMPO_MS) || 120000;
const PARALELO_MAX = Math.max(1, Number(process.env.IA_CONTA_CLAUDE_PARALELO) || 2);
export const MODELOS_CLAUDE_CONTA = ['haiku', 'sonnet', 'opus'];

const contasLiberadas = () => String(process.env.IA_CONTA_CLAUDE_CONTAS || '').split(',').map((s) => Number(s.trim())).filter((n) => n > 0);
/** Ligado no servidor (IA_CONTA_CLAUDE=1) e, com contaId, liberado para aquele escritório (IA_CONTA_CLAUDE_CONTAS vazio = todos). */
export const contaClaudeLigada = (contaId) => process.env.IA_CONTA_CLAUDE === '1'
  && (contaId === undefined || !contasLiberadas().length || contasLiberadas().includes(Number(contaId)));

// o processo do Claude Code recebe só o que precisa para achar o programa e o login (nunca a chave mestra dos segredos,
// o DATABASE_URL nem as chaves de API do .env)
const VARIAVEIS_DO_CLI = ['PATH', 'Path', 'PATHEXT', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'SystemRoot', 'SYSTEMROOT', 'ComSpec', 'TEMP', 'TMP', 'TMPDIR', 'LANG', 'LC_ALL', 'XDG_CONFIG_HOME', 'CLAUDE_CONFIG_DIR'];
const ambienteDoCli = () => Object.fromEntries(VARIAVEIS_DO_CLI.filter((k) => process.env[k] !== undefined).map((k) => [k, process.env[k]]));

const erro = (msg, status = 400, detalhe) => Object.assign(new Error(msg), { status, detalhe });

// ---------- onde está o Claude Code ----------
function quais(nome) {
  const r = spawnSync(IS_WIN ? 'where.exe' : 'which', [nome], { encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) return [];
  return String(r.stdout || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
}

// variável de ambiente → PATH (no Windows, o .cmd do npm roda o cli.js com o Node) → instalador nativo (~/.local/bin)
function acharClaude() {
  const exe = IS_WIN ? 'claude.exe' : 'claude';
  const doEnv = process.env.RITO_CLAUDE_BIN;
  if (doEnv && fs.existsSync(doEnv)) return /\.(c?m?js)$/i.test(doEnv) ? { cmd: process.execPath, pre: [doEnv] } : { cmd: doEnv, pre: [] };
  for (const achado of quais('claude')) {
    if (!IS_WIN || /\.exe$/i.test(achado)) return { cmd: achado, pre: [] };
    const js = path.join(path.dirname(achado), 'node_modules', '@anthropic-ai', 'claude-code', 'cli.js');
    if (fs.existsSync(js)) return { cmd: process.execPath, pre: [js] };
  }
  const local = path.join(os.homedir(), '.local', 'bin', exe);
  return fs.existsSync(local) ? { cmd: local, pre: [] } : null;
}

// ---------- execução do processo (com limite de paralelismo e tempo) ----------
let rodando = 0;
const fila = [];
async function comVaga(fn) {
  if (rodando >= PARALELO_MAX) await new Promise((ok) => fila.push(ok));
  rodando += 1;
  try { return await fn(); } finally { rodando -= 1; fila.shift()?.(); }
}

function matarArvore(filho) {
  if (!filho?.pid) return;
  if (IS_WIN) spawnSync('taskkill', ['/pid', String(filho.pid), '/T', '/F'], { windowsHide: true });
  else filho.kill('SIGKILL');
}

let _spawn = spawn; // trocado nos testes
export function _definirSpawn(fn) { _spawn = fn; }

function rodar(cli, args, { input = null, cwd, tempoMs = TEMPO_CHAMADA_MS } = {}) {
  return new Promise((resolve) => {
    const filho = _spawn(cli.cmd, [...cli.pre, ...args], { cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: { ...ambienteDoCli(), NO_COLOR: '1' } });
    let saida = '', erroSaida = '', estourou = false;
    const timer = setTimeout(() => { estourou = true; matarArvore(filho); }, tempoMs);
    filho.stdout.on('data', (d) => { saida += d; });
    filho.stderr.on('data', (d) => { erroSaida += d; });
    filho.on('error', (e) => { clearTimeout(timer); resolve({ codigo: -1, saida, erroSaida: erroSaida + String(e?.message || e), estourou }); });
    filho.on('close', (codigo) => { clearTimeout(timer); resolve({ codigo, saida, erroSaida, estourou }); });
    if (input !== null) filho.stdin.end(input); else filho.stdin.end();
  });
}

function amigavel(texto) {
  const l = String(texto || '').toLowerCase();
  if (/sign in|not logged|log in|login|authenticat|unauthori[sz]ed|\b401\b/.test(l)) return 'Claude: a conta não está conectada no servidor. Rode `claude auth login` e conecte de novo.';
  if (/usage limit|rate limit|quota|\b429\b|too many/.test(l)) return 'Claude: limite de uso da assinatura atingido. Tente mais tarde ou troque de provedor.';
  return `Claude: ${String(texto || 'falha sem mensagem').trim().split(/\r?\n/).filter(Boolean).slice(-3).join(' ').slice(0, 240)}`;
}

// ---------- situação da conta (lê do Claude Code; cache de 1 min) ----------
let cacheStatus = null;
export async function statusConta({ fresco = false } = {}) {
  if (!fresco && cacheStatus && Date.now() - cacheStatus.em < 60000) return cacheStatus.valor;
  const cli = acharClaude();
  let valor;
  if (!cli) {
    valor = { instalado: false, logado: false, assinatura: false, plano: null, detalhe: 'Claude Code não encontrado no servidor. Instale em claude.com/code.' };
  } else {
    const r = await rodar(cli, ['auth', 'status'], { cwd: os.tmpdir(), tempoMs: 20000 });
    let info = null;
    try { info = JSON.parse(String(r.saida).trim()); } catch { info = null; }
    const logado = Boolean(info?.loggedIn);
    const assinatura = info?.authMethod === 'claude.ai';
    valor = {
      instalado: true, logado, assinatura, plano: info?.subscriptionType || null,
      detalhe: !logado ? 'Conta Claude não conectada no servidor.'
        : assinatura ? `Conta claude.ai conectada${info?.subscriptionType ? ` (${info.subscriptionType})` : ''}.`
          : `Logado por ${info?.authMethod || 'chave de API'} — isso usa crédito/chave, não a assinatura.`,
    };
  }
  valor.cli = cli ? [cli.cmd, ...cli.pre].join(' ') : null;
  cacheStatus = { em: Date.now(), valor };
  return valor;
}

// ---------- marcador no banco (sem segredo: só plano e data; as credenciais ficam no Claude Code) ----------
async function marcarConta(plano) {
  const salva = (await linha('SELECT ia FROM wa_conexoes'))?.ia || {};
  const ia = { ...salva, conta_claude: { plano: plano || null, em: new Date().toISOString() } };
  await query(`INSERT INTO wa_conexoes (ia) VALUES ($1) ON CONFLICT (conta_id) DO UPDATE SET ia = EXCLUDED.ia, atualizado_em = now()`, [JSON.stringify(ia)]);
}

// Conecta a conta ao escritório atual (roda dentro do comConta da requisição). Confere o Claude Code do servidor.
export async function conectarConta() {
  if (!contaClaudeLigada()) throw erro('O login com a conta da Claude está desligado neste servidor (ligue com IA_CONTA_CLAUDE=1).', 403);
  const s = await statusConta({ fresco: true });
  if (!s.instalado) throw erro(s.detalhe, 503);
  if (!s.logado) throw erro('Entre com a conta no servidor primeiro: rode `claude auth login` no terminal do servidor e conecte aqui de novo.', 409);
  if (!s.assinatura) throw erro('O Claude Code está logado por chave de API, não pela assinatura. Rode `claude auth login` e escolha a conta claude.ai.', 409);
  await marcarConta(s.plano);
  return { conectado: true, plano: s.plano };
}

export async function sairDaContaClaude() {
  const salva = (await linha('SELECT ia FROM wa_conexoes'))?.ia || {};
  delete salva.conta_claude;
  if (salva.provedor === 'claude_conta') { salva.provedor = 'ollama'; salva.aceite_nuvem = false; delete salva.modelo; }
  await query(`UPDATE wa_conexoes SET ia = $1, atualizado_em = now()`, [JSON.stringify(salva)]);
}

// ---------- chamada ----------
export async function chamarClaudeConta(cfg, { sistema, usuario }) {
  const cli = acharClaude();
  if (!cli) throw erro('Claude: Claude Code não encontrado no servidor. Instale em claude.com/code e rode `claude auth login`.', 503);
  return comVaga(async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rito-claude-'));
    try {
      const sysFile = path.join(dir, 'sistema.md');
      fs.writeFileSync(sysFile, String(sistema || ''), 'utf8');
      const args = ['-p', '--output-format', 'json', '--tools', '', '--strict-mcp-config', '--setting-sources', '',
        '--no-session-persistence', '--disable-slash-commands', '--system-prompt-file', sysFile];
      if (cfg.modelo && cfg.modelo !== 'automático') args.push('--model', cfg.modelo);
      const tempoMs = cfg.tempoMs || TEMPO_CHAMADA_MS;
      const r = await rodar(cli, args, { input: String(usuario || ''), cwd: dir, tempoMs });
      if (r.estourou) throw erro(`Claude: demorou mais de ${Math.round(tempoMs / 1000)} s para responder.`, 504);
      let data = null;
      try { data = JSON.parse(String(r.saida).trim().split(/\r?\n/).filter(Boolean).pop() || ''); } catch { data = null; }
      const texto = String(data?.result || '').trim();
      if (!texto || data?.is_error) throw erro(amigavel(data?.result || r.erroSaida || r.saida), 502);
      return texto;
    } finally {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignora */ }
    }
  });
}

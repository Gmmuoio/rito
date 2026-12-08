// Contas (escritórios), login, sessões e equipe.
// Papéis: dono (tudo, inclusive equipe e ajustes), advogado (tudo do escritório menos administrar a conta),
// estagiario (lê o conteúdo jurídico dos processos liberados; não pratica atos de advogado: prazo, cadastro de
// processo, OAB, resumo ao cliente, compartilhar) e secretaria (clientes, agenda, leads e documentos; NÃO vê o
// conteúdo de processos, movimentações nem prazos).
// Quais processos cada advogado/estagiário vê: usuarios.acesso_processos = todos | selecionados (o dono escolhe), mais
// os processos de que é responsável e os compartilhados com ele (migracoes/008, aplicado pelo banco).
import crypto from 'node:crypto';
import { banco, query, linha, linhas, comConta, transacao } from './db.js';
import { falha, texto, opcao, inteiro } from './http.js';

export const PAPEIS = {
  dono: { rotulo: 'Advogado(a) responsável', juridico: true, advogado: true, admin: true },
  advogado: { rotulo: 'Advogado(a)', juridico: true, advogado: true, admin: false },
  estagiario: { rotulo: 'Estagiário(a)', juridico: true, advogado: false, admin: false },
  secretaria: { rotulo: 'Secretaria / recepção', juridico: false, advogado: false, admin: false },
};

// vê todos os processos do escritório? (o dono sempre; a secretaria vê a lista sem o conteúdo jurídico)
export const veTodosProcessos = (u) => u.papel === 'dono' || u.papel === 'secretaria' || (u.acesso_processos || 'todos') === 'todos';

const COOKIE = 'rito_sessao';
const DIAS_SESSAO = 30;
const seguro = process.env.COOKIE_SECURE === '1';

// ---------- senhas (scrypt, sem dependências) ----------
const N = 65536, R = 8, P = 1, TAM = 64;
const scrypt = (senha, sal, params = {}) => new Promise((ok, erro) => crypto.scrypt(senha, sal, TAM,
  { N, r: R, p: P, maxmem: 160 * 1024 * 1024, ...params }, (e, k) => (e ? erro(e) : ok(k))));
export async function hashSenha(senha) {
  const sal = crypto.randomBytes(16);
  return `scrypt$${N}$${R}$${P}$${sal.toString('base64')}$${(await scrypt(senha, sal)).toString('base64')}`;
}
export async function conferirSenha(senha, hash) {
  const [alg, n, r, , sal, esperado] = String(hash).split('$');
  if (alg !== 'scrypt') return false;
  let obtido;
  try { obtido = await scrypt(senha, Buffer.from(sal, 'base64'), { N: Number(n) || N, r: Number(r) || R }); } catch { return false; }
  const alvo = Buffer.from(esperado, 'base64');
  return obtido.length === alvo.length && crypto.timingSafeEqual(obtido, alvo);
}
// login com e-mail inexistente demora o mesmo tempo (não revela quem tem conta)
let hashFalso = null;
const HASH_FALSO = async () => (hashFalso ??= await hashSenha(crypto.randomBytes(12).toString('hex')));

export function validarSenha(s) {
  if (typeof s !== 'string' || s.length < 8) falha(400, 'A senha precisa ter pelo menos 8 caracteres.');
  if (s.length > 200) falha(400, 'Senha longa demais.');
  if (!/[a-zA-Z]/.test(s) || !/\d/.test(s)) falha(400, 'Use letras e números na senha.');
  return s;
}
const senhaProvisoria = () => `${crypto.randomBytes(6).toString('base64url').replace(/[^a-zA-Z]/g, 'x')}${10 + crypto.randomInt(90)}`;
const limparEmail = (e) => String(e || '').trim().toLowerCase();
function email(v) {
  const e = limparEmail(v);
  if (!e || e.length > 200 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) falha(400, 'E-mail inválido.');
  return e;
}

// ---------- limite de tentativas (memória) ----------
const tentativas = new Map(); // chave → { n, ate }
export function excedeu(chave, limite, janelaMin) {
  const agora = Date.now();
  const t = tentativas.get(chave);
  if (!t || t.ate < agora) { tentativas.set(chave, { n: 1, ate: agora + janelaMin * 60000 }); return false; }
  t.n += 1;
  return t.n > limite;
}
const limparTentativas = (chave) => tentativas.delete(chave);
setInterval(() => { const agora = Date.now(); for (const [k, t] of tentativas) if (t.ate < agora) tentativas.delete(k); }, 600000).unref();

// ---------- sessões ----------
const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');
const PROXIES = Math.max(0, Number(process.env.TRUST_PROXY) || 0);
export function ipDe(req) {
  if (PROXIES > 0) {
    const cadeia = String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean);
    const ip = cadeia[cadeia.length - PROXIES];
    if (ip) return ip;
  }
  return req.socket.remoteAddress || '';
}
function lerCookie(req, nome) {
  for (const parte of String(req.headers.cookie || '').split(';')) {
    const [k, ...v] = parte.trim().split('=');
    if (k === nome) { try { return decodeURIComponent(v.join('=')); } catch { return null; } }
  }
  return null;
}
const cookieSessao = (valor, maxAge) => `${COOKIE}=${valor}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${seguro ? '; Secure' : ''}`;

async function criarSessao(res, usuarioId, req) {
  const token = crypto.randomBytes(32).toString('base64url');
  await banco().query(`INSERT INTO sessoes (id, usuario_id, expira_em, ip, agente)
    VALUES ($1, $2, LOCALTIMESTAMP(0) + make_interval(days => $3), $4, $5)`,
  [sha(token), usuarioId, DIAS_SESSAO, ipDe(req).slice(0, 60), String(req.headers['user-agent'] || '').slice(0, 300)]);
  await banco().query('UPDATE usuarios SET ultimo_acesso = LOCALTIMESTAMP(0) WHERE id = $1', [usuarioId]);
  res.setHeader('Set-Cookie', cookieSessao(token, DIAS_SESSAO * 86400));
}

// Usuário da requisição (ou null). Renova a sessão quando falta menos da metade do prazo.
// Token de API pessoal (servidor a servidor): Authorization: Bearer ritopat_<id>_<segredo>. Age como o usuário dono
// do token, com o papel e os processos dele. Escopo "leitura" só faz GET.
async function usuarioDoToken(req) {
  const m = String(req.headers.authorization || '').match(/^Bearer ritopat_(\d+)_([A-Za-z0-9_-]{20,100})$/);
  if (!m) return null;
  const { rows } = await banco().query(`
    SELECT u.id, u.conta_id, u.nome, u.email, u.papel, u.oab, u.acesso_processos, u.permissoes_extras, c.nome AS conta_nome, t.id AS token_id, t.hash, t.escopo
    FROM tokens_api t JOIN usuarios u ON u.id = t.usuario_id JOIN contas c ON c.id = u.conta_id
    WHERE t.id = $1 AND t.revogado_em IS NULL AND (t.expira_em IS NULL OR t.expira_em > now()) AND u.ativo AND c.ativo AND t.conta_id = u.conta_id`, [Number(m[1])]);
  const t = rows[0];
  if (!t) return null;
  const a = Buffer.from(sha(m[2]), 'hex'), b = Buffer.from(t.hash, 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  banco().query('UPDATE tokens_api SET ultimo_uso = now() WHERE id = $1', [t.token_id]).catch(() => {});
  const { hash: _h, ...u } = t;
  return { ...u, via_token: true, permissoes: PAPEIS[u.papel] };
}

export async function usuarioDaRequisicao(req) {
  if (String(req.headers.authorization || '').startsWith('Bearer ritopat_')) return usuarioDoToken(req);
  const token = lerCookie(req, COOKIE);
  if (!token || token.length > 100) return null;
  const { rows } = await banco().query(`
    SELECT u.id, u.conta_id, u.nome, u.email, u.papel, u.oab, u.acesso_processos, u.permissoes_extras, c.nome AS conta_nome, s.id AS sessao,
      s.expira_em < LOCALTIMESTAMP(0) + make_interval(days => $2) AS renovar
    FROM sessoes s JOIN usuarios u ON u.id = s.usuario_id JOIN contas c ON c.id = u.conta_id
    WHERE s.id = $1 AND s.expira_em > LOCALTIMESTAMP(0) AND u.ativo AND c.ativo
      AND s.criado_em > LOCALTIMESTAMP(0) - interval '90 days'`, [sha(token), DIAS_SESSAO / 2]);
  const u = rows[0];
  if (!u) return null;
  if (u.renovar) await banco().query('UPDATE sessoes SET expira_em = LOCALTIMESTAMP(0) + make_interval(days => $2) WHERE id = $1', [u.sessao, DIAS_SESSAO]);
  return { ...u, permissoes: PAPEIS[u.papel] };
}

const publico = (u) => ({
  usuario: { id: u.id, nome: u.nome, email: u.email, papel: u.papel, papel_rotulo: PAPEIS[u.papel].rotulo, oab: u.oab || null },
  conta: { id: u.conta_id, nome: u.conta_nome },
  permissoes: { juridico: PAPEIS[u.papel].juridico, advogado: PAPEIS[u.papel].advogado, admin: PAPEIS[u.papel].admin,
    processos: veTodosProcessos(u) ? 'todos' : 'selecionados',
    // permissões extras do faturamento (#58); o dono tem todas. O painel usa só para mostrar menus: a API confere de novo.
    faturamento: u.papel === 'dono' ? ['aprovar_horas', 'aprovar_horas_todos', 'faturar', 'gerir_cobranca'] : (u.permissoes_extras || []) },
});

// ---------- rotas sem login: /api/auth/* ----------
export async function rotasAuth(req, res, caminho, corpo) {
  if (caminho === '/api/auth/cadastro' && req.method === 'POST') {
    if (process.env.CADASTRO_ABERTO === '0') falha(403, 'O cadastro de novos escritórios está fechado nesta instalação.');
    if (excedeu(`cadastro:${ipDe(req)}`, 5, 60)) falha(429, 'Muitos cadastros deste endereço. Tente mais tarde.');
    const escritorio = texto(corpo.escritorio, { campo: 'o nome do escritório', max: 120, obrigatorio: true });
    const nome = texto(corpo.nome, { campo: 'seu nome', max: 120, obrigatorio: true });
    const mail = email(corpo.email);
    const senha = validarSenha(corpo.senha);
    const oab = texto(corpo.oab, { campo: 'a OAB', max: 20 });
    const hash = await hashSenha(senha);
    const cliente = await banco().connect();
    let usuario;
    try {
      await cliente.query('BEGIN');
      if ((await cliente.query('SELECT 1 FROM usuarios WHERE lower(email) = $1', [mail])).rowCount) falha(409, 'Já existe uma conta com este e-mail.');
      const conta = (await cliente.query('INSERT INTO contas (nome) VALUES ($1) RETURNING id, nome', [escritorio])).rows[0];
      usuario = (await cliente.query(`INSERT INTO usuarios (conta_id, nome, email, senha_hash, papel, oab)
        VALUES ($1, $2, $3, $4, 'dono', $5) RETURNING id, conta_id, nome, email, papel, oab`, [conta.id, nome, mail, hash, oab])).rows[0];
      usuario.conta_nome = conta.nome;
      await cliente.query('COMMIT');
    } catch (e) { await cliente.query('ROLLBACK').catch(() => {}); throw e; } finally { cliente.release(); }
    await criarSessao(res, usuario.id, req);
    return [201, publico(usuario)];
  }

  if (caminho === '/api/auth/entrar' && req.method === 'POST') {
    const mail = limparEmail(corpo.email);
    const senha = typeof corpo.senha === 'string' ? corpo.senha : '';
    if (excedeu(`login-ip:${ipDe(req)}`, 30, 15) || excedeu(`login-email:${mail}`, 8, 15)) {
      falha(429, 'Muitas tentativas. Espere alguns minutos e tente de novo.');
    }
    const u = (await banco().query(`SELECT u.*, c.nome AS conta_nome FROM usuarios u JOIN contas c ON c.id = u.conta_id
      WHERE lower(u.email) = $1 AND u.ativo AND c.ativo`, [mail])).rows[0];
    const ok = await conferirSenha(senha, u?.senha_hash || await HASH_FALSO());
    if (!u || !ok) falha(401, 'E-mail ou senha incorretos.');
    limparTentativas(`login-email:${mail}`);
    await criarSessao(res, u.id, req);
    return [200, publico(u)];
  }

  if (caminho === '/api/auth/sair' && req.method === 'POST') {
    const token = lerCookie(req, COOKIE);
    if (token) await banco().query('DELETE FROM sessoes WHERE id = $1', [sha(token)]);
    res.setHeader('Set-Cookie', cookieSessao('', 0));
    return [200, { ok: true }];
  }
  return null;
}

// ---------- rotas com login: /api/eu e /api/equipe ----------
export async function rotasConta(req, caminho, corpo, u) {
  if (caminho === '/api/eu' && req.method === 'GET') return [200, publico(u)];

  if (caminho === '/api/equipe' && req.method === 'GET') {
    const equipe = (await query(`SELECT u.id, u.nome, u.email, u.papel, u.oab, u.ativo, u.ultimo_acesso, u.acesso_processos,
        (SELECT count(*) FROM processo_acessos a WHERE a.usuario_id = u.id)::int AS processos_liberados
      FROM usuarios u WHERE u.conta_id = $1 ORDER BY u.ativo DESC, u.nome`, [u.conta_id])).rows;
    return [200, { equipe: equipe.map((p) => ({ ...p, papel_rotulo: PAPEIS[p.papel].rotulo, acesso_processos: veTodosProcessos(p) ? 'todos' : 'selecionados' })) }];
  }

  if (caminho === '/api/equipe' && req.method === 'POST') {
    exigirDono(u);
    const nome = texto(corpo.nome, { campo: 'o nome', max: 120, obrigatorio: true });
    const mail = email(corpo.email);
    const papel = opcao(corpo.papel, ['advogado', 'estagiario', 'secretaria'], { campo: 'papel', padrao: 'advogado' });
    // estagiário começa vendo só o que o responsável liberar; advogado, tudo (dá para restringir depois)
    const acesso = opcao(corpo.acesso_processos, ['todos', 'selecionados'], { campo: 'acesso_processos', padrao: papel === 'estagiario' ? 'selecionados' : 'todos' });
    const oab = texto(corpo.oab, { campo: 'a OAB', max: 20 });
    if (await linha('SELECT 1 FROM usuarios WHERE lower(email) = $1', [mail])) falha(409, 'Já existe uma conta com este e-mail.');
    const provisoria = senhaProvisoria();
    const novo = await linha(`INSERT INTO usuarios (conta_id, nome, email, senha_hash, papel, oab, acesso_processos) VALUES ($1, $2, $3, $4, $5, $6, $7)
      RETURNING id, nome, email, papel, oab, acesso_processos`, [u.conta_id, nome, mail, await hashSenha(provisoria), papel, oab, acesso]);
    // a senha provisória aparece só nesta resposta (o responsável repassa; a pessoa troca em POST /api/eu/senha)
    return [201, { usuario: novo, senha_provisoria: provisoria }];
  }

  let r;
  // ---------- tokens de API pessoais (cada um gerencia os seus; com login, não com outro token) ----------
  if (caminho === '/api/tokens' || caminho.startsWith('/api/tokens/')) {
    if (u.via_token) falha(403, 'Gerencie os tokens com login, não com outro token.');
    if (caminho === '/api/tokens' && req.method === 'GET') {
      const lista = await linhas(`SELECT id, nome, fim, escopo, expira_em, ultimo_uso, criado_em FROM tokens_api
        WHERE usuario_id = $1 AND revogado_em IS NULL ORDER BY id DESC`, [u.id]);
      return [200, { tokens: lista.map((t) => ({ ...t, token: `ritopat_${t.id}_••••${t.fim}` })) }];
    }
    if (caminho === '/api/tokens' && req.method === 'POST') {
      const nome = texto(corpo.nome, { campo: 'o nome', max: 80 }) || 'Integração';
      const escopo = opcao(corpo.escopo, ['leitura', 'escrita'], { campo: 'escopo', padrao: 'leitura' });
      const dias = inteiro(corpo.dias, { campo: 'dias', min: 1, max: 365 }) || 90;
      const ativos = Number((await linha('SELECT count(*) AS n FROM tokens_api WHERE usuario_id = $1 AND revogado_em IS NULL', [u.id])).n);
      if (ativos >= 10) falha(409, 'Limite de 10 tokens ativos. Revogue um antes.');
      const segredo = crypto.randomBytes(32).toString('base64url');
      const t = await linha(`INSERT INTO tokens_api (conta_id, usuario_id, nome, hash, fim, escopo, expira_em)
        VALUES ($1, $2, $3, $4, $5, $6, now() + make_interval(days => $7)) RETURNING id, nome, escopo, expira_em`,
      [u.conta_id, u.id, nome, sha(segredo), segredo.slice(-4), escopo, dias]);
      return [201, { token: `ritopat_${t.id}_${segredo}`, dados: t, aviso: 'Copie agora: o token não aparece de novo. Ele age com o seu papel e os seus processos.' }];
    }
    if ((r = caminho.match(/^\/api\/tokens\/(\d+)$/)) && req.method === 'DELETE') {
      const n = (await query('UPDATE tokens_api SET revogado_em = now() WHERE id = $1 AND usuario_id = $2 AND revogado_em IS NULL', [Number(r[1]), u.id])).rowCount;
      if (!n) falha(404, 'Token não encontrado.');
      return [200, { ok: true }];
    }
  }
  // o responsável muda o papel, o acesso (todos | selecionados) ou desativa alguém da equipe
  if ((r = caminho.match(/^\/api\/equipe\/(\d+)$/)) && req.method === 'PATCH') {
    exigirDono(u);
    const alvo = await membro(Number(r[1]), u);
    if (alvo.papel === 'dono') falha(400, 'O acesso do responsável pelo escritório não muda.');
    const papel = corpo.papel === undefined ? alvo.papel : opcao(corpo.papel, ['advogado', 'estagiario', 'secretaria'], { campo: 'papel' });
    const acesso = corpo.acesso_processos === undefined ? alvo.acesso_processos : opcao(corpo.acesso_processos, ['todos', 'selecionados'], { campo: 'acesso_processos' });
    const ativo = corpo.ativo === undefined ? alvo.ativo : corpo.ativo === true;
    const novo = await linha(`UPDATE usuarios SET papel = $2, acesso_processos = $3, ativo = $4 WHERE id = $1
      RETURNING id, nome, email, papel, oab, ativo, acesso_processos`, [alvo.id, papel, acesso, ativo]);
    if (!ativo) await query('DELETE FROM sessoes WHERE usuario_id = $1', [alvo.id]);
    return [200, { usuario: { ...novo, papel_rotulo: PAPEIS[novo.papel].rotulo } }];
  }
  // processos que uma pessoa da equipe vê no modo "selecionados" (o responsável marca)
  if ((r = caminho.match(/^\/api\/equipe\/(\d+)\/processos$/))) {
    exigirDono(u);
    const alvo = await membro(Number(r[1]), u);
    if (req.method === 'PUT') {
      if (!Array.isArray(corpo.processo_ids) || corpo.processo_ids.length > 2000) falha(400, 'processo_ids: lista de processos.');
      const ids = [...new Set(corpo.processo_ids.map((x) => inteiro(x, { campo: 'processo', obrigatorio: true })))];
      const existem = await linhas('SELECT id FROM processos WHERE id = ANY($1)', [ids]);
      if (existem.length !== ids.length) falha(400, 'Algum processo não foi encontrado.');
      await transacao(async () => {
        await query(`DELETE FROM processo_acessos WHERE usuario_id = $1 AND origem = 'selecao' AND NOT (processo_id = ANY($2))`, [alvo.id, ids]);
        await query(`INSERT INTO processo_acessos (processo_id, usuario_id, origem, concedido_por, visto_em)
          SELECT unnest($2::int[]), $1, 'selecao', $3, now() ON CONFLICT (processo_id, usuario_id) DO NOTHING`, [alvo.id, ids, u.id]);
      });
    } else if (req.method !== 'GET') return null;
    const processos = await linhas(`SELECT p.id, p.numero_cnj, p.tribunal, p.classe, p.responsavel_id, a.origem,
        a.origem IS NOT NULL OR p.responsavel_id = $1 AS liberado
      FROM processos p LEFT JOIN processo_acessos a ON a.processo_id = p.id AND a.usuario_id = $1
      WHERE p.arquivado_em IS NULL ORDER BY p.id DESC`, [alvo.id]);
    return [200, { usuario: { id: alvo.id, nome: alvo.nome, papel: alvo.papel, acesso_processos: veTodosProcessos(alvo) ? 'todos' : 'selecionados' }, processos }];
  }

  if (caminho === '/api/eu/senha' && req.method === 'POST') {
    if (excedeu(`senha-atual:${u.id}`, 8, 15)) falha(429, 'Muitas tentativas. Espere alguns minutos.');
    const atual = await linha('SELECT senha_hash FROM usuarios WHERE id = $1', [u.id]);
    if (!(await conferirSenha(typeof corpo.atual === 'string' ? corpo.atual : '', atual.senha_hash))) falha(400, 'Senha atual incorreta.');
    const nova = validarSenha(corpo.nova);
    await query('UPDATE usuarios SET senha_hash = $2 WHERE id = $1', [u.id, await hashSenha(nova)]);
    // derruba as outras sessões (quem tinha a senha antiga sai)
    await query('DELETE FROM sessoes WHERE usuario_id = $1 AND id <> $2', [u.id, u.sessao]);
    return [200, { ok: true }];
  }
  return null;
}

// confere que um usuário é da equipe do escritório atual (para responsável de prazo, tarefa, processo...)
export async function exigirMembro(usuarioId, contaId) {
  if (usuarioId == null) return null;
  const ok = await linha('SELECT id FROM usuarios WHERE id = $1 AND conta_id = $2 AND ativo', [usuarioId, contaId]);
  if (!ok) falha(400, 'Responsável não encontrado na equipe do escritório.');
  return usuarioId;
}

export const ehJuridico = (u) => PAPEIS[u.papel]?.juridico === true;
export function exigirJuridico(u) {
  if (!ehJuridico(u)) falha(403, 'Seu acesso não inclui o conteúdo jurídico (processos, movimentações e prazos).');
}
// atos de advogado (prazo, cadastro/arquivamento de processo, OAB, resumo ao cliente, compartilhar): estagiário não
export const ehAdvogado = (u) => PAPEIS[u.papel]?.advogado === true;
export function exigirAdvogado(u) {
  exigirJuridico(u);
  if (!ehAdvogado(u)) falha(403, 'Esta ação é de advogado. Peça a um advogado da equipe.');
}
export function exigirDono(u) {
  if (u.papel !== 'dono') falha(403, 'Só o responsável pelo escritório administra a equipe.');
}
async function membro(id, u) {
  const m = await linha('SELECT id, nome, papel, ativo, acesso_processos FROM usuarios WHERE id = $1 AND conta_id = $2', [id, u.conta_id]);
  if (!m) falha(404, 'Pessoa não encontrada na equipe.');
  return m;
}

export { comConta };

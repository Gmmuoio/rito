// Acesso ao PostgreSQL.
// Isolamento entre escritórios: toda tabela de dados tem conta_id e uma política de Row Level Security que só deixa
// ver/gravar as linhas da conta definida em app.conta_id. Cada requisição autenticada pega uma conexão, define
// app.conta_id e a guarda num AsyncLocalStorage: as consultas dentro dela usam essa conexão automaticamente.
// Se uma consulta de dados rodar sem conta definida, o banco dá erro (nunca devolve dados de outro escritório).
import pg from 'pg';
import { AsyncLocalStorage } from 'node:async_hooks';

pg.types.setTypeParser(1082, (v) => v); // date → 'AAAA-MM-DD'
pg.types.setTypeParser(1114, (v) => v); // timestamp sem fuso → texto
// timestamptz → ISO 8601 em UTC ('2026-12-06T17:05:00.000Z'): sem ambiguidade para o navegador e para o Node
pg.types.setTypeParser(1184, (v) => {
  const d = new Date(v.replace(' ', 'T').replace(/([+-]\d{2})$/, '$1:00'));
  return Number.isNaN(d.getTime()) ? v : d.toISOString();
});
pg.types.setTypeParser(20, (v) => Number(v)); // bigint (COUNT)
pg.types.setTypeParser(1700, (v) => Number(v)); // numeric

export const FUSO = process.env.APP_TIMEZONE || 'America/Sao_Paulo';

let pool = null;
export function abrirBanco(url = process.env.DATABASE_URL) {
  if (pool) return pool;
  if (!url) throw new Error('Falta DATABASE_URL no .env (endereço do PostgreSQL).');
  pool = new pg.Pool({
    connectionString: url,
    max: Number(process.env.PG_MAX_CONEXOES) || 10,
    options: `-c timezone=${FUSO}`,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
  });
  if (PAPEL && !/^[a-z_][a-z0-9_]{0,62}$/.test(PAPEL)) throw new Error('DB_PAPEL inválido.');
  pool.on('error', (e) => console.error('PostgreSQL (conexão ociosa):', e.message));
  return pool;
}

// DB_PAPEL: papel sem privilégios para a aplicação, quando o usuário da conexão é administrador (ex.: Supabase,
// testes). Superusuário e dono das tabelas passam por cima da RLS; o papel da aplicação não. O SET ROLE roda (com
// await) na primeira vez que cada conexão sai do pool, antes de qualquer consulta.
const PAPEL = process.env.DB_PAPEL || '';
async function conectar() {
  const c = await (pool || abrirBanco()).connect();
  if (PAPEL && !c.papelAplicado) {
    try { await c.query(`SET ROLE ${PAPEL}`); c.papelAplicado = true; } catch (e) { c.release(e); throw e; }
  }
  return c;
}
// fachada do pool: toda conexão passa por conectar()
const fachada = {
  connect: conectar,
  async query(sql, params) {
    const c = await conectar();
    try { return await c.query(sql, params); } finally { c.release(); }
  },
};
export const banco = () => fachada;
export async function fecharBanco() { if (pool) { const p = pool; pool = null; await p.end(); } }

const contexto = new AsyncLocalStorage();
export const ctx = () => contexto.getStore() || null;
// roda fn FORA do contexto da requisição (tarefa em segundo plano que continua depois da resposta: usa conexões próprias)
export const foraDoContexto = (fn) => contexto.exit(fn);

// Roda fn com uma conexão presa ao escritório (todas as consultas dentro dela enxergam só esse escritório).
export async function comConta(contaId, fn, extra = {}) {
  if (!Number.isInteger(contaId) || contaId <= 0) throw new Error('Conta inválida.');
  const atual = ctx();
  if (atual && !atual.liberado) {
    // chamada aninhada: reaproveita a conexão (nunca troca de escritório no meio de uma requisição)
    if (atual.contaId !== contaId) throw new Error('Troca de conta dentro de outra conta.');
    return fn();
  }
  const cliente = await banco().connect();
  const store = { cliente, contaId, ...extra };
  try {
    // usuário da requisição: a RLS esconde os processos que ele não pode ver (migracoes/008). Sem usuário = rotina
    // do servidor, que vê tudo do escritório.
    await cliente.query(`SELECT set_config('app.conta_id', $1, false), set_config('app.usuario_id', $2, false), set_config('app.ve_todos', $3, false)`,
      [String(contaId), extra.usuarioId ? String(extra.usuarioId) : '', extra.veTodos === false ? 'off' : 'on']);
    return await contexto.run(store, fn);
  } finally {
    store.liberado = true;
    // a conexão volta ao pool sem conta nem usuário definidos; se não der para limpar, é descartada
    try { await cliente.query('RESET app.conta_id; RESET app.usuario_id; RESET app.ve_todos'); cliente.release(); } catch (e) { cliente.release(e); }
  }
}

// Transação dentro do contexto atual
export async function transacao(fn) {
  const atual = ctx();
  if (!atual) throw new Error('transacao() precisa rodar dentro de comConta().');
  await atual.cliente.query('BEGIN');
  try { const r = await fn(); await atual.cliente.query('COMMIT'); return r; } catch (e) { await atual.cliente.query('ROLLBACK').catch(() => {}); throw e; }
}

// Consulta na conexão do escritório atual (ou no pool, fora de contexto: só para tabelas sem RLS)
export function query(sql, params = []) {
  const c = ctx();
  if (c?.liberado) throw new Error('Consulta fora do contexto da conta (a conexão já foi devolvida ao pool).');
  return (c?.cliente || banco()).query(sql, params);
}
export const linhas = async (sql, params) => (await query(sql, params)).rows;
export const linha = async (sql, params) => (await query(sql, params)).rows[0] || null;

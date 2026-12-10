// Aplica os arquivos migracoes/NNN_nome.sql que ainda não rodaram (cada um numa transação).
// As migrações rodam com um usuário DONO das tabelas (MIGRAR_PAPEL vira SET ROLE); a aplicação usa outro papel,
// sem ser dono, para que a RLS valha para ela.
import fs from 'node:fs';
import path from 'node:path';
import { banco } from './db.js';

export async function migrar(pasta) {
  const cliente = await banco().connect();
  try {
    // migração pode demorar (índice em tabela grande): sem o limite de tempo das consultas da aplicação
    await cliente.query('SET statement_timeout = 0');
    await cliente.query('SELECT pg_advisory_lock(727101)'); // duas instâncias não migram ao mesmo tempo
    const papel = process.env.MIGRAR_PAPEL || '';
    if (papel) {
      if (!/^[a-z_][a-z0-9_]{0,62}$/.test(papel)) throw new Error('MIGRAR_PAPEL inválido.');
      await cliente.query(`SET ROLE ${papel}`);
    } else {
      await cliente.query('RESET ROLE'); // desfaz o DB_PAPEL da aplicação: migração roda com o usuário da conexão
    }
    await cliente.query(`CREATE TABLE IF NOT EXISTS schema_migracoes (
      versao text PRIMARY KEY, aplicado_em timestamptz NOT NULL DEFAULT now())`);
    const feitas = new Set((await cliente.query('SELECT versao FROM schema_migracoes')).rows.map((r) => r.versao));
    const pendentes = fs.readdirSync(pasta).filter((f) => /^\d+_.+\.sql$/.test(f)).sort().filter((a) => !feitas.has(a));
    // As tabelas usam FORCE ROW LEVEL SECURITY: até o dono passa pela RLS. Quem migra precisa ignorá-la (superusuário
    // ou BYPASSRLS); senão a migração falha ("app.conta_id") ou, pior, corrige dados de nenhum escritório sem avisar.
    if (pendentes.length) {
      const { rows: [eu] } = await cliente.query('SELECT rolsuper OR rolbypassrls AS ok, current_user AS nome FROM pg_roles WHERE rolname = current_user');
      if (!eu?.ok) throw new Error(`O papel que roda as migrações (${eu?.nome}) precisa de BYPASSRLS: como superusuário, rode  ALTER ROLE ${eu?.nome} BYPASSRLS;  (a aplicação continua usando DB_PAPEL, sem esse poder).`);
    }
    const aplicadas = [];
    for (const arq of pendentes) {
      await cliente.query('BEGIN');
      try {
        await cliente.query(fs.readFileSync(path.join(pasta, arq), 'utf8'));
        await cliente.query('INSERT INTO schema_migracoes (versao) VALUES ($1)', [arq]);
        await cliente.query('COMMIT');
        aplicadas.push(arq);
      } catch (e) {
        await cliente.query('ROLLBACK');
        throw new Error(`Migração ${arq} falhou: ${e.message}`);
      }
    }
    // papel da aplicação (DB_PAPEL): lê e grava dados, mas não é dono (não desliga a RLS nem muda a estrutura)
    const app = process.env.DB_PAPEL || '';
    if (app && /^[a-z_][a-z0-9_]{0,62}$/.test(app)) {
      await cliente.query(`GRANT USAGE ON SCHEMA public TO ${app}`);
      await cliente.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${app}`);
      await cliente.query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${app}`);
      // trilhas de auditoria (comentário "somente-inclusao"): o app lê e inclui, nunca altera nem apaga (issue #27)
      const somenteInclusao = await cliente.query(`SELECT c.relname FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
        JOIN pg_description d ON d.objoid = c.oid AND d.objsubid = 0 AND d.description LIKE 'somente-inclusao%'
        WHERE c.relkind = 'r'`);
      for (const { relname } of somenteInclusao.rows) {
        await cliente.query(`REVOKE UPDATE, DELETE, TRUNCATE ON public."${relname.replace(/"/g, '""')}" FROM ${app}`);
      }
      // tabelas globais (comentário "somente-leitura"): o app só lê
      const somenteLeitura = await cliente.query(`SELECT c.relname FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
        JOIN pg_description d ON d.objoid = c.oid AND d.objsubid = 0 AND d.description LIKE 'somente-leitura%'
        WHERE c.relkind = 'r'`);
      for (const { relname } of somenteLeitura.rows) {
        await cliente.query(`REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public."${relname.replace(/"/g, '""')}" FROM ${app}`);
      }
    }
    return aplicadas;
  } finally {
    await cliente.query('SELECT pg_advisory_unlock(727101)').catch(() => {});
    // a conexão volta ao pool com o papel da aplicação (sem isso, ela seguiria como dona das tabelas e passaria por
    // cima da RLS); se não der para restaurar, é descartada
    const app = process.env.DB_PAPEL || '';
    try {
      await cliente.query(app ? `SET ROLE ${app}` : 'RESET ROLE');
      cliente.release();
    } catch (e) { cliente.release(e); }
  }
}

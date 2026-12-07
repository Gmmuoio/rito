// Banco de DESENVOLVIMENTO sem instalar nada: PostgreSQL (PGlite) gravando em api/.banco-local, servido em
// 127.0.0.1:5433. Só para testar no seu computador. Em produção use um PostgreSQL de verdade (15+).
// Uso: npm run banco-local   (em outro terminal: npm start, com o .env do .env.example)
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const pasta = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.banco-local');
const porta = Number(process.env.BANCO_LOCAL_PORTA) || 5433;
const db = new PGlite(pasta);
// papel da aplicação, sem privilégios (a RLS vale para ele)
await db.exec(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rito_app') THEN CREATE ROLE rito_app NOLOGIN; END IF; END $$`);
const servidor = new PGLiteSocketServer({ db, port: porta, host: '127.0.0.1' });
await servidor.start();
console.log(`Banco local em postgres://postgres@127.0.0.1:${porta}/postgres (dados em ${pasta})`);
console.log('Use no .env: DATABASE_URL=postgres://postgres@127.0.0.1:5433/postgres?sslmode=disable  DB_PAPEL=rito_app  PG_MAX_CONEXOES=1');
const parar = async () => { await servidor.stop(); await db.close(); process.exit(0); };
process.on('SIGINT', parar);
process.on('SIGTERM', parar);

// Backup e restauração contra um PostgreSQL de verdade, criado só para o teste. Sem as ferramentas, o teste é pulado.
// Para apontar a instalação: PATH="/usr/lib/postgresql/17/bin:$PATH" npm test
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { criarBackup, restaurarBackup } from '../src/backup.js';

const API = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const temFerramentas = ['initdb', 'pg_ctl', 'pg_dump', 'pg_restore', 'psql', 'tar'].every((p) => {
  try { execFileSync(p, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; }
});
const portaLivre = () => new Promise((ok) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); });
});

test('backup: apaga o banco e os documentos, restaura e confere', { skip: !temFerramentas && 'ferramentas do PostgreSQL fora do PATH' }, async (t) => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'rito-teste-bkp-'));
  const dados = path.join(raiz, 'pg');
  const docs = path.join(raiz, 'documentos');
  const arquivo = path.join(raiz, 'copia.ritobkp');
  const senha = 'chave-de-teste-inventada-123';
  const porta = await portaLivre();
  // LC_ALL=C: no macOS o postmaster não sobe sem um locale válido no ambiente
  const envPg = { ...process.env, LC_ALL: 'C' };
  execFileSync('initdb', ['-D', dados, '-U', 'postgres', '-A', 'trust', '--encoding=UTF8', '--locale=C'], { stdio: 'ignore', env: envPg });
  execFileSync('pg_ctl', ['-D', dados, '-w', '-l', path.join(raiz, 'pg.log'), '-o', `-p ${porta} -c listen_addresses=127.0.0.1 -c unix_socket_directories=`, 'start'], { stdio: 'ignore', env: envPg });
  t.after(() => {
    execFileSync('pg_ctl', ['-D', dados, '-m', 'immediate', 'stop'], { stdio: 'ignore' });
    fs.rmSync(raiz, { recursive: true, force: true });
  });

  const url = (banco, usuario = 'postgres') => `postgres://${usuario}@127.0.0.1:${porta}/${banco}?sslmode=disable`;
  const sql = (banco, comando) => execFileSync('psql', ['-X', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-d', url(banco), '-c', comando], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

  sql('postgres', 'CREATE ROLE rito_app NOLOGIN');
  sql('postgres', 'CREATE DATABASE origem');
  execFileSync(process.execPath, ['scripts/migrar.js'], { cwd: API, stdio: 'ignore', env: { ...process.env, DATABASE_URL: url('origem'), DB_PAPEL: 'rito_app' } });

  const conteudo = Buffer.from('%PDF-1.4 documento inventado');
  const sha = crypto.createHash('sha256').update(conteudo).digest('hex');
  fs.mkdirSync(path.join(docs, 'conta-1'), { recursive: true });
  fs.writeFileSync(path.join(docs, 'conta-1', 'a.bin'), conteudo);
  sql('origem', `
    INSERT INTO contas (nome) VALUES ('Escritório Fictício A'), ('Escritório Fictício B');
    INSERT INTO documentos_arquivos (conta_id, titulo, nome_arquivo, mime, tamanho_bytes, sha256, caminho_disco, assinado)
      VALUES (1, 'Procuração', 'procuracao.pdf', 'application/pdf', ${conteudo.length}, '${sha}', 'conta-1/a.bin', true);
    INSERT INTO auditoria (conta_id, acao, entidade) VALUES (1, 'documento.upload', 'documento'), (2, 'auth.entrar', 'sessao');
  `);

  await t.test('recusa chave curta e usuário que não vê todos os escritórios', async () => {
    await assert.rejects(criarBackup({ url: url('origem'), destino: arquivo, senha: 'curta', documentos: docs }), /RITO_CHAVE_BACKUP/);
    sql('origem', 'CREATE ROLE sem_bypass LOGIN; GRANT USAGE ON SCHEMA public TO sem_bypass; GRANT SELECT ON ALL TABLES IN SCHEMA public TO sem_bypass; GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO sem_bypass');
    await assert.rejects(criarBackup({ url: url('origem', 'sem_bypass'), destino: arquivo, senha, documentos: docs }), /BYPASSRLS/);
    assert.equal(fs.existsSync(arquivo), false);
    sql('origem', 'DROP OWNED BY sem_bypass; DROP ROLE sem_bypass');
  });

  const feito = await criarBackup({ url: url('origem'), destino: arquivo, senha, documentos: docs });
  assert.deepEqual([feito.total, feito.problemas], [1, []]);
  assert.equal(fs.readFileSync(arquivo).includes('Escritório Fictício'), false, 'o arquivo precisa estar cifrado');
  await assert.rejects(criarBackup({ url: url('origem'), destino: arquivo, senha, documentos: docs }), /não sobrescreve/);

  sql('postgres', 'DROP DATABASE origem');
  fs.rmSync(docs, { recursive: true });
  sql('postgres', 'CREATE DATABASE novo');

  await t.test('chave errada ou arquivo alterado não tocam no banco', async () => {
    await assert.rejects(restaurarBackup({ url: url('novo'), origem: path.join(raiz, 'nao-existe.ritobkp'), senha, documentos: docs }), /não encontrado/);
    await assert.rejects(restaurarBackup({ url: url('novo'), origem: arquivo, senha: 'outra-chave-inventada-456', documentos: docs }), /chave está errada/);
    const alterado = path.join(raiz, 'alterado.ritobkp');
    const bytes = fs.readFileSync(arquivo);
    bytes[Math.floor(bytes.length / 2)] ^= 1;
    fs.writeFileSync(alterado, bytes);
    await assert.rejects(restaurarBackup({ url: url('novo'), origem: alterado, senha, documentos: docs }), /alterado ou cortado/);
    assert.equal(sql('novo', "SELECT count(*) FROM pg_tables WHERE schemaname = 'public'"), '0');
    assert.equal(fs.existsSync(docs), false);
  });

  const volta = await restaurarBackup({ url: url('novo'), origem: arquivo, senha, documentos: docs });
  assert.deepEqual([volta.total, volta.problemas], [1, []]);
  assert.deepEqual(fs.readFileSync(path.join(docs, 'conta-1', 'a.bin')), conteudo);
  assert.equal(sql('novo', 'SELECT count(*) FROM contas'), '2');
  assert.equal(sql('novo', 'SELECT count(*) FROM auditoria'), '2');

  await t.test('o isolamento e as travas continuam valendo depois de restaurar', () => {
    assert.equal(sql('novo', "SET ROLE rito_app; SET app.conta_id = '2'; SELECT count(*) FROM auditoria").split('\n').at(-1), '1');
    assert.throws(() => sql('novo', 'DELETE FROM auditoria'), /somente inclusão/);
    assert.throws(() => sql('novo', "UPDATE documentos_arquivos SET titulo = 'x'"), /não pode ser alterado/);
    sql('novo', "INSERT INTO contas (nome) VALUES ('Escritório Fictício C')"); // sequência continua de onde parou
    assert.equal(sql('novo', 'SELECT max(id) FROM contas'), '3');
  });

  await t.test('não restaura por cima de banco com dados', async () => {
    await assert.rejects(restaurarBackup({ url: url('novo'), origem: arquivo, senha, documentos: path.join(raiz, 'outra') }), /não está vazio/);
  });

  await t.test('scripts CLI fazem backup e restauram do zero', () => {
    const cliArquivo = path.join(raiz, 'cli.ritobkp');
    const cliDocs = path.join(raiz, 'docs-cli');
    sql('postgres', 'CREATE DATABASE cli_restaurado');
    const envBase = { ...process.env, RITO_CHAVE_BACKUP: senha };
    const outBkp = execFileSync(process.execPath, ['scripts/backup.js', cliArquivo], {
      cwd: API,
      encoding: 'utf8',
      env: { ...envBase, BACKUP_DATABASE_URL: url('novo'), DOCS_PASTA: docs },
    });
    assert.match(outBkp, /Backup gravado em .*1 documento\(s\) conferido\(s\)/);
    const outRest = execFileSync(process.execPath, ['scripts/restaurar.js', cliArquivo], {
      cwd: API,
      encoding: 'utf8',
      env: { ...envBase, BACKUP_DATABASE_URL: url('cli_restaurado'), DOCS_PASTA: cliDocs },
    });
    assert.match(outRest, /Restaurado\. 1 documento\(s\) conferido\(s\)/);
    assert.deepEqual(fs.readFileSync(path.join(cliDocs, 'conta-1', 'a.bin')), conteudo);
    assert.equal(sql('cli_restaurado', 'SELECT count(*) FROM contas'), '3');
  });

  await t.test('ignora PG* do ambiente, fecha a pasta e recusa entradas inválidas', async () => {
    const lixo = { ...process.env, PGUSER: 'usuario_inventado', PGPASSWORD: 'senha-inventada', PGSSLMODE: 'require' };
    const comLixo = path.join(raiz, 'com-lixo.ritobkp');
    await criarBackup({ url: url('novo'), destino: comLixo, senha, documentos: docs, env: lixo });
    sql('postgres', 'CREATE DATABASE fechada');
    const pastaAberta = path.join(raiz, 'pasta-aberta');
    fs.mkdirSync(pastaAberta, { mode: 0o755 });
    await restaurarBackup({ url: url('fechada'), origem: comLixo, senha, documentos: pastaAberta, env: lixo });
    assert.equal(fs.statSync(pastaAberta).mode & 0o777, 0o700);
    sql('postgres', 'CREATE DATABASE vazio2');
    const comOculto = path.join(raiz, 'com-oculto');
    fs.mkdirSync(comOculto);
    fs.writeFileSync(path.join(comOculto, '.oculto'), 'x');
    await assert.rejects(restaurarBackup({ url: url('vazio2'), origem: comLixo, senha, documentos: comOculto }), /não está vazia/);
    await assert.rejects(restaurarBackup({ url: url('vazio2'), origem: raiz, senha, documentos: path.join(raiz, 'nova') }), /não é um arquivo de backup/);
    await assert.rejects(criarBackup({ url: 'nao-e-uma-url', destino: path.join(raiz, 'y.ritobkp'), senha, documentos: docs }), /não é válido/);
  });

  await t.test('não sobrescreve em corrida, recusa atalho e restaura arquivos só para o dono', async () => {
    const disputado = path.join(raiz, 'disputado.ritobkp');
    const opcoes = { url: url('novo'), destino: disputado, senha, documentos: docs };
    const r = await Promise.allSettled([criarBackup(opcoes), criarBackup(opcoes)]);
    assert.deepEqual(r.map((x) => x.status).sort(), ['fulfilled', 'rejected']);
    assert.match(r.find((x) => x.status === 'rejected').reason.message, /não sobrescreve/);
    assert.deepEqual(fs.readdirSync(raiz).filter((n) => n.endsWith('.parcial')), []);
    sql('postgres', 'CREATE DATABASE so_dono');
    const destinoDocs = path.join(raiz, 'docs-so-dono');
    await restaurarBackup({ url: url('so_dono'), origem: disputado, senha, documentos: destinoDocs });
    assert.equal(fs.statSync(path.join(destinoDocs, 'conta-1')).mode & 0o777, 0o700);
    assert.equal(fs.statSync(path.join(destinoDocs, 'conta-1', 'a.bin')).mode & 0o777, 0o600);
    const atalho = path.join(docs, 'conta-1', 'atalho');
    fs.symlinkSync('/etc/hosts', atalho);
    const recusado = path.join(raiz, 'com-atalho.ritobkp');
    await assert.rejects(criarBackup({ ...opcoes, destino: recusado }), /não é arquivo comum/);
    assert.equal(fs.existsSync(recusado), false);
    fs.rmSync(atalho);
  });

  await t.test('avisa quando falta o arquivo de um documento', async () => {
    fs.rmSync(path.join(docs, 'conta-1', 'a.bin'));
    const r = await criarBackup({ url: url('novo'), destino: path.join(raiz, 'incompleto.ritobkp'), senha, documentos: docs });
    assert.match(r.problemas.join(), /arquivo não encontrado/);
  });
});

// Testes dos módulos da v1: Honorários (#25), Documentos privados + Adendos (#24),
// Trilha de auditoria somente-inclusão (#27) e Exportar/anonimizar LGPD (#30),
// incluindo isolamento entre escritórios via RLS e bloqueio de alteração no banco.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
let pglite, socket, servidor, base, docsDir, fecharBanco;

async function req(metodo, caminho, { corpo, cookie } = {}) {
  const res = await fetch(`${base}${caminho}`, {
    method: metodo,
    headers: {
      ...(corpo !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: corpo !== undefined ? JSON.stringify(corpo) : undefined,
  });
  const setCookie = res.headers.get('set-cookie');
  const novoCookie = setCookie ? setCookie.split(';')[0] : cookie;
  const ct = res.headers.get('content-type') || '';
  const dados = ct.includes('application/json') ? await res.json().catch(() => null) : Buffer.from(await res.arrayBuffer());
  return { status: res.status, dados, cookie: novoCookie, headers: res.headers };
}

before(async () => {
  docsDir = await fs.mkdtemp(path.join(os.tmpdir(), 'rito-docs-test-'));
  pglite = new PGlite();
  await pglite.exec('CREATE ROLE rito_app NOLOGIN');
  socket = new PGLiteSocketServer({ db: pglite, port: 0, host: '127.0.0.1' });
  await socket.start();
  const porta = socket.server?.address?.().port ?? Number(socket.getServerConn().split(':').pop());
  Object.assign(process.env, {
    CADASTRO_ABERTO: '1', // os testes criam vários escritórios (sem a variável, só a primeira conta)
    DATABASE_URL: `postgres://postgres@127.0.0.1:${porta}/postgres?sslmode=disable`,
    DB_PAPEL: 'rito_app',
    PG_MAX_CONEXOES: '1',
    DOCS_PASTA: docsDir,
    MONITOR: '0',
    WHATSAPP_PROVEDOR: 'simulador',
    IA_PROVEDOR: 'nenhum',
  });
  const db = await import('../src/db.js');
  fecharBanco = db.fecharBanco;
  db.abrirBanco();
  const { migrar } = await import('../src/migrar.js');
  await migrar(path.join(AQUI, '..', 'migracoes'));
  const { criarServidor } = await import('../server.js');
  servidor = criarServidor();
  await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${servidor.address().port}`;
});

after(async () => {
  await new Promise((ok) => servidor?.close(ok));
  await fecharBanco?.();
  await socket?.stop();
  await pglite?.close();
  if (docsDir) await fs.rm(docsDir, { recursive: true, force: true });
});

test('Honorários (#25), Documentos+Adendos (#24), Auditoria (#27) e LGPD (#30) com RLS', async () => {
  // 1. Dois escritórios distintos (para provar isolamento RLS)
  const a = await req('POST', '/api/auth/cadastro', {
    corpo: {
      escritorio: 'Escritório Alfa',
      nome: 'Marina Alfa',
      email: 'marina@alfa.test',
      senha: 'SenhaForte123',
    },
  });
  assert.equal(a.status, 201);
  const cookieA = a.cookie;

  const b = await req('POST', '/api/auth/cadastro', {
    corpo: {
      escritorio: 'Escritório Beta',
      nome: 'Carlos Beta',
      email: 'carlos@beta.test',
      senha: 'SenhaForte123',
    },
  });
  assert.equal(b.status, 201);
  const cookieB = b.cookie;

  // Advogado comum (não-dono) no escritório Alfa
  const eq = await req('POST', '/api/equipe', {
    cookie: cookieA,
    corpo: { nome: 'Lucas Advogado', email: 'lucas@alfa.test', papel: 'advogado' },
  });
  assert.equal(eq.status, 201);
  const loginAdv = await req('POST', '/api/auth/entrar', {
    corpo: { email: 'lucas@alfa.test', senha: eq.dados.senha_provisoria },
  });
  assert.equal(loginAdv.status, 200);
  const cookieAdv = loginAdv.cookie;

  // Cliente no escritório Alfa
  const cli = await req('POST', '/api/clientes', {
    cookie: cookieA,
    corpo: { nome: 'Clara Teste', tipo_pessoa: 'PF', telefone: '(11) 99999-0001', email: 'clara@cliente.test' },
  });
  assert.equal(cli.status, 201);
  const clienteId = cli.dados.cliente.id;

  // 2. Honorários (#25): não-dono bloqueado (403); dono cria e lança pagamento até quitar
  const honBloq = await req('GET', '/api/honorarios', { cookie: cookieAdv });
  assert.equal(honBloq.status, 403);

  const hon = await req('POST', '/api/honorarios', {
    cookie: cookieA,
    corpo: {
      cliente_id: clienteId,
      descricao: 'Contrato revisional (parcelado 2x)',
      modalidade: 'parcelado',
      valor_total_centavos: 800000,
      parcelas: 2,
      vencimento: '2026-12-20',
    },
  });
  assert.equal(hon.status, 201);
  const honorarioId = hon.dados.honorario.id;

  const pg1 = await req('POST', `/api/honorarios/${honorarioId}/pagamentos`, {
    cookie: cookieA,
    corpo: { valor_centavos: 500000, forma: 'pix' },
  });
  assert.equal(pg1.status, 201);
  assert.equal(pg1.dados.honorario.situacao, 'aberto');
  assert.equal(pg1.dados.honorario.recebido_centavos, 500000);

  const pg2 = await req('POST', `/api/honorarios/${honorarioId}/pagamentos`, {
    cookie: cookieA,
    corpo: { valor_centavos: 300000, forma: 'transferencia' },
  });
  assert.equal(pg2.status, 201);
  assert.equal(pg2.dados.honorario.situacao, 'quitado');

  const listaHon = await req('GET', '/api/honorarios', { cookie: cookieA });
  assert.equal(listaHon.status, 200);
  assert.equal(listaHon.dados.resumo.percentual_recebido, 100);

  // Escritório Beta não vê honorário do Alfa
  const honOutro = await req('GET', `/api/honorarios/${honorarioId}`, { cookie: cookieB });
  assert.equal(honOutro.status, 404);

  // 3. Documentos privados + Adendo imutável (#24)
  // Rejeita arquivo falsificado (texto fingindo ser PDF)
  const falso = await req('POST', '/api/documentos', {
    cookie: cookieA,
    corpo: {
      cliente_id: clienteId,
      titulo: 'Arquivo falso',
      nome_arquivo: 'falso.pdf',
      conteudo_base64: Buffer.from('nao sou pdf').toString('base64'),
    },
  });
  assert.equal(falso.status, 400);

  // Upload de PDF real válido (incluindo travessão/acentos UTF-8 no nome — regressão item 4)
  const pdfBuf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');
  const up = await req('POST', '/api/documentos', {
    cookie: cookieA,
    corpo: {
      cliente_id: clienteId,
      titulo: 'Contrato de Honorários Assinado',
      nome_arquivo: 'contrato – v2 (ação).pdf',
      conteudo_base64: pdfBuf.toString('base64'),
      assinado: true,
    },
  });
  assert.equal(up.status, 201);
  const docId = up.dados.documento.id;

  // Processo restrito + estagiário sem acesso ao processo (regressão item 1)
  const est = await req('POST', '/api/equipe', {
    cookie: cookieA,
    corpo: { nome: 'Bia Estagiária', email: 'bia@alfa.test', papel: 'estagiario' },
  });
  const loginEst = await req('POST', '/api/auth/entrar', {
    corpo: { email: 'bia@alfa.test', senha: est.dados.senha_provisoria },
  });
  const cookieEst = loginEst.cookie;

  const sec = await req('POST', '/api/equipe', {
    cookie: cookieA,
    corpo: { nome: 'Camila Secretaria', email: 'camila@alfa.test', papel: 'secretaria' },
  });
  const loginSec = await req('POST', '/api/auth/entrar', {
    corpo: { email: 'camila@alfa.test', senha: sec.dados.senha_provisoria },
  });
  const cookieSec = loginSec.cookie;

  const proc = await req('POST', '/api/processos', {
    cookie: cookieA,
    corpo: { numero_cnj: '0000832-35.2018.4.01.3202', cliente_ids: [clienteId] },
  });
  assert.equal(proc.status, 201);
  const docProc = await req('POST', '/api/documentos', {
    cookie: cookieA,
    corpo: {
      processo_id: proc.dados.processo.id,
      titulo: 'Peça sigilosa do processo',
      nome_arquivo: 'peca.pdf',
      conteudo_base64: pdfBuf.toString('base64'),
      assinado: true,
    },
  });
  assert.equal(docProc.status, 201);
  const listaEst = await req('GET', '/api/documentos', { cookie: cookieEst });
  assert.equal(listaEst.status, 200);
  assert.equal(listaEst.dados.documentos.some((d) => d.id === docProc.dados.documento.id), false);
  const dlEst = await req('GET', `/api/documentos/${docProc.dados.documento.id}/download`, { cookie: cookieEst });
  assert.equal(dlEst.status, 404);

  // Alteração de permissão registrada na auditoria (regressão item 5)
  const altPerm = await req('PATCH', `/api/equipe/${est.dados.usuario.id}`, {
    cookie: cookieA,
    corpo: { acesso_processos: 'selecionados' },
  });
  assert.equal(altPerm.status, 200);

  // Adendo imutável ligado ao original
  const adendo = await req('POST', '/api/documentos', {
    cookie: cookieA,
    corpo: {
      documento_pai_id: docId,
      titulo: 'Adendo 01 — Cláusula de parcelamento',
      nome_arquivo: 'adendo-01.pdf',
      conteudo_base64: pdfBuf.toString('base64'),
    },
  });
  assert.equal(adendo.status, 201);
  assert.equal(adendo.dados.documento.documento_pai_id, docId);

  // Download autenticado funciona no escritório Alfa (inclusive nome UTF-8) e falha (404) no Beta
  const dlA = await req('GET', `/api/documentos/${docId}/download`, { cookie: cookieA });
  assert.equal(dlA.status, 200);
  assert.deepEqual(dlA.dados, pdfBuf);
  assert.match(dlA.headers.get('content-disposition') || '', /filename\*=UTF-8''/);

  const dlB = await req('GET', `/api/documentos/${docId}/download`, { cookie: cookieB });
  assert.equal(dlB.status, 404);

  // Trigger no banco impede apagar documento assinado
  await pglite.exec('RESET ROLE');
  await assert.rejects(
    () => pglite.query('DELETE FROM documentos_arquivos WHERE id = $1', [docId]),
    /não pode ser excluído/,
  );
  await pglite.exec('SET ROLE rito_app');

  // 4. LGPD (#30): secretaria bloqueada em /exportar (regressão item 2); dono exporta e anonimiza
  const expSec = await req('GET', `/api/clientes/${clienteId}/exportar`, { cookie: cookieSec });
  assert.equal(expSec.status, 403);

  const exp = await req('GET', `/api/clientes/${clienteId}/exportar`, { cookie: cookieA });
  assert.equal(exp.status, 200);
  assert.equal(exp.dados.cliente.nome, 'Clara Teste');
  assert.equal(exp.dados.documentos_arquivos.length, 2);
  assert.equal(exp.dados.honorarios.length, 1);

  const anonSemConfirmar = await req('POST', `/api/clientes/${clienteId}/anonimizar`, {
    cookie: cookieA,
    corpo: {},
  });
  assert.equal(anonSemConfirmar.status, 400);

  const anon = await req('POST', `/api/clientes/${clienteId}/anonimizar`, {
    cookie: cookieA,
    corpo: { confirmar: true },
  });
  assert.equal(anon.status, 200);
  assert.equal(anon.dados.cliente.ativo, false);
  assert.match(anon.dados.cliente.nome, /^Titular anonimizado/);

  // 5. Auditoria somente-inclusão (#27) sem vazar nome do cliente (regressão item 3)
  const audBloq = await req('GET', '/api/auditoria', { cookie: cookieAdv });
  assert.equal(audBloq.status, 403);

  const aud = await req('GET', '/api/auditoria', { cookie: cookieA });
  assert.equal(aud.status, 200);
  assert.equal(JSON.stringify(aud.dados.registros).includes('Clara Teste'), false);
  const acoes = new Set(aud.dados.registros.map((x) => x.acao));
  for (const esperada of [
    'cliente.criar',
    'equipe.alterar_permissao',
    'honorario.criar',
    'honorario.pagamento',
    'documento.upload',
    'documento.adendo',
    'documento.download',
    'lgpd.exportar_cliente',
    'lgpd.anonimizar_cliente',
  ]) {
    assert.ok(acoes.has(esperada), `Faltou auditoria para ${esperada}`);
  }

  // Trigger no banco bloqueia UPDATE e DELETE na auditoria
  await pglite.exec('RESET ROLE');
  await assert.rejects(() => pglite.query('DELETE FROM auditoria'), /somente inclusão/);
  await assert.rejects(() => pglite.query("UPDATE auditoria SET acao = 'x'"), /somente inclusão/);
  await pglite.exec('SET ROLE rito_app');
});

test('Honorários: rejeita fixo/parcelado zerado, permite êxito zerado e bloqueia pagamento excedente (#79)', async () => {
  const dono = await req('POST', '/api/auth/cadastro', {
    corpo: {
      escritorio: 'Escritório Regressão 79',
      nome: 'Dra. Laura',
      email: 'laura@reg79.test',
      senha: 'SenhaForte123',
    },
  });
  assert.equal(dono.status, 201);
  const cookie = dono.cookie;

  const cli = await req('POST', '/api/clientes', {
    cookie,
    corpo: { nome: 'Cliente Regressão', tipo_pessoa: 'PF' },
  });
  assert.equal(cli.status, 201);
  const clienteId = cli.dados.cliente.id;

  const fixoZero = await req('POST', '/api/honorarios', {
    cookie,
    corpo: { cliente_id: clienteId, descricao: 'Fixo zerado', modalidade: 'fixo', valor_total_centavos: 0 },
  });
  assert.equal(fixoZero.status, 400);

  const parceladoZero = await req('POST', '/api/honorarios', {
    cookie,
    corpo: { cliente_id: clienteId, descricao: 'Parcelado zerado', modalidade: 'parcelado', valor_total_centavos: 0 },
  });
  assert.equal(parceladoZero.status, 400);

  const exitoZero = await req('POST', '/api/honorarios', {
    cookie,
    corpo: {
      cliente_id: clienteId,
      descricao: 'Êxito sem adiantamento',
      modalidade: 'exito',
      valor_total_centavos: 0,
      percentual_exito: 20,
    },
  });
  assert.equal(exitoZero.status, 201);
  const pgExito = await req('POST', `/api/honorarios/${exitoZero.dados.honorario.id}/pagamentos`, {
    cookie,
    corpo: { valor_centavos: 150000, forma: 'pix' },
  });
  assert.equal(pgExito.status, 201);

  const fixo = await req('POST', '/api/honorarios', {
    cookie,
    corpo: { cliente_id: clienteId, descricao: 'Consultoria', modalidade: 'fixo', valor_total_centavos: 15050 },
  });
  assert.equal(fixo.status, 201);

  const excedente = await req('POST', `/api/honorarios/${fixo.dados.honorario.id}/pagamentos`, {
    cookie,
    corpo: { valor_centavos: 15100, forma: 'pix' },
  });
  assert.equal(excedente.status, 400);

  const exato = await req('POST', `/api/honorarios/${fixo.dados.honorario.id}/pagamentos`, {
    cookie,
    corpo: { valor_centavos: 15050, forma: 'pix' },
  });
  assert.equal(exato.status, 201);
  assert.equal(exato.dados.honorario.situacao, 'quitado');
});

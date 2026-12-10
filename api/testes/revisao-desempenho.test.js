// Revisão de desempenho/robustez: certidão do DJEN (fila com prioridade e espera curta, teto de tamanho, hash, erro
// guardado, corrida do 1º arquivamento, trava só quando a certidão muda), republicação no detalhe e no prazo, máscara de
// CPF/CNPJ (inclusive o alfanumérico), filtro do lote do acervo igual ao tipoDoAto, PDF em worker com tempo máximo e
// auditoria da credencial do PJe. Tudo fictício.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
let pglite, socket, servidor, base, docsDir, dbMod;
const PDF = Buffer.from('%PDF-1.4\n% certidão fictícia\n%%EOF\n');
const NUMERO = '00008323520184013202';

async function req(metodo, caminho, { corpo, cookie } = {}) {
  const res = await fetch(`${base}${caminho}`, {
    method: metodo,
    headers: { ...(corpo !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
    body: corpo !== undefined ? JSON.stringify(corpo) : undefined,
  });
  const setCookie = res.headers.get('set-cookie');
  const ct = res.headers.get('content-type') || '';
  const dados = ct.includes('application/json') ? await res.json().catch(() => null) : Buffer.from(await res.arrayBuffer());
  return { status: res.status, dados, cookie: setCookie ? setCookie.split(';')[0] : cookie };
}

before(async () => {
  docsDir = await fs.mkdtemp(path.join(os.tmpdir(), 'rito-desempenho-test-'));
  pglite = new PGlite();
  await pglite.exec('CREATE ROLE rito_app NOLOGIN');
  socket = new PGLiteSocketServer({ db: pglite, port: 0, host: '127.0.0.1' });
  await socket.start();
  const porta = socket.server?.address?.().port ?? Number(socket.getServerConn().split(':').pop());
  Object.assign(process.env, {
    CADASTRO_ABERTO: '1', // os testes criam vários escritórios (sem a variável, só a primeira conta)
    DATABASE_URL: `postgres://postgres@127.0.0.1:${porta}/postgres?sslmode=disable`,
    DB_PAPEL: 'rito_app', PG_MAX_CONEXOES: '1', DOCS_PASTA: docsDir, MONITOR: '0',
    DJEN_URL: 'http://127.0.0.1:1', DJEN_INTERVALO_MS: '0', DJEN_TEMPO_LIMITE_MS: '2000',
    WHATSAPP_PROVEDOR: 'simulador', IA_PROVEDOR: 'nenhum', MNI_PERMITIR_TESTE: '1',
    RITO_CHAVE_SEGREDOS: 'chave-mestra-de-teste-com-mais-de-32-caracteres-seguros',
  });
  dbMod = await import('../src/db.js');
  dbMod.abrirBanco();
  const { migrar } = await import('../src/migrar.js');
  await migrar(path.join(AQUI, '..', 'migracoes'));
  const { criarServidor } = await import('../server.js');
  servidor = criarServidor();
  await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${servidor.address().port}`;
});

after(async () => {
  await new Promise((ok) => servidor?.close(ok));
  await dbMod?.fecharBanco?.();
  await socket?.stop();
  await pglite?.close();
  if (docsDir) await fs.rm(docsDir, { recursive: true, force: true });
  delete process.env.MNI_PERMITIR_TESTE;
});

// ---------- certidão: hash, teto de tamanho, fila ----------
test('certidão: hash só com [A-Za-z0-9_-] (".." não monta outra URL) e teto de 10 MB (cabeçalho e bytes lidos)', async () => {
  const { baixarCertidao, ErroDjen, MAX_CERTIDAO } = await import('../src/djen.js');
  const chamadas = [];
  const ok = async (url) => { chamadas.push(url); return new Response(PDF, { status: 200 }); };
  for (const ruim of ['..', '../x', 'a.b', 'a/b', 'a b']) {
    await assert.rejects(baixarCertidao(ruim, { fetchFn: ok }), (e) => e instanceof ErroDjen && !e.temporario, ruim);
  }
  assert.equal(chamadas.length, 0, 'hash recusado nem chega ao DJEN');
  assert.equal((await baixarCertidao('Ab_9-x', { fetchFn: ok })).tamanho, PDF.length);

  // Content-Length acima do teto: nem lê o corpo
  const declarado = async () => new Response(PDF, { status: 200, headers: { 'Content-Length': String(MAX_CERTIDAO + 1) } });
  await assert.rejects(baixarCertidao('h1', { fetchFn: declarado }), (e) => e.status === 413 && !e.temporario);
  // sem Content-Length (corpo em partes): para de ler ao passar do teto
  const partes = async () => {
    let n = 0;
    const corpo = new ReadableStream({ pull(c) { if (n++ < 12) c.enqueue(new Uint8Array(1024 * 1024)); else c.close(); } });
    return new Response(corpo, { status: 200 });
  };
  await assert.rejects(baixarCertidao('h2', { fetchFn: partes }), (e) => e.status === 413);
});

test('certidão: passa à frente das páginas da rotina e desiste rápido (503) se a fila não andar', async () => {
  const { baixarCertidao, consultarComunicacoes } = await import('../src/djen.js');
  const ordem = [];
  const devagar = (ms) => async (url) => {
    ordem.push(url.includes('/certidao') ? 'certidao' : 'pagina');
    await new Promise((r) => setTimeout(r, ms));
    if (url.includes('/certidao')) return new Response(PDF, { status: 200 });
    return new Response(JSON.stringify({ status: 'success', count: 0, items: [] }), { status: 200 });
  };
  // três consultas da "rotina" na fila; a certidão pedida depois roda logo após a que já está em andamento
  const rotina = [1, 2, 3].map(() => consultarComunicacoes({ numeroProcesso: NUMERO }, { fetchFn: devagar(80) }));
  await new Promise((r) => setTimeout(r, 10));
  const cert = baixarCertidao('hprioridade', { fetchFn: devagar(1), esperaMaxMs: 2000 });
  await Promise.all([...rotina, cert]);
  assert.deepEqual(ordem.slice(0, 2), ['pagina', 'certidao'], ordem.join(','));

  // a chamada em andamento demora mais que a espera máxima: 503 "tente de novo", sem chamar o DJEN
  ordem.length = 0;
  const lenta = consultarComunicacoes({ numeroProcesso: NUMERO }, { fetchFn: devagar(300) });
  await new Promise((r) => setTimeout(r, 10));
  await assert.rejects(baixarCertidao('hdesiste', { fetchFn: devagar(1), esperaMaxMs: 50 }), (e) => e.status === 503 && e.temporario && /instantes/.test(e.message));
  await lenta;
  assert.ok(!ordem.includes('certidao'), 'quem desistiu não roda depois');
});

// ---------- dados de um escritório (para certidão no banco, republicação e auditoria) ----------
let ctx;
async function preparar() {
  if (ctx) return ctx;
  const cad = await req('POST', '/api/auth/cadastro', { corpo: { escritorio: 'Escritório Desempenho', nome: 'Dra. Desempenho', email: 'dono@desempenho.test', senha: 'SenhaForte!2026' } });
  assert.equal(cad.status, 201, JSON.stringify(cad.dados));
  const contaId = cad.dados.conta?.id ?? cad.dados.usuario?.conta_id;
  const p = await req('POST', '/api/processos', { cookie: cad.cookie, corpo: { numero_cnj: '0000832-35.2018.4.01.3202' } });
  assert.equal(p.status, 201, JSON.stringify(p.dados));
  const item = (id, data, texto, tipoDocumento = 'Sentença') => ({ id, hash: `hrep${id}`, numero_processo: NUMERO, numeroprocessocommascara: '0000832-35.2018.4.01.3202',
    siglaTribunal: 'TRF1', tipoComunicacao: 'Intimação', tipoDocumento, data_disponibilizacao: data, texto });
  const itens = [
    item(880001, '2026-12-01', 'Intime-se a parte autora sobre a sentença proferida nos autos fictícios de desempenho.'),
    item(880002, '2026-12-08', 'INTIME-SE a parte autora sobre a sentença proferida nos autos fictícios de desempenho.'),
    item(880003, '2026-12-02', 'Decisão fictícia: manifeste-se a parte autora sobre o laudo.', 'Decisão'),
  ];
  const fetchFn = async () => new Response(JSON.stringify({ status: 'success', count: itens.length, items: itens }), { status: 200 });
  const { consultarProcessoDjen } = await import('../src/intimacoes.js');
  assert.equal((await consultarProcessoDjen(contaId, p.dados.processo.id, { fetchFn })).ok, true);
  const ids = Object.fromEntries((await dbMod.comConta(contaId, () => dbMod.linhas('SELECT id, djen_id FROM intimacoes'))).map((r) => [r.djen_id, r.id]));
  ctx = { cookie: cad.cookie, contaId, processoId: p.dados.processo.id, ids };
  return ctx;
}

test('certidão no banco: erro definitivo guardado (não chama o CNJ a cada clique), corrida do 1º arquivamento e trava só quando a certidão muda', async () => {
  const { contaId, ids } = await preparar();
  const { certidaoDaIntimacao } = await import('../src/intimacoes.js');
  const em = (fn) => dbMod.comConta(contaId, fn);
  const id = ids[880003];
  let chamadas = 0;
  const nao = async () => { chamadas++; return new Response('', { status: 404 }); };
  let r = await em(() => certidaoDaIntimacao(contaId, id, { fetchFn: nao }));
  assert.deepEqual([r.ok, r.status, chamadas], [false, 422, 1]);
  r = await em(() => certidaoDaIntimacao(contaId, id, { fetchFn: nao }));
  assert.deepEqual([r.ok, r.status, chamadas], [false, 422, 1], 'o 2º clique não chama o CNJ');
  assert.match(r.erro, /não tem certidão/);
  // erro temporário (503) não fica guardado como definitivo
  await em(() => dbMod.query('UPDATE intimacoes SET certidao_erro_em = now() - interval \'7 hours\' WHERE id = $1', [id]));
  r = await em(() => certidaoDaIntimacao(contaId, id, { fetchFn: async () => new Response('', { status: 502 }) }));
  assert.equal(r.status, 503);
  assert.equal((await em(() => dbMod.linha('SELECT certidao_erro_em FROM intimacoes WHERE id = $1', [id]))).certidao_erro_em, null);

  // corrida: outro clique arquiva enquanto este baixava → devolve a arquivada (a 1ª), não a que acabou de chegar
  const primeira = Buffer.from('%PDF-1.4\n% a primeira que chegou\n%%EOF\n');
  const corrida = async () => {
    await dbMod.query(`UPDATE intimacoes SET certidao = $2, certidao_mime = 'application/pdf', certidao_sha256 = 'x', certidao_bytes = $3,
      certidao_baixada_em = now() WHERE id = $1`, [id, primeira, primeira.length]);
    return new Response(PDF, { status: 200 });
  };
  r = await em(() => certidaoDaIntimacao(contaId, id, { fetchFn: corrida }));
  assert.equal(r.ok, true);
  assert.equal(Buffer.from(r.bytes).toString('latin1'), primeira.toString('latin1'));

  // trava (migracoes/050): mexer na certidão arquivada falha; o resto da linha (lida, upsert do DJEN) segue normal
  await assert.rejects(em(() => dbMod.query('UPDATE intimacoes SET certidao = $2 WHERE id = $1', [id, PDF])), /não pode ser alterada/);
  await assert.rejects(em(() => dbMod.query('UPDATE intimacoes SET certidao_sha256 = \'y\' WHERE id = $1', [id])), /não pode ser alterada/);
  await assert.rejects(em(() => dbMod.query('UPDATE intimacoes SET certidao = NULL WHERE id = $1', [id])), /não pode ser alterada/);
  await em(() => dbMod.query('UPDATE intimacoes SET lida_em = now(), cancelada = false WHERE id = $1', [id]));
  const gatilho = (await pglite.query(`SELECT pg_get_triggerdef(oid) AS d FROM pg_trigger WHERE tgname = 'trg_intimacoes_certidao'`)).rows[0].d;
  assert.match(gatilho, /UPDATE OF certidao/);
  assert.match(gatilho, /WHEN \(\(?old\.certidao IS NOT NULL\)?\)/i);
});

// ---------- republicação no detalhe e no prazo ----------
test('republicação: o detalhe traz o aviso e o prazo sugerido (e o criado sem início) conta da 1ª publicação', async () => {
  const { cookie, ids } = await preparar();
  const principal = ids[880002]; // a mais recente é a principal (migracoes/005)
  let r = await req('GET', `/api/intimacoes/${principal}`, { cookie });
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  const { intimacao: i, prazo_sugerido: s } = r.dados;
  assert.equal(i.republicada, true);
  assert.equal(String(i.primeira_disponibilizacao).slice(0, 10), '2026-12-01');
  assert.match(i.aviso_republicacao, /1ª disponibilização/);
  assert.ok(s.inicio < i.data_publicacao, `${s.inicio} < ${i.data_publicacao}`);
  assert.equal(s.inicio, i.primeira_publicacao);
  assert.equal(s.republicada, true);
  assert.match(s.aviso, /1ª publicação/);

  r = await req('POST', `/api/intimacoes/${principal}/prazo`, { cookie, corpo: {} });
  assert.equal(r.status, 201, JSON.stringify(r.dados));
  assert.equal(r.dados.prazo.inicio, i.primeira_publicacao);
  assert.match(r.dados.observacao, /Republicação/);
  assert.match(r.dados.aviso_republicacao, /1ª disponibilização/);

  // intimação sem republicação: nada muda
  r = await req('GET', `/api/intimacoes/${ids[880003]}`, { cookie });
  assert.equal(r.dados.intimacao.republicada, false);
  assert.equal(r.dados.intimacao.aviso_republicacao, null);
  assert.equal(r.dados.prazo_sugerido.inicio, r.dados.intimacao.data_publicacao);
});

// ---------- CPF/CNPJ ----------
test('máscara: CPF/CNPJ com "/MF sob o n.º", pontuação parcial e CNPJ alfanumérico (IN RFB 2.229/2024)', async () => {
  const { mascararDocumentos } = await import('../src/acervo.js');
  const m = (s) => mascararDocumentos(s);
  assert.equal(m('inscrito no CPF/MF sob o n.º 52998224725, residente'), 'inscrito no CPF/MF sob o n.º ***********, residente');
  assert.equal(m('CPF nº 529.982.247-25'), 'CPF nº ***.***.***-**');
  assert.equal(m('CPF: 529982247-25'), 'CPF: *********-**');
  assert.equal(m('CNPJ/MF sob o nº 11222333000181'), 'CNPJ/MF sob o nº **************');
  assert.equal(m('ré, CNPJ 12.ABC.345/01DE-35, com sede'), 'ré, CNPJ **.***.***/****-**, com sede');
  assert.equal(m('empresa de CNPJ nº 12ABC34501DE35.'), 'empresa de CNPJ nº **************.');
  assert.equal(m('sem rótulo 12.ABC.345/01DE-35'), 'sem rótulo **.***.***/****-**');
  // o resto continua: número de processo, valores e palavras em caixa alta
  const intacto = 'Processo 0000832-35.2018.4.01.3202, valor R$ 15.000,00. CNPJ DA EMPRESA RÉ AUSENTE NOS AUTOS.';
  assert.equal(m(intacto), intacto);
});

// ---------- lote do acervo ----------
test('acervo: o filtro SQL do lote aceita exatamente o que tipoDoAto aceita como decisão', async () => {
  const { tipoDoAto, ehDecisao, FILTRO_DECISAO_SQL } = await import('../src/acervo.js');
  const nomes = ['Sentença', 'SENTENÇA', 'Acórdão', 'ACÓRDÃO', 'Acordão', 'Ementa', 'Voto vencido', 'Decisão interlocutória', 'DECISÃO',
    'Tutela de urgência', 'Liminar', 'Despacho', 'Petição inicial', 'Termo de acordo', 'Petição de acordo', 'Procuração', 'Devoto', 'Embargos - decisão'];
  for (const nome of nomes) {
    const { rows: [x] } = await pglite.query(`SELECT ${FILTRO_DECISAO_SQL('$1::text', '$2::text')} AS ok`, [nome, '9']);
    assert.equal(x.ok, ehDecisao(tipoDoAto(nome, '9')), nome);
  }
  assert.equal(tipoDoAto('Termo de acordo'), 'outro', 'acordo das partes não é acórdão');
});

// ---------- PDF fora do event loop ----------
test('PDF em worker: tempo máximo encerra o worker com erro claro; PDF quebrado vira ErroLeitura', async () => {
  const { _executarEmWorker, lerPdfEmWorker, ErroLeitura } = await import('../src/pdf-worker.js');
  const t0 = Date.now();
  await assert.rejects(_executarEmWorker('setInterval(() => {}, 1000);', { eval: true, tempoMs: 200 }),
    (e) => e instanceof ErroLeitura && /demorou mais de/.test(e.message));
  assert.ok(Date.now() - t0 < 5000);
  assert.equal(await _executarEmWorker("require('node:worker_threads').parentPort.postMessage(42);", { eval: true }), 42);
  await assert.rejects(lerPdfEmWorker(Buffer.from('%PDF-1.4 quebrado')), (e) => e instanceof ErroLeitura && /PDF inválido/.test(e.message));
  const { ErroLeitura: DosAutos } = await import('../src/autos.js');
  assert.equal(DosAutos, ErroLeitura, 'autos.js reexporta a mesma classe');
});

// ---------- auditoria da credencial do PJe ----------
test('credencial do PJe: cadastrar, trocar e remover ficam na auditoria, sem senha nem CPF', async () => {
  const { cookie, contaId } = await preparar();
  const corpo = { tribunal: 'trf1', endpoint: 'https://127.0.0.1:1/pje/intercomunicacao', cpf: '52998224725', senha: 'senha-secreta-pje' };
  let r = await req('POST', '/api/mni/credenciais', { cookie, corpo });
  assert.equal(r.status, 201, JSON.stringify(r.dados));
  r = await req('POST', '/api/mni/credenciais', { cookie, corpo: { ...corpo, senha: 'outra-senha-pje' } });
  assert.equal(r.status, 201);
  assert.equal((await req('DELETE', `/api/mni/credenciais/${r.dados.credencial.id}`, { cookie, corpo: {} })).status, 200);
  const linhas = await dbMod.comConta(contaId, () => dbMod.linhas(`SELECT acao, antes::text AS antes, depois::text AS depois FROM auditoria WHERE entidade = 'credenciais_mni' ORDER BY id`));
  assert.deepEqual(linhas.map((x) => x.acao), ['mni.credencial_cadastrar', 'mni.credencial_trocar', 'mni.credencial_remover']);
  const tudo = JSON.stringify(linhas);
  assert.match(tudo, /trf1/);
  for (const segredo of ['senha-secreta-pje', 'outra-senha-pje', '52998224725', 'cifrad']) assert.ok(!tudo.includes(segredo), segredo);
});

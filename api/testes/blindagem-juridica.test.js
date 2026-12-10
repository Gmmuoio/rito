// Testes das correções de confiabilidade jurídica e LGPD:
// - DJEN por processo: cursor não avança quando completo=false (truncado)
// - Republicação: aviso explícito com primeira_disponibilizacao sem perder referência da 1ª publicação
// - Prazos em dias corridos: suspensão durante o recesso forense (CPC, art. 220) + opção suspenderRecesso=false
// - LGPD: consentimento da landing gravado em leads + anonimização completa (WhatsApp, termos e consultas) em transação
// - Guarda de IA: números e meses por extenso + frases proibidas OAB
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { calcularVencimento } from '../src/datas.js';
import { respostaConfiavel } from '../src/ia.js';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
let pglite, socket, servidor, base, docsDir, fecharBanco, dbMod;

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
  return { status: res.status, dados, cookie: novoCookie };
}

before(async () => {
  docsDir = await fs.mkdtemp(path.join(os.tmpdir(), 'rito-blindagem-test-'));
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
    DJEN_URL: 'http://127.0.0.1:1',
    DJEN_INTERVALO_MS: '0',
    DJEN_TEMPO_LIMITE_MS: '200',
    WHATSAPP_PROVEDOR: 'simulador',
    IA_PROVEDOR: 'nenhum',
  });
  dbMod = await import('../src/db.js');
  fecharBanco = dbMod.fecharBanco;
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
  await fecharBanco?.();
  await socket?.stop();
  await pglite?.close();
  if (docsDir) await fs.rm(docsDir, { recursive: true, force: true });
});

test('datas: dias corridos suspende curso no recesso (CPC art. 220) e permite desativar para prazo material', () => {
  // 10/12/2026 + 30 dias corridos com suspensão 20/12–20/01: 9 dias (11..19/12) + 21 dias (21/01..10/02) = 10/02/2027
  assert.equal(calcularVencimento('2026-12-10', 30, { diasUteis: false, suspenderRecesso: true }), '2027-02-10');
  // Sem suspensão de recesso (ex.: prazo decadencial): 10/12 + 30 = 09/01 (recesso) -> próximo dia com expediente 11/01/2027 (o recesso forense acaba em 06/01)
  assert.equal(calcularVencimento('2026-12-10', 30, { diasUteis: false, suspenderRecesso: false }), '2027-01-11');
  // padrão: não suspende (suspender sem pedir empurraria prazo material para depois do vencimento real)
  assert.equal(calcularVencimento('2026-12-10', 30, { diasUteis: false }), '2027-01-11');
});

test('IA: respostaConfiavel detecta números por extenso inventados e aceita equivalência fiel', () => {
  const orig = 'Processo 0000832-35.2018.4.01.3202: despacho em 04/12/2026 dando prazo de 15 dias.';
  assert.equal(
    respostaConfiavel(orig, 'No processo 0000832-35.2018.4.01.3202, em 4 de dezembro de 2026 foi aberto prazo de quinze dias.'),
    true,
  );
  assert.equal(
    respostaConfiavel(orig, 'No processo 0000832-35.2018.4.01.3202, prazo de quatro dias.') || respostaConfiavel(orig, 'No processo 0000832-35.2018.4.01.3202, prazo de doze dias.'),
    false,
    'pedaços da data (04/12) não autorizam número por extenso',
  );
  assert.equal(
    respostaConfiavel(orig, 'No processo 0000832-35.2018.4.01.3202, o juiz deu prazo de trinta dias.'),
    false,
  );
  assert.equal(
    respostaConfiavel(orig, 'No processo 0000832-35.2018.4.01.3202, causa ganha em 04/12/2026.'),
    false,
  );
});

test('DJEN por processo: não avança djen_ultima_data quando resposta volta truncada (completo=false)', async () => {
  const cad = await req('POST', '/api/auth/cadastro', {
    corpo: {
      escritorio: 'Escritório Teste Blindagem',
      nome: 'Dono Teste',
      email: 'dono-blindagem@exemplo.test',
      senha: 'SenhaForte!2026',
    },
  });
  assert.equal(cad.status, 201);
  const contaId = cad.dados.conta?.id ?? cad.dados.usuario?.conta_id;
  const cookie = cad.cookie;

  const p = await req('POST', '/api/processos', {
    cookie,
    corpo: { numero_cnj: '0000832-35.2018.4.01.3202', titulo: 'Processo Teste Truncado' },
  });
  assert.equal(p.status, 201);
  const procId = p.dados.processo.id;

  const { consultarProcessoDjen, consultandoDjen } = await import('../src/intimacoes.js');
  // Aguarda eventual consulta em segundo plano disparada no cadastro do processo encerrar (sem rede real)
  const chaveBg = `processo:${contaId}:${procId}`;
  for (let i = 0; i < 40 && consultandoDjen(chaveBg); i++) await new Promise((ok) => setTimeout(ok, 25));
  await dbMod.comConta(contaId, () => dbMod.query('UPDATE processos SET djen_ultima_data = NULL, djen_erro = NULL WHERE id = $1', [procId]));

  // Simula 10 páginas cheias de 100 itens -> djen.js marca completo: false
  let pag = 0;
  const fetchTruncado = async () => {
    pag++;
    const items = Array.from({ length: 100 }, (_, i) => ({
      id: pag * 1000 + i,
      hash: `h-${pag}-${i}`,
      numero_processo: '00008323520184013202',
      numeroprocessocommascara: '0000832-35.2018.4.01.3202',
      siglaTribunal: 'TRF1',
      tipoComunicacao: 'Intimação',
      tipoDocumento: 'Despacho',
      data_disponibilizacao: '2026-11-15',
      texto: `Texto fictício truncado página ${pag} item ${i}`,
    }));
    return {
      ok: true,
      status: 200,
      headers: new Headers(),
      text: async () => JSON.stringify({ status: 'success', count: 1500, items }),
    };
  };

  const res = await consultarProcessoDjen(contaId, procId, { fetchFn: fetchTruncado });
  assert.equal(res.ok, true);
  assert.equal(res.completo, false);

  const procDb = await dbMod.comConta(contaId, () => dbMod.linha('SELECT djen_ultima_data, djen_erro FROM processos WHERE id = $1', [procId]));
  assert.equal(procDb.djen_ultima_data, null, 'djen_ultima_data não deve avançar quando completo=false');
  assert.match(procDb.djen_erro || '', /Comunicações demais/);

  // Republicação: inserir duas intimações em datas diferentes com mesmo texto e conferir primeira_disponibilizacao + aviso_republicacao
  const fetchRepub = async () => ({
    ok: true,
    status: 200,
    headers: new Headers(),
    text: async () => JSON.stringify({
      status: 'success',
      count: 2,
      items: [
        {
          id: 990001,
          hash: 'h-rep-1',
          numero_processo: '00008323520184013202',
          numeroprocessocommascara: '0000832-35.2018.4.01.3202',
          siglaTribunal: 'TRF1',
          tipoComunicacao: 'Intimação',
          tipoDocumento: 'Sentença',
          data_disponibilizacao: '2026-12-01',
          texto: 'Intime-se a parte autora sobre a sentença proferida nos autos fictícios.',
        },
        {
          id: 990002,
          hash: 'h-rep-2',
          numero_processo: '00008323520184013202',
          numeroprocessocommascara: '0000832-35.2018.4.01.3202',
          siglaTribunal: 'TRF1',
          tipoComunicacao: 'Intimação',
          tipoDocumento: 'Sentença',
          data_disponibilizacao: '2026-12-08',
          texto: 'INTIME-SE a parte autora sobre a sentença proferida nos autos fictícios.',
        },
      ],
    }),
  });
  const resRep = await consultarProcessoDjen(contaId, procId, { fetchFn: fetchRepub });
  assert.equal(resRep.ok, true);
  assert.equal(resRep.completo, true);
  const listaInt = await req('GET', '/api/intimacoes?limite=500', { cookie });
  const sent = listaInt.dados.intimacoes.find((i) => i.tipo_documento === 'Sentença');
  assert.ok(sent, 'Sentença republicada deve aparecer na listagem');
  assert.equal(sent.republicada, true);
  assert.equal(String(sent.primeira_disponibilizacao).slice(0, 10), '2026-12-01');
  assert.match(sent.aviso_republicacao || '', /1ª disponibilização/);
});

test('LGPD: formulário público persiste consentimento/versão e anonimização limpa WhatsApp, termos e consultas', async () => {
  const cad = await req('POST', '/api/auth/cadastro', {
    corpo: {
      escritorio: 'Escritório LGPD Teste',
      nome: 'Dono LGPD',
      email: 'dono-lgpd@exemplo.test',
      senha: 'SenhaForte!2026',
    },
  });
  assert.equal(cad.status, 201);
  const contaId = cad.dados.conta?.id ?? cad.dados.usuario?.conta_id;
  const cookie = cad.cookie;

  // 1. Formulário público: recusa consentimento=false e grava consentimento=true + politica_versao
  const rec = await req('POST', `/api/publico/contato/${contaId}`, {
    corpo: { nome: 'Lead Recusado', email: 'rec@exemplo.test', mensagem: 'Oi', consentimento: false },
  });
  assert.equal(rec.status, 400);

  const okLead = await req('POST', `/api/publico/contato/${contaId}`, {
    corpo: {
      nome: 'Maria Titular Teste',
      telefone: '(81) 99999-0001',
      mensagem: 'Pedido de contato fictício.',
      consentimento: true,
      politica_versao: '2026-12',
    },
  });
  assert.equal(okLead.status, 201);
  const leadDb = await dbMod.comConta(contaId, () => dbMod.linha('SELECT consentiu_em, politica_versao FROM leads ORDER BY id DESC LIMIT 1'));
  
  assert.equal(leadDb.politica_versao, '2026-12');
  assert.ok(leadDb.consentiu_em);

  // 2. Criar cliente + conversa/mensagem WhatsApp + termo monitorado + consulta_registro
  const cli = await req('POST', '/api/clientes', {
    cookie,
    corpo: { nome: 'Maria Titular Teste', telefone: '81999990001', email: 'maria@exemplo.test' },
  });
  assert.equal(cli.status, 201);
  const cliId = cli.dados.cliente.id;

  await dbMod.comConta(contaId, async () => {
    const conv = await dbMod.linha(
      `INSERT INTO wa_conversas (jid, numero, nome, cliente_id) VALUES ('5581999990001@s.whatsapp.net', '5581999990001', 'Maria Titular Teste', $1) RETURNING id`,
      [cliId],
    );
    await dbMod.query(
      `INSERT INTO wa_mensagens (conversa_id, direcao, autor, texto) VALUES ($1, 'entrada', 'contato', 'Meu CPF fictício e dados pessoais')`,
      [conv.id],
    );
    await dbMod.query(
      `INSERT INTO termos_monitorados (cliente_id, termo, ativo) VALUES ($1, 'Maria Titular Teste', true)`,
      [cliId],
    );
    await dbMod.query(
      `INSERT INTO consultas_registro (tipo, termo, resultados) VALUES ('parte', 'Maria Titular Teste', 1)`,
    );
  });

  // Exportação inclui conversas e termos
  const exp = await req('GET', `/api/clientes/${cliId}/exportar`, { cookie });
  assert.equal(exp.status, 200);
  assert.equal(exp.dados.conversas_whatsapp.length, 1);
  assert.equal(exp.dados.termos_monitorados.length, 1);

  // Anonimização limpa tudo em transação
  const anon = await req('POST', `/api/clientes/${cliId}/anonimizar`, { cookie, corpo: { confirmar: true } });
  assert.equal(anon.status, 200);
  assert.equal(anon.dados.anonimizados.conversas_whatsapp, 1);
  assert.equal(anon.dados.anonimizados.mensagens_whatsapp, 1);
  assert.equal(anon.dados.anonimizados.termos_monitorados, 1);
  assert.equal(anon.dados.anonimizados.consultas_registro, 1);

  await dbMod.comConta(contaId, async () => {
    const conv = await dbMod.linha('SELECT jid, numero, nome, ia_pausada FROM wa_conversas WHERE cliente_id = $1', [cliId]);
    assert.equal(conv.numero, null);
    assert.match(conv.jid, /^anon-\d+@lgpd\.invalid$/);
    assert.equal(conv.ia_pausada, true);
    const msg = await dbMod.linha('SELECT texto FROM wa_mensagens LIMIT 1');
    assert.equal(msg.texto, '[anonimizado LGPD]');
    const termo = await dbMod.linha('SELECT termo, ativo FROM termos_monitorados WHERE cliente_id = $1', [cliId]);
    assert.equal(termo.ativo, false);
    assert.match(termo.termo, /^\[anonimizado LGPD/);
    const cons = await dbMod.linha("SELECT termo FROM consultas_registro WHERE tipo = 'parte' LIMIT 1");
    assert.equal(cons.termo, '[anonimizado LGPD]');
  });
});

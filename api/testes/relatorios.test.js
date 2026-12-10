// Financeiro único, relatórios e busca global (api/src/rotas-relatorios.js):
// só leitura, dentro do escritório (RLS) e com as mesmas exigências de papel das telas de origem.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
let pglite, socket, servidor, base, fecharBanco;

function sessao() {
  let cookie = null;
  return async (metodo, caminho, corpo) => {
    const res = await fetch(`${base}${caminho}`, {
      method: metodo,
      headers: { ...(corpo !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
      body: corpo !== undefined ? JSON.stringify(corpo) : undefined,
    });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    return { status: res.status, corpo: await res.json().catch(() => null) };
  };
}

before(async () => {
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
    MONITOR: '0',
    WHATSAPP_PROVEDOR: 'simulador',
    IA_PROVEDOR: 'nenhum',
  });
  delete process.env.DATAJUD_API_KEY;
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
});

const A = sessao(); // dono do escritório Alfa
const ADV = sessao(); // advogado sem permissão de faturar
const B = sessao(); // dono de outro escritório
const ctx = {};

test('preparação', async () => {
  const { hoje, somarDias } = await import('../src/datas.js');
  ctx.hoje = hoje();
  ctx.venceu = somarDias(ctx.hoje, -5);
  assert.equal((await A('POST', '/api/auth/cadastro', { escritorio: 'Alfa', nome: 'Ana Dona', email: 'ana@alfa.test', senha: 'SenhaForte123' })).status, 201);
  assert.equal((await B('POST', '/api/auth/cadastro', { escritorio: 'Beta', nome: 'Bia Dona', email: 'bia@beta.test', senha: 'SenhaForte123' })).status, 201);
  const r = await A('POST', '/api/equipe', { nome: 'Pedro Adv', email: 'adv@alfa.test', papel: 'advogado' });
  assert.equal((await ADV('POST', '/api/auth/entrar', { email: 'adv@alfa.test', senha: r.corpo.senha_provisoria })).status, 200);

  ctx.cli = (await A('POST', '/api/clientes', { nome: 'Clara Mendes', tipo_pessoa: 'PF', email: 'clara@ex.test' })).corpo.cliente.id;
  await A('POST', '/api/clientes', { nome: 'Construtora 100% Ltda', tipo_pessoa: 'PJ' });
  await B('POST', '/api/clientes', { nome: 'Clara de Outro Escritório', tipo_pessoa: 'PF' });

  const h = await A('POST', '/api/honorarios', { cliente_id: ctx.cli, descricao: 'Revisional', modalidade: 'parcelado', valor_total_centavos: 800000, parcelas: 2, vencimento: ctx.venceu });
  assert.equal(h.status, 201);
  assert.equal((await A('POST', `/api/honorarios/${h.corpo.honorario.id}/pagamentos`, { valor_centavos: 300000, forma: 'pix' })).status, 201);
  assert.equal((await A('POST', '/api/prazos', { descricao: 'Réplica da Clara', vencimento: somarDias(ctx.hoje, -1), cliente_id: ctx.cli })).status, 201);
});

test('financeiro: totais, série por mês e lançamentos', async () => {
  const r = await A('GET', '/api/financeiro/resumo');
  assert.equal(r.status, 200);
  const t = r.corpo.totais;
  assert.equal(t.combinado_centavos, 800000);
  assert.equal(t.recebido_centavos, 300000);
  assert.equal(t.a_receber_centavos, 500000);
  assert.equal(t.atrasado_centavos, 500000, 'o contrato venceu e tem saldo');
  assert.equal(t.recebido_mes_centavos, 300000);
  assert.equal(r.corpo.serie.length, 6, 'seis meses por padrão, inclusive os sem movimento');
  assert.equal(r.corpo.serie.at(-1).entradas_centavos, 300000);
  assert.equal(r.corpo.lancamentos.length, 1);
  assert.equal(r.corpo.lancamentos[0].tipo, 'entrada');
  assert.equal(r.corpo.a_receber[0].saldo, 500000);
  assert.equal(r.corpo.a_receber[0].atrasado, true);
});

test('financeiro: período inválido e papel sem faturamento', async () => {
  assert.equal((await A('GET', '/api/financeiro/resumo?de=2026-13-01')).status, 400);
  assert.equal((await A('GET', `/api/financeiro/resumo?de=${ctx.hoje}&ate=2020-01-01`)).status, 400);
  assert.equal((await ADV('GET', '/api/financeiro/resumo')).status, 403, 'quem não fatura não vê valores');
});

test('relatórios: blocos conforme o papel', async () => {
  const dono = await A('GET', '/api/relatorios');
  assert.equal(dono.status, 200);
  assert.equal(dono.corpo.clientes.ativos, 2);
  assert.equal(dono.corpo.prazos.atrasados, 1);
  assert.ok(dono.corpo.produtividade, 'quem fatura vê horas');
  assert.equal(dono.corpo.financeiro.receita_por_cliente[0].total, 300000);

  const adv = await ADV('GET', '/api/relatorios');
  assert.equal(adv.status, 200);
  assert.ok(adv.corpo.prazos, 'advogado vê prazos');
  assert.equal(adv.corpo.produtividade, undefined, 'sem faturar: sem horas');
  assert.equal(adv.corpo.financeiro, undefined, 'sem faturar: sem dinheiro');
});

test('busca global: acha em vários tipos, só no próprio escritório', async () => {
  const r = await A('GET', '/api/busca?q=clara');
  assert.equal(r.status, 200);
  const tipos = Object.fromEntries(r.corpo.grupos.map((g) => [g.tipo, g.itens]));
  assert.deepEqual(tipos.clientes.map((c) => c.titulo), ['Clara Mendes']);
  assert.equal(tipos.prazos[0].titulo, 'Réplica da Clara');

  const b = await B('GET', '/api/busca?q=clara');
  assert.deepEqual(b.corpo.grupos.find((g) => g.tipo === 'clientes').itens.map((c) => c.titulo), ['Clara de Outro Escritório']);
  assert.equal(b.corpo.grupos.find((g) => g.tipo === 'prazos'), undefined, 'prazo do Alfa não vaza');
});

test('busca global: curinga é texto e termo curto não busca', async () => {
  const pct = await A('GET', `/api/busca?q=${encodeURIComponent('100%')}`);
  assert.deepEqual(pct.corpo.grupos[0].itens.map((c) => c.titulo), ['Construtora 100% Ltda']);
  const so = await A('GET', `/api/busca?q=${encodeURIComponent('%%')}`);
  assert.deepEqual(so.corpo.grupos, [], '% não vira "tudo"');
  assert.deepEqual((await A('GET', '/api/busca?q=c')).corpo.grupos, []);
});

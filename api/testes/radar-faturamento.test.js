// Lembretes do faturamento no Radar (Issue #58): horas e despesas paradas na revisão para quem revisa,
// reembolso a profissionais para quem fatura e "não lançou horas no último dia útil" para quem lança.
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

const A = sessao(); // dono
const ADV = sessao(); // advogado
const REV = sessao(); // aprovar_horas, responsável pelo caso
const FAT = sessao(); // faturar
const ctx = {};

const lembretes = async (s) => {
  const r = await s('GET', '/api/radar?tipos=faturamento');
  assert.equal(r.status, 200);
  return Object.fromEntries(r.corpo.itens.map((i) => [i.id, i]));
};

test('preparação', async () => {
  const { hoje, somarDias } = await import('../src/datas.js');
  ctx.hoje = hoje();
  ctx.ha10 = somarDias(ctx.hoje, -10);
  ctx.ha20 = somarDias(ctx.hoje, -20);
  // mesma regra do Radar: o dia útil anterior (só fim de semana; feriado não entra na conta)
  let d = somarDias(ctx.hoje, -1);
  while ([0, 6].includes(new Date(`${d}T12:00:00Z`).getUTCDay())) d = somarDias(d, -1);
  ctx.util = d;

  assert.equal((await A('POST', '/api/auth/cadastro', { escritorio: 'Alfa', nome: 'Ana Dona', email: 'ana@alfa.test', senha: 'SenhaForte123' })).status, 201);
  for (const [s, chave] of [[ADV, 'adv'], [REV, 'rev'], [FAT, 'fat']]) {
    const r = await A('POST', '/api/equipe', { nome: `Pessoa ${chave}`, email: `${chave}@alfa.test`, papel: 'advogado' });
    ctx[chave] = r.corpo.usuario.id;
    assert.equal((await s('POST', '/api/auth/entrar', { email: `${chave}@alfa.test`, senha: r.corpo.senha_provisoria })).status, 200);
  }
  await A('PATCH', `/api/equipe/${ctx.rev}/faturamento`, { permissoes_extras: ['aprovar_horas'] });
  await A('PATCH', `/api/equipe/${ctx.fat}/faturamento`, { permissoes_extras: ['faturar'] });
  ctx.cli = (await A('POST', '/api/clientes', { nome: 'Cliente Um', tipo_pessoa: 'PJ' })).corpo.cliente.id;
  ctx.caso = (await A('POST', '/api/casos', { cliente_id: ctx.cli, titulo: 'Contencioso', responsavel_id: ctx.rev })).corpo.caso.id;
  ctx.outro = (await A('POST', '/api/casos', { cliente_id: ctx.cli, titulo: 'Consultivo' })).corpo.caso.id;
});

test('sem nada em aberto, ninguém recebe lembrete de revisão', async () => {
  for (const s of [A, ADV, REV, FAT]) {
    const l = await lembretes(s);
    assert.equal(l['faturamento:revisar_horas'], undefined);
    assert.equal(l['faturamento:revisar_despesas'], undefined);
    assert.equal(l['faturamento:lancar'], undefined, 'quem não lança horas não é cobrado');
  }
});

test('horas e despesas paradas na revisão: só para quem revisa aquele caso', async () => {
  assert.equal((await ADV('POST', '/api/apontamentos', { caso_id: ctx.caso, minutos: 60, descricao: 'Petição', data: ctx.ha10 })).status, 201);
  assert.equal((await ADV('POST', '/api/apontamentos', { caso_id: ctx.caso, minutos: 30, descricao: 'Recente', data: ctx.hoje })).status, 201);
  // caso de outro responsável: o REV não revisa
  assert.equal((await ADV('POST', '/api/apontamentos', { caso_id: ctx.outro, minutos: 30, descricao: 'Outro caso', data: ctx.ha10 })).status, 201);
  const d = await ADV('POST', '/api/despesas', { caso_id: ctx.caso, descricao: 'Táxi', valor_centavos: 4500, data: ctx.ha10, pago_por: 'profissional' });
  assert.equal(d.status, 201);
  ctx.despesa = d.corpo.despesa.id;

  const rev = await lembretes(REV);
  assert.equal(rev['faturamento:revisar_horas'].quantidade, 1, 'só o lançamento antigo do caso dele');
  assert.equal(rev['faturamento:revisar_horas'].urgencia, 'media');
  assert.equal(rev['faturamento:revisar_horas'].destino, 'faturamento');
  assert.equal(rev['faturamento:revisar_despesas'].quantidade, 1);

  const dono = await lembretes(A);
  assert.equal(dono['faturamento:revisar_horas'].quantidade, 2, 'o dono revisa todos os casos');

  const adv = await lembretes(ADV);
  assert.equal(adv['faturamento:revisar_horas'], undefined, 'quem não revisa não recebe');
  assert.equal(adv['faturamento:revisar_despesas'], undefined);
});

test('o que está parado há mais tempo sobe para alta', async () => {
  assert.equal((await ADV('POST', '/api/apontamentos', { caso_id: ctx.caso, minutos: 15, descricao: 'Antigo', data: ctx.ha20 })).status, 201);
  const rev = await lembretes(REV);
  assert.equal(rev['faturamento:revisar_horas'].quantidade, 2);
  assert.equal(rev['faturamento:revisar_horas'].urgencia, 'alta');
});

test('reembolso a profissional: aparece para quem fatura depois de aprovada', async () => {
  assert.equal((await lembretes(FAT))['faturamento:reembolso'], undefined, 'em aberto ainda não é reembolso');
  assert.equal((await REV('POST', `/api/despesas/${ctx.despesa}/aprovar`, {})).status, 200);
  const fat = await lembretes(FAT);
  assert.equal(fat['faturamento:reembolso'].quantidade, 1);
  assert.equal(fat['faturamento:reembolso'].destino, 'despesas');
  assert.equal((await lembretes(ADV))['faturamento:reembolso'], undefined);
  assert.equal((await FAT('POST', `/api/despesas/${ctx.despesa}/reembolso`, { pago: true })).status, 200);
  assert.equal((await lembretes(FAT))['faturamento:reembolso'], undefined, 'pago some do Radar');
});

test('não lançou no último dia útil: lembra quem costuma lançar', async () => {
  const adv = await lembretes(ADV);
  assert.equal(adv['faturamento:lancar'].urgencia, 'baixa');
  assert.equal(adv['faturamento:lancar'].destino, 'horas');
  assert.equal((await ADV('POST', '/api/apontamentos', { caso_id: ctx.caso, minutos: 30, descricao: 'Dia útil', data: ctx.util })).status, 201);
  assert.equal((await lembretes(ADV))['faturamento:lancar'], undefined);
  assert.equal((await lembretes(REV))['faturamento:lancar'], undefined, 'REV não lança horas');
});

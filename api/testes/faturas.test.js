// Testes de Revisão de horas e Fatura (Issue #58, fase 4): aprovar/ajustar/glosar/reabrir com permissão,
// pré-fatura e emissão por regime (teto, fixo + franquia, por processo mensal e único), conta a receber em
// Honorários, cancelamento e bloqueios.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
let pglite, socket, servidor, base, fecharBanco, cnj;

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
  const { digitoVerificador } = await import('../src/cnj.js');
  cnj = (n) => `${n}-${digitoVerificador(n, '2026', '8', '26', '0100')}.2026.8.26.0100`;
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

const A = sessao(); // dono (Sênior, R$ 600/h)
const ADV = sessao(); // advogado (Júnior, R$ 300/h)
const REV = sessao(); // advogado com aprovar_horas, responsável pelo caso por hora
const FAT = sessao(); // advogado com faturar
const FATR = sessao(); // faturar, mas com acesso a processos selecionados
const SEC = sessao(); // secretaria sem categoria
const B = sessao(); // outro escritório
const ctx = {};
const MES_ATUAL = new Date().toISOString().slice(0, 7);
const DE_ATUAL = `${MES_ATUAL}-01`;
const ATE_ATUAL = `${MES_ATUAL}-28`;

const lancar = async (s, corpo) => {
  const r = await s('POST', '/api/apontamentos', { descricao: 'Atividade', ...corpo });
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  return r.corpo.apontamento.id;
};
const aprovar = async (id, corpo = {}) => assert.equal((await A('POST', `/api/apontamentos/${id}/aprovar`, corpo)).status, 200);

test('preparação', async () => {
  assert.equal((await A('POST', '/api/auth/cadastro', { escritorio: 'Alfa', nome: 'Ana Dona', email: 'ana@alfa.test', senha: 'SenhaForte123' })).status, 201);
  assert.equal((await B('POST', '/api/auth/cadastro', { escritorio: 'Beta', nome: 'Bia Dona', email: 'bia@beta.test', senha: 'SenhaForte123' })).status, 201);
  ctx.dono = (await A('GET', '/api/eu')).corpo.usuario.id;
  for (const [s, chave, papel] of [[ADV, 'adv', 'advogado'], [REV, 'rev', 'advogado'], [FAT, 'fat', 'advogado'], [FATR, 'fatr', 'advogado'], [SEC, 'sec', 'secretaria']]) {
    const r = await A('POST', '/api/equipe', { nome: `Pessoa ${chave}`, email: `${chave}@alfa.test`, papel });
    ctx[chave] = r.corpo.usuario.id;
    assert.equal((await s('POST', '/api/auth/entrar', { email: `${chave}@alfa.test`, senha: r.corpo.senha_provisoria })).status, 200);
  }
  await A('PATCH', `/api/equipe/${ctx.rev}/faturamento`, { permissoes_extras: ['aprovar_horas'] });
  await A('PATCH', `/api/equipe/${ctx.fat}/faturamento`, { permissoes_extras: ['faturar'] });
  await A('PATCH', `/api/equipe/${ctx.fatr}/faturamento`, { permissoes_extras: ['faturar'] });
  assert.equal((await A('PATCH', `/api/equipe/${ctx.fatr}`, { acesso_processos: 'selecionados' })).status, 200);

  const senior = (await A('POST', '/api/categorias-profissionais', { nome: 'Sênior' })).corpo.categoria.id;
  const junior = (await A('POST', '/api/categorias-profissionais', { nome: 'Júnior' })).corpo.categoria.id;
  ctx.junior = junior;
  for (const [u, c] of [[ctx.dono, senior], [ctx.adv, junior], [ctx.rev, junior]]) await A('PATCH', `/api/equipe/${u}/faturamento`, { categoria_id: c });
  await A('POST', '/api/tabelas-honorarios', { nome: 'Padrão', padrao: true, itens: [{ categoria_id: senior, valor_hora_centavos: 60000 }, { categoria_id: junior, valor_hora_centavos: 30000 }] });

  ctx.cli = (await A('POST', '/api/clientes', { nome: 'Cliente Um', tipo_pessoa: 'PJ' })).corpo.cliente.id;
  const caso = async (titulo, cobranca, extra = {}) => {
    const id = (await A('POST', '/api/casos', { cliente_id: ctx.cli, titulo, ...extra })).corpo.caso.id;
    const r = await A('PUT', `/api/casos/${id}/cobranca`, cobranca);
    assert.equal(r.status, 200, JSON.stringify(r.corpo));
    return id;
  };
  ctx.kHora = await caso('Por hora com teto', { regime: 'por_hora', teto_centavos: 100000, teto_periodo: 'mensal' }, { responsavel_id: ctx.rev });
  ctx.kFixo = await caso('Fixo com franquia', { regime: 'fixo', valor_fixo_centavos: 300000, periodicidade: 'mensal', franquia_minutos: 120 }, { aberto_em: '2026-01-01' });
  ctx.caso = caso;
  ctx.kProcMes = await caso('Por processo mensal', { regime: 'por_processo', valor_por_processo_centavos: 50000 });
  ctx.kProcUnico = await caso('Por processo único', { regime: 'por_processo', valor_por_processo_centavos: 80000, periodicidade_processo: 'unico' });
  assert.equal((await A('GET', `/api/casos/${ctx.kProcMes}/cobranca`)).corpo.cobranca.periodicidade_processo, 'mensal', 'padrão mensal');

  for (const [n, k] of [['0000301', ctx.kProcMes], ['0000302', ctx.kProcMes], ['0000303', ctx.kProcUnico]]) {
    const p = (await A('POST', '/api/processos', { numero_cnj: cnj(n), cliente_ids: [ctx.cli] })).corpo.processo.id;
    assert.equal((await A('POST', `/api/casos/${k}/processos`, { processo_id: p })).status, 200);
  }
});

test('revisão: quem pode, ajuste e glosa com motivo, reabrir, lote', async () => {
  ctx.h1 = await lancar(ADV, { caso_id: ctx.kHora, data: '2026-09-10', minutos: 120 });
  ctx.h2 = await lancar(A, { caso_id: ctx.kHora, data: '2026-09-11', minutos: 120 });
  ctx.h3 = await lancar(ADV, { caso_id: ctx.kHora, data: '2026-09-12', minutos: 60 });
  ctx.hAberto = await lancar(ADV, { caso_id: ctx.kHora, data: '2026-09-13', minutos: 30 });
  const hRev = await lancar(REV, { caso_id: ctx.kHora, data: '2026-09-14', minutos: 30 });

  assert.equal((await ADV('POST', `/api/apontamentos/${ctx.h1}/aprovar`, {})).status, 403, 'sem permissão');
  assert.equal((await REV('POST', `/api/apontamentos/${hRev}/aprovar`, {})).status, 403, 'não revisa as próprias');
  assert.equal((await REV('POST', `/api/apontamentos/${ctx.h1}/aprovar`, { minutos_faturados: 90 })).status, 400, 'ajuste exige motivo');
  assert.equal((await REV('POST', `/api/apontamentos/${ctx.h1}/aprovar`, { minutos_faturados: 121, motivo: 'x' })).status, 400, 'não cobra mais do que trabalhou');
  let r = await REV('POST', `/api/apontamentos/${ctx.h1}/aprovar`, { minutos_faturados: 90, motivo: 'Tempo de pesquisa acima do razoável' });
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.deepEqual([r.corpo.apontamento.situacao, r.corpo.apontamento.minutos_cobrados], ['aprovado', 90]);

  assert.equal((await ADV('PATCH', `/api/apontamentos/${ctx.h1}`, { minutos: 10 })).status, 409, 'aprovado não altera');
  assert.equal((await ADV('DELETE', `/api/apontamentos/${ctx.h1}`, {})).status, 409);

  assert.equal((await A('POST', `/api/apontamentos/${ctx.h3}/glosar`, {})).status, 400, 'glosa exige motivo');
  r = await A('POST', `/api/apontamentos/${ctx.h3}/glosar`, { motivo: 'Retrabalho' });
  assert.deepEqual([r.corpo.apontamento.situacao, r.corpo.apontamento.minutos_cobrados], ['glosado', 0]);
  assert.equal((await A('POST', `/api/apontamentos/${ctx.h3}/aprovar`, {})).status, 409, 'reabra antes');
  r = await A('POST', `/api/apontamentos/${ctx.h3}/reabrir`, {});
  assert.equal(r.corpo.apontamento.situacao, 'aberto');
  await A('POST', `/api/apontamentos/${ctx.h3}/glosar`, { motivo: 'Retrabalho' });

  assert.equal((await ADV('GET', `/api/apontamentos/${ctx.h1}`)).corpo.apontamento.revisao_motivo, 'Tempo de pesquisa acima do razoável', 'o profissional vê o motivo');

  assert.equal((await REV('POST', '/api/apontamentos/aprovar-lote', { ids: [ctx.h2, hRev] })).status, 403, 'lote com hora própria é recusado inteiro');
  assert.equal((await A('POST', '/api/apontamentos/aprovar-lote', { ids: [ctx.h2, hRev] })).corpo.aprovados, 2, 'dono aprova inclusive as próprias');
  assert.equal((await A('POST', '/api/apontamentos/aprovar-lote', { ids: [ctx.h2] })).status, 409, 'já aprovado');
});

test('pré-fatura e fatura por hora com teto mensal', async () => {
  assert.equal((await ADV('GET', `/api/casos/${ctx.kHora}/pre-fatura?de=2026-09-01&ate=2026-09-30`)).status, 403);
  assert.equal((await FATR('GET', `/api/casos/${ctx.kHora}/pre-fatura?de=2026-09-01&ate=2026-09-30`)).status, 403, 'faturar exige ver todos os processos');
  assert.equal((await FAT('GET', `/api/casos/${ctx.kHora}/pre-fatura?de=2026-09-30&ate=2026-09-01`)).status, 400);

  let r = await FAT('GET', `/api/casos/${ctx.kHora}/pre-fatura?de=2026-09-01&ate=2026-09-30`);
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  const pf = r.corpo.pre_fatura;
  // h1: 90 min × R$300 = 45.000 · h2: 120 min × R$600 = 120.000 · hRev: 30 min × R$300 = 15.000 → 180.000; teto 100.000
  assert.deepEqual([pf.valores.horas_centavos, pf.valores.desconto_teto_centavos, pf.valores.total_centavos], [100000, 80000, 100000]);
  assert.equal(pf.pendencias.em_aberto, 1, 'avisa horas ainda não revisadas');
  assert.equal(pf.itens.find((i) => i.apontamento_id === ctx.h3).tipo, 'glosado');

  r = await FAT('POST', '/api/faturas', { caso_id: ctx.kHora, de: '2026-09-01', ate: '2026-09-30', vencimento: '2026-10-10' });
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  ctx.f1 = r.corpo.fatura;
  assert.equal(ctx.f1.numero, 1);
  assert.equal(Number(ctx.f1.valor_total_centavos), 100000);

  const hon = await A('GET', `/api/honorarios/${ctx.f1.honorario_id}`);
  assert.equal(hon.status, 200);
  assert.deepEqual([hon.corpo.honorario.descricao, hon.corpo.honorario.valor_total_centavos, hon.corpo.honorario.modalidade], ['Fatura nº 1 (2026-09-01 a 2026-09-30)', 100000, 'fatura']);

  assert.equal((await A('GET', `/api/apontamentos/${ctx.h1}`)).corpo.apontamento.situacao, 'faturado');
  assert.equal((await A('GET', `/api/apontamentos/${ctx.h3}`)).corpo.apontamento.situacao, 'glosado', 'glosado continua glosado, preso à fatura');
  assert.equal((await A('POST', `/api/apontamentos/${ctx.h1}/reabrir`, {})).status, 409, 'faturado não reabre');
  assert.equal((await A('POST', `/api/apontamentos/${ctx.h3}/reabrir`, {})).status, 409, 'glosado faturado não reabre');

  assert.equal((await FAT('POST', '/api/faturas', { caso_id: ctx.kHora, de: '2026-09-01', ate: '2026-09-30' })).status, 400, 'nada a faturar de novo');

  // nova hora no mesmo mês: o teto do mês já foi usado
  const extra = await lancar(A, { caso_id: ctx.kHora, data: '2026-09-20', minutos: 60 });
  await aprovar(extra);
  r = await FAT('GET', `/api/casos/${ctx.kHora}/pre-fatura?de=2026-09-01&ate=2026-09-30`);
  assert.deepEqual([r.corpo.pre_fatura.valores.horas_centavos, r.corpo.pre_fatura.valores.desconto_teto_centavos], [0, 60000]);
});

test('fixo mensal com franquia: excedente pelo valor da hora e horas faturáveis à parte', async () => {
  const f1 = await lancar(ADV, { caso_id: ctx.kFixo, data: '2026-09-05', minutos: 90 });
  const f2 = await lancar(ADV, { caso_id: ctx.kFixo, data: '2026-09-06', minutos: 60 });
  const f3 = await lancar(ADV, { caso_id: ctx.kFixo, data: '2026-10-05', minutos: 30 });
  const f4 = await lancar(ADV, { caso_id: ctx.kFixo, data: '2026-10-06', minutos: 60, faturavel: true });
  for (const id of [f1, f2, f3, f4]) await aprovar(id);

  let r = await FAT('GET', `/api/casos/${ctx.kFixo}/pre-fatura?de=2026-09-01&ate=2026-10-31`);
  const pf = r.corpo.pre_fatura;
  // fixo 2 × 300.000; setembro: 150 min contra franquia de 120 → 30 min × R$300 = 15.000; outubro: f4 faturável 60 min = 30.000
  assert.deepEqual(
    [pf.valores.fixo_centavos, pf.valores.excedente_centavos, pf.valores.horas_centavos, pf.valores.total_centavos],
    [600000, 15000, 30000, 645000],
  );
  assert.deepEqual(pf.itens.map((i) => i.tipo), ['franquia', 'excedente', 'franquia', 'hora']);

  r = await FAT('POST', '/api/faturas', { caso_id: ctx.kFixo, de: '2026-09-01', ate: '2026-10-31' });
  assert.equal(r.status, 201);
  ctx.fFixo = r.corpo.fatura;
  assert.equal(ctx.fFixo.numero, 2, 'numeração sequencial do escritório');
  r = await FAT('GET', `/api/casos/${ctx.kFixo}/pre-fatura?de=2026-10-01&ate=2026-10-31`);
  assert.equal(r.corpo.pre_fatura.valores.fixo_centavos, 0, 'mês já faturado não cobra o fixo de novo');
});

test('por processo: mensal cobra cada mês, único cobra uma vez', async () => {
  let r = await FAT('GET', `/api/casos/${ctx.kProcMes}/pre-fatura?de=${DE_ATUAL}&ate=${ATE_ATUAL}`);
  assert.equal(r.corpo.pre_fatura.valores.processos_centavos, 100000, '2 processos × R$ 500');
  assert.equal((await FAT('POST', '/api/faturas', { caso_id: ctx.kProcMes, de: DE_ATUAL, ate: ATE_ATUAL })).status, 201);
  r = await FAT('GET', `/api/casos/${ctx.kProcMes}/pre-fatura?de=${DE_ATUAL}&ate=${ATE_ATUAL}`);
  assert.equal(r.corpo.pre_fatura.valores.processos_centavos, 0, 'mesmo mês não cobra de novo');

  r = await FAT('POST', '/api/faturas', { caso_id: ctx.kProcUnico, de: DE_ATUAL, ate: ATE_ATUAL });
  ctx.fUnico = r.corpo.fatura;
  assert.equal(r.status, 201);
  assert.equal(Number(r.corpo.fatura.valor_processos_centavos), 80000);
  const det = await FAT('GET', `/api/faturas/${r.corpo.fatura.id}`);
  assert.equal(det.corpo.processos.length, 1);
  r = await FAT('GET', `/api/casos/${ctx.kProcUnico}/pre-fatura?de=${DE_ATUAL}&ate=2027-06-30`);
  assert.equal(r.corpo.pre_fatura.valores.processos_centavos, 0, 'único: nunca cobra de novo');
});

test('cancelar fatura devolve as horas; com pagamento não cancela', async () => {
  assert.equal((await FAT('POST', `/api/faturas/${ctx.f1.id}/cancelar`, {})).status, 400, 'motivo obrigatório');
  let r = await FAT('POST', `/api/faturas/${ctx.f1.id}/cancelar`, { motivo: 'Valor revisto com o cliente' });
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.equal(r.corpo.fatura.situacao, 'cancelada');
  assert.equal((await A('GET', `/api/honorarios/${ctx.f1.honorario_id}`)).corpo.honorario.situacao, 'cancelado');
  assert.equal((await A('GET', `/api/apontamentos/${ctx.h1}`)).corpo.apontamento.situacao, 'aprovado', 'volta para aprovado');
  assert.equal((await A('GET', `/api/apontamentos/${ctx.h3}`)).corpo.apontamento.fatura_id, null);
  assert.equal((await FAT('POST', `/api/faturas/${ctx.f1.id}/cancelar`, { motivo: 'x' })).status, 409, 'já cancelada');
  r = await FAT('GET', `/api/casos/${ctx.kHora}/pre-fatura?de=2026-09-01&ate=2026-09-30`);
  assert.equal(r.corpo.pre_fatura.valores.horas_centavos, 100000, 'teto do mês volta a valer');

  assert.equal((await A('POST', `/api/honorarios/${ctx.fFixo.honorario_id}/pagamentos`, { valor_centavos: 1000 })).status, 201);
  assert.equal((await FAT('POST', `/api/faturas/${ctx.fFixo.id}/cancelar`, { motivo: 'x' })).status, 409, 'fatura com pagamento');

  const lista = await FAT('GET', '/api/faturas?situacao=emitida');
  assert.ok(lista.corpo.faturas.every((f) => f.situacao === 'emitida'));
  assert.equal((await B('GET', `/api/faturas/${ctx.fFixo.id}`)).status, 404, 'outro escritório não vê');
});

test('Honorários: conta da fatura não cancela por lá; estorno; acesso com faturar', async () => {
  const hid = ctx.fFixo.honorario_id;
  let r = await A('PATCH', `/api/honorarios/${hid}`, { situacao: 'cancelado' });
  assert.equal(r.status, 409, 'cancela pela fatura');
  assert.equal(r.corpo.fatura_numero, ctx.fFixo.numero);
  assert.equal((await A('PATCH', `/api/honorarios/${hid}`, { vencimento: '2026-12-20' })).status, 200, 'outras edições seguem');
  assert.equal((await A('POST', '/api/honorarios', { cliente_id: ctx.cli, descricao: 'Manual', modalidade: 'fatura', valor_total_centavos: 100 })).status, 400, 'fatura só nasce do faturamento');

  assert.equal((await FAT('GET', '/api/honorarios')).status, 200, 'faturar acessa Honorários');
  assert.equal((await FATR('GET', '/api/honorarios')).status, 403, 'faturar sem todos os processos, não');
  assert.equal((await ADV('GET', '/api/honorarios')).status, 403);

  r = await FAT('GET', `/api/honorarios/${hid}`);
  const pg = r.corpo.pagamentos[0];
  assert.equal((await ADV('DELETE', `/api/honorarios/${hid}/pagamentos/${pg.id}`, {})).status, 403);
  assert.equal((await FAT('DELETE', `/api/honorarios/${hid}/pagamentos/999999`, {})).status, 404);
  r = await FAT('DELETE', `/api/honorarios/${hid}/pagamentos/${pg.id}`, {});
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.equal(r.corpo.honorario.recebido_centavos, 0);
  r = await FAT('POST', `/api/faturas/${ctx.fFixo.id}/cancelar`, { motivo: 'Refeita' });
  assert.equal(r.status, 200, 'depois do estorno, cancela');
  assert.equal((await A('GET', `/api/honorarios/${hid}`)).corpo.honorario.situacao, 'cancelado');

  // conta de fatura cancelada não volta por Honorários (cobraria de novo as horas liberadas)
  for (const situacao of ['aberto', 'quitado']) {
    r = await A('PATCH', `/api/honorarios/${hid}`, { situacao });
    assert.equal(r.status, 409, `cancelado → ${situacao}`);
  }
  assert.equal((await A('GET', `/api/honorarios/${hid}`)).corpo.honorario.situacao, 'cancelado');

  // estorno de conta quitada volta para aberto
  const m = (await A('POST', '/api/honorarios', { cliente_id: ctx.cli, descricao: 'Manual', modalidade: 'fixo', valor_total_centavos: 5000 })).corpo.honorario.id;
  const p = (await A('POST', `/api/honorarios/${m}/pagamentos`, { valor_centavos: 5000 })).corpo;
  assert.equal(p.honorario.situacao, 'quitado');
  r = await A('DELETE', `/api/honorarios/${m}/pagamentos/${p.pagamento.id}`, {});
  assert.equal(r.corpo.honorario.situacao, 'aberto');

  // contrato manual cancelado: estorno só depois de reabrir; reabrir manual continua permitido
  const p2 = (await A('POST', `/api/honorarios/${m}/pagamentos`, { valor_centavos: 1000 })).corpo;
  assert.equal((await A('PATCH', `/api/honorarios/${m}`, { situacao: 'cancelado' })).status, 200);
  assert.equal((await A('DELETE', `/api/honorarios/${m}/pagamentos/${p2.pagamento.id}`, {})).status, 400, 'estorno em cancelado');
  assert.equal((await A('PATCH', `/api/honorarios/${m}`, { situacao: 'aberto' })).status, 200, 'manual reabre');
  assert.equal((await A('DELETE', `/api/honorarios/${m}/pagamentos/${p2.pagamento.id}`, {})).status, 200);
});

test('sessão informa as permissões extras do faturamento', async () => {
  assert.deepEqual((await A('GET', '/api/eu')).corpo.permissoes.faturamento, ['aprovar_horas', 'aprovar_horas_todos', 'faturar', 'gerir_cobranca']);
  assert.deepEqual((await REV('GET', '/api/eu')).corpo.permissoes.faturamento, ['aprovar_horas']);
  assert.deepEqual((await ADV('GET', '/api/eu')).corpo.permissoes.faturamento, []);
});

test('hora faturável sem valor bloqueia a emissão', async () => {
  const s = await lancar(SEC, { caso_id: ctx.kHora, data: '2026-08-10', minutos: 30 });
  ctx.sSem = s;
  await aprovar(s);
  const r = await FAT('GET', `/api/casos/${ctx.kHora}/pre-fatura?de=2026-08-01&ate=2026-08-31`);
  assert.deepEqual(r.corpo.pre_fatura.pendencias.sem_valor, [s]);
  assert.equal(r.corpo.pre_fatura.pode_emitir, false);
  const e = await FAT('POST', '/api/faturas', { caso_id: ctx.kHora, de: '2026-08-01', ate: '2026-08-31' });
  assert.equal(e.status, 400);
  assert.deepEqual(e.corpo.sem_valor, [s]);
});

test('sem valor: definir a categoria e reabrir recalcula o valor e libera a fatura', async () => {
  await A('PATCH', `/api/equipe/${ctx.sec}/faturamento`, { categoria_id: ctx.junior });
  let r = await A('POST', `/api/apontamentos/${ctx.sSem}/reabrir`, {});
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.deepEqual([r.corpo.apontamento.valor_hora_centavos, r.corpo.apontamento.valor_origem], [30000, 'tabela_padrao']);
  await aprovar(ctx.sSem);
  r = await FAT('POST', '/api/faturas', { caso_id: ctx.kHora, de: '2026-08-01', ate: '2026-08-31' });
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  assert.equal(Number(r.corpo.fatura.valor_total_centavos), 15000, '30 min × R$ 300');
});

test('quem lançou por outra pessoa não revisa essas horas', async () => {
  await A('PATCH', `/api/equipe/${ctx.fat}/faturamento`, { permissoes_extras: ['faturar', 'aprovar_horas_todos'] });
  const id = await lancar(FAT, { caso_id: ctx.kHora, usuario_id: ctx.adv, data: '2026-07-10', minutos: 600 });
  assert.equal((await FAT('POST', `/api/apontamentos/${id}/aprovar`, {})).status, 403, 'lançou e aprovaria sozinho');
  assert.equal((await FAT('POST', '/api/apontamentos/aprovar-lote', { ids: [id] })).status, 403);
  assert.equal((await REV('POST', `/api/apontamentos/${id}/aprovar`, {})).status, 200, 'outra pessoa revisa');
});

test('fixo mensal só cobra os meses em que o caso existia', async () => {
  const k = await ctx.caso('Fixo curto', { regime: 'fixo', valor_fixo_centavos: 100000, periodicidade: 'mensal' }, { aberto_em: '2026-06-10' });
  assert.equal((await A('PATCH', `/api/casos/${k}`, { situacao: 'encerrado', encerrado_em: '2026-07-31' })).status, 200);
  const r = await FAT('GET', `/api/casos/${k}/pre-fatura?de=2026-01-01&ate=2026-12-31`);
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.equal(r.corpo.pre_fatura.valores.fixo_centavos, 200000, 'junho e julho');
});

test('cancelar mantém o detalhe dos processos e libera a cobrança', async () => {
  assert.equal((await FAT('POST', `/api/faturas/${ctx.fUnico.id}/cancelar`, { motivo: 'Refazer' })).status, 200);
  assert.equal((await FAT('GET', `/api/faturas/${ctx.fUnico.id}`)).corpo.processos.length, 1, 'histórico fica');
  const r = await FAT('GET', `/api/casos/${ctx.kProcUnico}/pre-fatura?de=${DE_ATUAL}&ate=${ATE_ATUAL}`);
  assert.equal(r.corpo.pre_fatura.valores.processos_centavos, 80000, 'cancelada não conta como cobrada');
});

test('limites: valor da hora acima de R$ 1 milhão é 400, não 500', async () => {
  const r = await A('POST', '/api/tabelas-honorarios', { nome: 'Cara', itens: [{ categoria_id: ctx.junior, valor_hora_centavos: 200000000 }] });
  assert.equal(r.status, 400, JSON.stringify(r.corpo));
});

test('totais da lista descontam glosa e ajuste', async () => {
  const r = await A('GET', `/api/apontamentos?caso=${ctx.kHora}&de=2026-09-01&ate=2026-09-30`);
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  const esperado = r.corpo.apontamentos.filter((a) => a.faturavel).reduce((s, a) => s + a.minutos_cobrados, 0);
  assert.equal(r.corpo.totais.minutos_faturaveis, esperado);
  assert.ok(esperado < r.corpo.totais.minutos, 'h1 ajustado e h3 glosado ficam de fora');
});

test('unidade mínima do escritório: lançamento e ajuste arredondam para cima', async () => {
  assert.equal((await ADV('GET', '/api/faturamento/config')).corpo.config.unidade_minutos, 1, 'padrão: minuto exato');
  assert.equal((await ADV('PUT', '/api/faturamento/config', { unidade_minutos: 15 })).status, 403, 'só gerir_cobranca');
  assert.equal((await A('PUT', '/api/faturamento/config', { unidade_minutos: 7 })).status, 400);
  assert.equal((await A('PUT', '/api/faturamento/config', { unidade_minutos: 15 })).status, 200);
  assert.equal((await ADV('GET', '/api/faturamento/config')).corpo.config.unidade_minutos, 15);

  const id = await lancar(ADV, { caso_id: ctx.kHora, data: '2026-05-10', minutos: 80 });
  assert.equal((await ADV('GET', `/api/apontamentos/${id}`)).corpo.apontamento.minutos, 90, '1:20 vira 1:30');
  assert.equal((await ADV('PATCH', `/api/apontamentos/${id}`, { minutos: 61 })).corpo.apontamento.minutos, 75, '1:01 vira 1:15');
  const r = await REV('POST', `/api/apontamentos/${id}/aprovar`, { minutos_faturados: 50, motivo: 'Ajuste' });
  assert.equal(r.corpo.apontamento.minutos_cobrados, 60, 'ajuste também respeita a unidade');

  assert.equal((await B('GET', '/api/faturamento/config')).corpo.config.unidade_minutos, 1, 'outro escritório não muda');
  await A('PUT', '/api/faturamento/config', { unidade_minutos: 1 });
});

test('auditoria da revisão e das faturas', async () => {
  const r = await A('GET', '/api/auditoria?limite=500');
  const acoes = new Set(r.corpo.registros.map((x) => x.acao));
  for (const a of ['apontamento.aprovar', 'apontamento.glosar', 'apontamento.reabrir', 'fatura.emitir', 'fatura.cancelar']) assert.ok(acoes.has(a), `falta ${a}`);
  assert.ok(!JSON.stringify(r.corpo.registros).includes('Retrabalho'), 'motivo (texto livre) não vai para a auditoria');
});

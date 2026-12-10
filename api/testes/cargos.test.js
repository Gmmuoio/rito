// Cargos, vários números de WhatsApp por equipe, chat da equipe e cronograma (migração 053):
//   - só o responsável cria cargo e dá cargo; a pessoa passa a ter o papel de base do cargo
//   - o servidor recusa o que o cargo não permite (módulo, ação, rota sem regra), antes das rotas e do cache
//   - sem "ver valores", nenhum campo em centavos sai do servidor
//   - WhatsApp: com alcance "equipe", só as conversas dos números/equipes da pessoa; outra conversa responde 404
//   - chat: sala de equipe só para quem é dela; conversa a dois só para os dois; texto cifrado no banco
//   - cronograma: estagiário conclui etapa, não muda data; secretaria não vê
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
    RITO_CHAVE_SEGREDOS: 'chave-de-teste-dos-cargos-0123456789',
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

const A = sessao();   // dona do escritório Alfa
const REC = sessao(); // recepcionista (equipe Trabalhista)
const EST = sessao(); // estagiário
const ADV = sessao(); // advogado sem cargo
const B = sessao();   // dono de outro escritório
const ctx = {};

test('cargos: só o responsável cria e dá cargo; o papel acompanha o cargo', async () => {
  assert.equal((await A('POST', '/api/auth/cadastro', { escritorio: 'Alfa', nome: 'Ana Dona', email: 'ana@cg.test', senha: 'SenhaForte123' })).status, 201);
  assert.equal((await B('POST', '/api/auth/cadastro', { escritorio: 'Beta', nome: 'Bia Dona', email: 'bia@cg.test', senha: 'SenhaForte123' })).status, 201);
  for (const [s, chave, papel] of [[REC, 'rec', 'advogado'], [EST, 'est', 'advogado'], [ADV, 'adv', 'advogado']]) {
    const r = await A('POST', '/api/equipe', { nome: `Pessoa ${chave}`, email: `${chave}@cg.test`, papel });
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    ctx[chave] = r.corpo.usuario.id;
    ctx[`senha_${chave}`] = r.corpo.senha_provisoria;
  }
  const cat = await A('GET', '/api/cargos');
  assert.equal(cat.status, 200);
  const modRec = cat.corpo.modelos.find((m) => m.nome === 'Recepcionista');
  const modEst = cat.corpo.modelos.find((m) => m.nome === 'Estagiário');
  // advogado sem cargo não cria cargo
  assert.equal((await ADV('POST', '/api/auth/entrar', { email: 'adv@cg.test', senha: ctx.senha_adv })).status, 200);
  assert.equal((await ADV('POST', '/api/cargos', modRec)).status, 403);
  const rec = await A('POST', '/api/cargos', modRec);
  assert.equal(rec.status, 201, JSON.stringify(rec.corpo));
  const est = await A('POST', '/api/cargos', modEst);
  assert.equal(est.status, 201);
  ctx.cargoRec = rec.corpo.cargo.id;
  ctx.cargoEst = est.corpo.cargo.id;
  // nome repetido
  assert.equal((await A('POST', '/api/cargos', modRec)).status, 409);
  // ação ou módulo inventado some na limpeza
  const lixo = await A('POST', '/api/cargos', { nome: 'Teste', papel_base: 'secretaria', permissoes: { modulos: { inventado: ['ver'], agenda: ['apagar', 'voar'] }, especiais: ['root'], alcance: 'galaxia' } });
  assert.equal(lixo.status, 201);
  assert.deepEqual(lixo.corpo.cargo.permissoes, { modulos: { agenda: ['ver', 'apagar'] }, especiais: [], alcance: 'meus' });

  const d1 = await A('POST', '/api/cargos/atribuir', { usuario_id: ctx.rec, cargo_id: ctx.cargoRec });
  assert.equal(d1.status, 200);
  assert.equal(d1.corpo.papel, 'secretaria');
  assert.equal((await A('POST', '/api/cargos/atribuir', { usuario_id: ctx.est, cargo_id: ctx.cargoEst })).corpo.papel, 'estagiario');
  // cargo de outro escritório não existe aqui
  const deB = await B('POST', '/api/cargos', { nome: 'Outro', papel_base: 'advogado' });
  assert.equal((await A('POST', '/api/cargos/atribuir', { usuario_id: ctx.rec, cargo_id: deB.corpo.cargo.id })).status, 404);
  assert.equal((await B('GET', '/api/cargos')).corpo.cargos.length, 1);

  assert.equal((await REC('POST', '/api/auth/entrar', { email: 'rec@cg.test', senha: ctx.senha_rec })).status, 200);
  assert.equal((await EST('POST', '/api/auth/entrar', { email: 'est@cg.test', senha: ctx.senha_est })).status, 200);
  const eu = await REC('GET', '/api/eu');
  assert.equal(eu.corpo.cargo.nome, 'Recepcionista');
  assert.equal(eu.corpo.usuario.papel, 'secretaria');
  // a equipe mostra o cargo de cada um
  const eq = await A('GET', '/api/equipe');
  assert.equal(eq.corpo.equipe.find((p) => p.id === ctx.rec).cargo_nome, 'Recepcionista');
});

test('cargos: o servidor recusa o que o cargo não permite e esconde valores', async () => {
  // cliente com contrato (valor em centavos)
  const cli = await A('POST', '/api/clientes', { nome: 'Carlos Cliente', telefone: '11988887777' });
  assert.equal(cli.status, 201, JSON.stringify(cli.corpo));
  ctx.cliente = cli.corpo.cliente.id;
  assert.equal((await A('POST', '/api/honorarios', { cliente_id: ctx.cliente, descricao: 'Contrato', valor_total_centavos: 500000, modalidade: 'fixo' })).status, 201);

  // recepcionista: clientes sim (sem valores), financeiro/processos/configurações não, rota sem regra não
  const lista = await REC('GET', '/api/clientes');
  assert.equal(lista.status, 200);
  const c = lista.corpo.clientes.find((x) => x.id === ctx.cliente);
  assert.ok(c);
  assert.equal(c.a_receber_centavos ?? null, null);
  const dono = (await A('GET', '/api/clientes')).corpo.clientes.find((x) => x.id === ctx.cliente);
  assert.ok(Number(dono.a_receber_centavos) > 0, 'a dona vê o valor');
  for (const [metodo, rota] of [['GET', '/api/honorarios'], ['GET', '/api/financeiro/resumo'], ['GET', '/api/processos'],
    ['GET', '/api/conexoes/whatsapp'], ['GET', '/api/tokens'], ['GET', '/api/auditoria'], ['GET', '/api/relatorios'], ['POST', '/api/cargos']]) {
    const r = await REC(metodo, rota, metodo === 'GET' ? undefined : {});
    assert.equal(r.status, 403, `${metodo} ${rota} deveria ser 403 (veio ${r.status})`);
  }
  // pode criar cliente, não pode apagar
  assert.equal((await REC('POST', '/api/clientes', { nome: 'Novo pela recepção' })).status, 201);
  assert.equal((await REC('DELETE', `/api/clientes/${ctx.cliente}`, {})).status, 403);
  // busca global: só os grupos que ela vê
  const busca = await REC('GET', '/api/busca?q=Carlos');
  assert.ok(busca.corpo.grupos.every((g) => ['clientes', 'documentos'].includes(g.tipo)));

  // a dona tira "ver" de clientes do cargo: na hora, 403 (o cache é por pessoa e cai na escrita)
  const atual = (await A('GET', '/api/cargos')).corpo.cargos.find((x) => x.id === ctx.cargoRec);
  const semClientes = { ...atual.permissoes, modulos: { ...atual.permissoes.modulos } };
  delete semClientes.modulos.clientes;
  assert.equal((await A('PATCH', `/api/cargos/${ctx.cargoRec}`, { permissoes: semClientes })).status, 200);
  assert.equal((await REC('GET', '/api/clientes')).status, 403);
  assert.equal((await A('PATCH', `/api/cargos/${ctx.cargoRec}`, { permissoes: atual.permissoes })).status, 200);
  assert.equal((await REC('GET', '/api/clientes')).status, 200);
  // cargo em uso não se apaga
  assert.equal((await A('DELETE', `/api/cargos/${ctx.cargoRec}`, {})).status, 409);
});

test('números de WhatsApp: cada equipe vê as conversas dos números dela', async () => {
  const eqs = (await A('GET', '/api/equipes')).corpo.equipes;
  const trab = eqs.find((e) => /trabalh/i.test(e.nome));
  const fam = eqs.find((e) => /fam/i.test(e.nome));
  assert.ok(trab && fam);
  assert.equal((await A('PUT', `/api/equipes/${trab.id}/membros`, { usuarios: [ctx.rec] })).status, 200);

  // recepcionista não cadastra número (sem "cadastrar números")
  assert.equal((await REC('POST', '/api/whatsapp/numeros', { nome: 'X' })).status, 403);
  const n1 = await A('POST', '/api/whatsapp/numeros', { nome: 'Trabalhista', provedor: 'simulador', setores: [trab.id] });
  assert.equal(n1.status, 201, JSON.stringify(n1.corpo));
  const n2 = await A('POST', '/api/whatsapp/numeros', { nome: 'Família', provedor: 'simulador', setores: [fam.id] });
  assert.equal(n2.status, 201);
  // equipe de outro escritório não entra
  const eqB = (await B('GET', '/api/equipes')).corpo.equipes[0];
  assert.equal((await A('PATCH', `/api/whatsapp/numeros/${n1.corpo.numero.id}`, { setores: [eqB.id] })).status, 400);
  for (const n of [n1, n2]) assert.equal((await A('POST', `/api/whatsapp/numeros/${n.corpo.numero.id}/conectar`, {})).corpo.conectado, true);
  // o endereço do webhook não aparece para quem não cadastra
  const vistos = await REC('GET', '/api/whatsapp/numeros');
  assert.equal(vistos.status, 200);
  assert.equal(vistos.corpo.numeros[0].webhook, undefined);
  assert.deepEqual(vistos.corpo.numeros.map((n) => n.nome), ['Trabalhista'], 'só o número da equipe dela');

  const s1 = await A('POST', '/api/whatsapp/inbox/simular', { numero: '11911112222', nome: 'Trabalhador', texto: 'Fui demitido', numero_id: n1.corpo.numero.id });
  assert.equal(s1.status, 200, JSON.stringify(s1.corpo));
  const s2 = await A('POST', '/api/whatsapp/inbox/simular', { numero: '11933334444', nome: 'Mãe', texto: 'Pensão do meu filho', numero_id: n2.corpo.numero.id });
  assert.equal(s2.status, 200);
  assert.equal(s1.corpo.conversa.setor_id, trab.id, 'número de uma equipe: a conversa entra nela');
  assert.equal(s2.corpo.conversa.numero_id, n2.corpo.numero.id);

  const inbox = await REC('GET', '/api/whatsapp/inbox');
  assert.equal(inbox.status, 200);
  const ids = inbox.corpo.conversas.map((x) => x.id);
  assert.ok(ids.includes(s1.corpo.conversa.id), 'vê a do número da equipe dela');
  assert.ok(!ids.includes(s2.corpo.conversa.id), 'não vê a do número da Família');
  assert.equal((await REC('GET', `/api/whatsapp/inbox/${s2.corpo.conversa.id}`)).status, 404);
  assert.equal((await REC('POST', `/api/whatsapp/inbox/${s2.corpo.conversa.id}/puxar`, {})).status, 404);
  assert.equal((await REC('GET', `/api/whatsapp/inbox/${s1.corpo.conversa.id}`)).status, 200);
  // puxa para si: pode; passar para outra pessoa: não (sem "passar conversa")
  assert.equal((await REC('POST', `/api/whatsapp/inbox/${s1.corpo.conversa.id}/puxar`, {})).status, 200);
  assert.equal((await REC('PATCH', `/api/whatsapp/inbox/${s1.corpo.conversa.id}`, { responsavel_id: ctx.adv })).status, 403);
  // o Radar também não mostra a conversa da Família para ela (nem outro item fora do cargo)
  const radar = await REC('GET', '/api/radar?de=todos');
  assert.equal(radar.status, 200);
  assert.ok(radar.corpo.itens.every((i) => ['whatsapp', 'tarefa', 'compromisso', 'lead', 'documento'].includes(i.tipo)), JSON.stringify(radar.corpo.itens.map((i) => i.tipo)));
  assert.ok(!radar.corpo.itens.some((i) => i.id === `whatsapp:${s2.corpo.conversa.id}`));
  // a dona e o advogado sem cargo veem as duas
  const todas = (await ADV('GET', '/api/whatsapp/inbox')).corpo.conversas.map((x) => x.id);
  assert.ok(todas.includes(s1.corpo.conversa.id) && todas.includes(s2.corpo.conversa.id));
  // a resposta sai pelo número da conversa
  const resp = await REC('POST', `/api/whatsapp/conversas/${s1.corpo.conversa.id}/responder`, { texto: 'Olá! Vamos ver seu caso.' });
  assert.ok([200, 201].includes(resp.status), JSON.stringify(resp.corpo));
  // número desligado: a resposta falha à vista (não sai por outro número)
  assert.equal((await A('PATCH', `/api/whatsapp/numeros/${n1.corpo.numero.id}`, { ativo: false })).status, 200);
  const falhou = await A('POST', `/api/whatsapp/conversas/${s1.corpo.conversa.id}/responder`, { texto: 'teste' });
  assert.equal(falhou.status, 409);
  assert.match(falhou.corpo.erro, /desligado/i);
});

test('chat da equipe: salas por equipe e a dois, texto cifrado', async () => {
  const salas = await REC('GET', '/api/chat/salas');
  assert.equal(salas.status, 200);
  const nomes = salas.corpo.salas.map((s) => s.sala);
  assert.ok(nomes.includes('escritorio'));
  const trab = salas.corpo.salas.find((s) => s.tipo === 'equipe');
  assert.ok(trab, 'a sala da equipe dela aparece');
  assert.equal(salas.corpo.salas.filter((s) => s.tipo === 'equipe').length, 1, 'só a equipe dela');

  assert.equal((await REC('POST', '/api/chat/salas/escritorio/mensagens', { texto: 'Bom dia, equipe!' })).status, 201);
  const lidas = await A('GET', '/api/chat/salas');
  assert.equal(lidas.corpo.salas.find((s) => s.sala === 'escritorio').nao_lidas, 1);
  const msgs = await A('GET', '/api/chat/salas/escritorio/mensagens');
  // o painel manda a sala codificada (eq:1 → eq%3A1)
  assert.notEqual((await A('GET', `/api/chat/salas/${encodeURIComponent('eq:999')}/mensagens`)).corpo?.erro, 'Rota não encontrada.');
  assert.equal((await A('GET', '/api/chat/salas/..%2F..%2Fx/mensagens')).status, 404);
  assert.equal(msgs.corpo.mensagens.at(-1).texto, 'Bom dia, equipe!');
  assert.equal((await A('GET', '/api/chat/salas')).corpo.salas.find((s) => s.sala === 'escritorio').nao_lidas, 0);

  // conversa a dois: dona e estagiário; a recepcionista não entra (nem a dona entra na dos outros)
  const [x, y] = [ctx.est, (await A('GET', '/api/eu')).corpo.usuario.id].sort((a, b) => a - b);
  const dm = `dm:${x}:${y}`;
  assert.equal((await EST('POST', `/api/chat/salas/${dm}/mensagens`, { texto: 'Pode revisar a peça?' })).status, 201);
  assert.equal((await REC('GET', `/api/chat/salas/${dm}/mensagens`)).status, 404);
  assert.equal((await REC('POST', `/api/chat/salas/${dm}/mensagens`, { texto: 'intrusa' })).status, 404);
  const [p, q] = [ctx.est, ctx.rec].sort((a, b) => a - b);
  assert.equal((await A('GET', `/api/chat/salas/dm:${p}:${q}/mensagens`)).status, 404);
  // sala de equipe de que ela não é
  const outra = (await A('GET', '/api/chat/salas')).corpo.salas.find((s) => s.tipo === 'equipe' && s.sala !== trab.sala);
  assert.equal((await REC('GET', `/api/chat/salas/${outra.sala}/mensagens`)).status, 404);
  // outro escritório não lê a sala "escritorio" daqui
  assert.equal((await B('GET', '/api/chat/salas/escritorio/mensagens')).corpo.mensagens.length, 0);
  // no banco, o texto não está em claro
  const db = await import('../src/db.js');
  const contaA = (await A('GET', '/api/eu')).corpo.conta.id;
  const cru = await db.comConta(contaA, () => db.linhas('SELECT texto FROM chat_mensagens'));
  assert.ok(cru.length >= 2 && cru.every((r) => r.texto.startsWith('v2:') && !r.texto.includes('equipe')));
  // apagar: só quem escreveu
  const minha = (await EST('GET', `/api/chat/salas/${dm}/mensagens`)).corpo.mensagens.at(-1);
  assert.equal((await A('DELETE', `/api/chat/mensagens/${minha.id}`, {})).status, 403);
  assert.equal((await EST('DELETE', `/api/chat/mensagens/${minha.id}`, {})).status, 200);
});

test('cronograma: modelo, conclusão pelo estagiário, datas só pelo advogado', async () => {
  const p = await A('POST', '/api/processos', { numero_cnj: cnj('0000531') });
  assert.equal(p.status, 201, JSON.stringify(p.corpo));
  const pid = p.corpo.processo.id;
  const crono = await A('POST', `/api/processos/${pid}/cronograma/modelo`, { modelo: 'trabalhista', inicio: '2026-01-05' });
  assert.equal(crono.status, 200, JSON.stringify(crono.corpo));
  assert.equal(crono.corpo.etapas.length, 7);
  assert.equal(crono.corpo.etapas[1].data_prevista, '2026-02-04');
  // estagiário vê o processo liberado e conclui a etapa
  assert.equal((await A('PUT', `/api/equipe/${ctx.est}/processos`, { processo_ids: [pid] })).status, 200);
  const e0 = crono.corpo.etapas[0].id;
  const e1 = crono.corpo.etapas[1].id;
  const conc = await EST('PATCH', `/api/processos/${pid}/cronograma/etapas/${e1}`, { status: 'concluida', data_realizada: '2026-02-20' });
  assert.equal(conc.status, 200, JSON.stringify(conc.corpo));
  // concluiu 16 dias depois: as seguintes andam junto (a planejada fica)
  const pericia = conc.corpo.etapas[2];
  assert.equal(pericia.data_prevista, '2026-04-21');
  assert.equal(pericia.data_planejada, '2026-04-05');
  assert.equal(pericia.desvio_dias, 16);
  assert.equal((await EST('PATCH', `/api/processos/${pid}/cronograma/etapas/${e0}`, { prevista: '2026-03-01', motivo: 'x' })).status, 403);
  assert.equal((await EST('DELETE', `/api/processos/${pid}/cronograma/etapas/${e0}`, {})).status, 403);
  // mudar a prevista exige motivo
  assert.equal((await A('PATCH', `/api/processos/${pid}/cronograma/etapas/${pericia.id}`, { prevista: '2026-05-10' })).status, 400);
  const fix = await A('PATCH', `/api/processos/${pid}/cronograma/etapas/${pericia.id}`, { prevista: '2026-05-10', motivo: 'Perito pediu prazo' });
  assert.equal(fix.status, 200);
  assert.equal(fix.corpo.etapas[3].data_prevista, '2026-07-09');
  // recepcionista (secretaria, sem processos no cargo) não vê; outro escritório não acha
  assert.equal((await REC('GET', `/api/processos/${pid}/cronograma`)).status, 403);
  assert.equal((await B('GET', `/api/processos/${pid}/cronograma`)).status, 404);
});

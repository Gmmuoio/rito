// "Cérebro" do processo (src/cerebro.js): contexto do caso para a equipe (significado de cada ato e a lei) e aviso
// automático ao cliente vinculado quando chega ato relevante (fila da secretaria, migração 037). DataJud simulado
// com a amostra pública do TRF1; os atos "novos" são acrescentados pelo teste.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const AMOSTRA = JSON.parse(fs.readFileSync(path.join(AQUI, 'amostras', 'datajud-trf1-exemplo-wiki.json'), 'utf8'));
const NUMERO = '0000832-35.2018.4.01.3202';
let pglite, socket, servidor, base, fecharBanco, dj, servidorDj;
const extras = [];

async function req(metodo, caminho, { corpo, cookie } = {}) {
  const res = await fetch(`${base}${caminho}`, {
    method: metodo,
    headers: { ...(corpo !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
    body: corpo !== undefined ? JSON.stringify(corpo) : undefined,
  });
  const setCookie = res.headers.get('set-cookie');
  return { status: res.status, dados: await res.json().catch(() => null), cookie: setCookie ? setCookie.split(';')[0] : cookie };
}
const esperar = async (cond, ms = 5000) => { const fim = Date.now() + ms; while (Date.now() < fim) { if (await cond()) return true; await new Promise((r) => setTimeout(r, 50)); } return false; };
const ato = (nome, dias = 0) => ({ codigo: 9999, nome, dataHora: new Date(Date.now() - dias * 86400000).toISOString(), complementosTabelados: [], orgaoJulgador: { codigo: '16403', nome: 'Tefé' } });

before(async () => {
  servidorDj = http.createServer((rq, rs) => {
    let c = '';
    rq.on('data', (p) => { c += p; });
    rq.on('end', () => {
      const r = structuredClone(AMOSTRA);
      r.hits.hits[0]._source.movimentos.push(...extras);
      rs.writeHead(200, { 'Content-Type': 'application/json' });
      rs.end(JSON.stringify(r));
    });
  });
  await new Promise((ok) => servidorDj.listen(0, '127.0.0.1', ok));
  pglite = new PGlite();
  await pglite.exec('CREATE ROLE rito_app NOLOGIN');
  socket = new PGLiteSocketServer({ db: pglite, port: 0, host: '127.0.0.1' });
  await socket.start();
  const porta = socket.server?.address?.().port ?? Number(socket.getServerConn().split(':').pop());
  Object.assign(process.env, {
    CADASTRO_ABERTO: '1', // os testes criam vários escritórios (sem a variável, só a primeira conta)
    DATABASE_URL: `postgres://postgres@127.0.0.1:${porta}/postgres?sslmode=disable`,
    DB_PAPEL: 'rito_app', PG_MAX_CONEXOES: '1', MONITOR: '0', WHATSAPP_PROVEDOR: 'simulador', IA_PROVEDOR: 'nenhum',
    RITO_CHAVE_SEGREDOS: 'chave-mestra-de-teste-com-mais-de-32-caracteres-seguros',
    DATAJUD_URL: `http://127.0.0.1:${servidorDj.address().port}`, DATAJUD_API_KEY: 'chave-de-teste', DATAJUD_INTERVALO_MS: '0', DATAJUD_ESPERA_MS: '0',
    LEGISLACAO_INDICE: path.join(AQUI, 'nao-existe.sqlite'),
  });
  const db = await import('../src/db.js');
  fecharBanco = db.fecharBanco;
  db.abrirBanco();
  const { migrar } = await import('../src/migrar.js');
  await migrar(path.join(AQUI, '..', 'migracoes'));
  const { criarServidor } = await import('../server.js');
  dj = await import('../src/monitor.js');
  servidor = criarServidor();
  await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${servidor.address().port}`;
});

after(async () => {
  const { fecharLegislacao } = await import('../src/legislacao.js');
  await fecharLegislacao();
  if (servidor) await new Promise((ok) => servidor.close(ok));
  if (servidorDj) await new Promise((ok) => servidorDj.close(ok));
  if (fecharBanco) await fecharBanco();
  if (socket) await socket.stop();
  if (pglite) await pglite.close();
});

test('aviso ao cliente: texto-modelo com o que aconteceu e o próximo passo, sem prazo nem opinião', async () => {
  const { textoAtualizacao } = await import('../src/cerebro.js');
  const t = textoAtualizacao({ nome: 'Maria', escritorio: 'Escritório X', numero_cnj: NUMERO, eventos: [{ data: '2026-12-07', tipo: 'sentenca' }, { data: '2026-11-02', tipo: 'audiencia' }] });
  assert.match(t, /^Olá, Maria! Aqui é a secretaria do Escritório X\. Tem novidade no seu processo 0000832-35\.2018\.4\.01\.3202:/);
  assert.match(t, /• 07\/12\/2026: o juiz deu a sentença/);
  assert.match(t, /• 02\/11\/2026: foi marcada uma audiência/);
  assert.match(t, /O seu advogado está analisando a sentença/);
  assert.match(t, /responda SAIR/);
  assert.doesNotMatch(t, /\bdias?\b|prazo|ganh|perd/i);
  const { ramoDoProcesso } = await import('../src/cerebro-conhecimento.js');
  assert.equal(ramoDoProcesso({ tribunal: 'trt2' }), 'trabalho');
  assert.equal(ramoDoProcesso({ segmento: 'Justiça Federal', tribunal: 'trf1' }), 'civel');
});

test('cérebro do processo e aviso automático ao cliente vinculado (automático, revisar, desligado)', async () => {
  const cad = await req('POST', '/api/auth/cadastro', { corpo: { escritorio: 'Escritório Cérebro', nome: 'Dra. Clara Dona', email: 'clara@cerebro.test', senha: 'SenhaForte123' } });
  assert.equal(cad.status, 201);
  const dona = cad.cookie;
  const contaId = cad.dados.conta.id;
  const nova = await req('POST', '/api/equipe', { cookie: dona, corpo: { nome: 'Sofia Secretária', email: 'sofia@cerebro.test', papel: 'secretaria' } });
  const sec = (await req('POST', '/api/auth/entrar', { corpo: { email: 'sofia@cerebro.test', senha: nova.dados.senha_provisoria } })).cookie;

  const cli = await req('POST', '/api/clientes', { cookie: dona, corpo: { nome: 'Rui Cliente', telefone: '(11) 91234-5678', whatsapp_autorizado: true } });
  assert.equal(cli.status, 201, JSON.stringify(cli.dados));
  const clienteId = cli.dados.cliente.id;
  const pr = await req('POST', '/api/processos', { cookie: dona, corpo: { numero_cnj: NUMERO, cliente_ids: [clienteId], polo: 'ativo' } });
  assert.equal(pr.status, 201, JSON.stringify(pr.dados));
  const processoId = pr.dados.processo.id;
  // a 1ª sincronização (histórico inteiro) não avisa ninguém
  assert.ok(await esperar(async () => !dj.sincronizando(contaId, processoId) && (await req('GET', `/api/processos/${processoId}`, { cookie: dona })).dados?.movimentacoes?.length > 0), 'primeira sincronização');
  const avisos = async (situacao) => (await req('GET', `/api/whatsapp/avisos${situacao ? `?situacao=${situacao}` : ''}`, { cookie: dona })).dados.avisos;
  assert.equal((await avisos()).length, 0, 'histórico do processo não vira aviso');

  // ato novo, mas a consulta do processo não está liberada para o cliente ("alguns" é o padrão): sem aviso
  extras.push(ato('Audiência Designada'));
  await dj.sincronizarProcesso(contaId, processoId);
  assert.equal((await avisos()).length, 0, 'consulta não liberada');

  // liberada: sentença nova vira aviso na fila, junto com a audiência ainda não avisada? não: só os atos novos desta sincronização
  await req('PATCH', `/api/processos/${processoId}/clientes/${clienteId}`, { cookie: dona, corpo: { whatsapp_consulta: true } });
  extras.push(ato('Procedência'), ato('Juntada de Petição'), ato('Sentença antiga', 400));
  await dj.sincronizarProcesso(contaId, processoId);
  let lista = await avisos();
  assert.equal(lista.length, 1);
  assert.equal(lista[0].situacao, 'pendente');
  assert.equal(lista[0].cliente_nome, 'Rui Cliente');
  assert.match(lista[0].texto, /Olá, Rui!.*Escritório Cérebro.*0000832-35\.2018\.4\.01\.3202/s);
  assert.match(lista[0].texto, /o juiz deu a sentença/);
  assert.doesNotMatch(lista[0].texto, /Juntada|antiga/, 'só atos relevantes e recentes');
  assert.equal(lista[0].eventos.length, 1);

  // outro ato antes de enviar: o cliente recebe UMA mensagem com os dois
  extras.push(ato('Trânsito em julgado'));
  await dj.sincronizarProcesso(contaId, processoId);
  lista = await avisos();
  assert.equal(lista.length, 1, 'junta no aviso que ainda não saiu');
  assert.equal(lista[0].eventos.length, 2);
  assert.match(lista[0].texto, /não cabe mais recurso/);

  // a secretaria vê que há aviso na fila, mas não o andamento do processo
  const filaSec = (await req('GET', '/api/whatsapp/fila', { cookie: sec })).dados.fila.find((f) => f.tipo === 'atualizacao');
  assert.deepEqual([filaSec.texto, filaSec.eventos], ['[aviso de processo ao cliente]', null]);
  // telefone corrigido no cadastro antes do envio: o aviso vai para o número novo, não para o antigo
  await req('PATCH', `/api/clientes/${clienteId}`, { cookie: dona, corpo: { telefone: '(11) 97777-1234' } });

  // envio pela fila (simulador conectado): a mensagem entra na conversa do cliente
  await req('POST', '/api/whatsapp/inbox/simular', { cookie: dona, corpo: { numero: '11900000000', texto: 'oi' } }); // conecta o simulador
  const env = await req('POST', '/api/whatsapp/fila/enviar', { cookie: dona, corpo: {} });
  assert.equal(env.status, 200, JSON.stringify(env.dados));
  lista = await avisos();
  assert.equal(lista[0].situacao, 'enviada');
  const conversas = (await req('GET', '/api/whatsapp/inbox', { cookie: dona })).dados.conversas;
  const doRui = conversas.find((c) => c.numero === '5511977771234');
  assert.ok(doRui, 'aviso foi para o telefone novo');
  assert.equal(conversas.find((c) => c.numero === '5511912345678'), undefined, 'nada para o número antigo');
  // o aviso aparece na conversa como "modelo": a secretaria vê só o rótulo, não o andamento
  const naConversaSec = (await req('GET', `/api/whatsapp/inbox/${doRui.id}`, { cookie: sec })).dados.mensagens.find((m) => m.direcao === 'saida');
  assert.equal(naConversaSec.texto, '[resumo do processo enviado ao cliente]');

  // modo revisar: fica esperando; a secretaria não aprova; o advogado edita e aprova, ou descarta
  assert.equal((await req('PATCH', '/api/whatsapp/config', { cookie: dona, corpo: { atualizar_cliente: { modo: 'revisar' } } })).status, 200);
  extras.push(ato('Concessão de liminar'));
  await dj.sincronizarProcesso(contaId, processoId);
  lista = await avisos('revisao');
  assert.equal(lista.length, 1);
  assert.match(lista[0].texto, /o juiz tomou uma decisão/);
  assert.equal((await req('POST', `/api/whatsapp/avisos/${lista[0].id}/aprovar`, { cookie: sec, corpo: {} })).status, 403);
  let r = await req('POST', `/api/whatsapp/avisos/${lista[0].id}/aprovar`, { cookie: dona, corpo: { texto: 'Olá, Rui! Saiu uma decisão no seu processo. Te ligo hoje para explicar.' } });
  assert.deepEqual(r.dados, { ok: true, situacao: 'pendente' });
  assert.equal((await req('POST', `/api/whatsapp/avisos/${lista[0].id}/descartar`, { cookie: dona, corpo: {} })).status, 409, 'já aprovado');
  assert.match((await avisos('pendente'))[0].texto, /Te ligo hoje/);
  // ato novo depois da aprovação: o aviso aprovado NÃO ganha texto novo (sairia sem revisão); vira outro, em revisão
  extras.push(ato('Concessão de tutela antecipada'));
  await dj.sincronizarProcesso(contaId, processoId);
  const aprovado = (await avisos('pendente'))[0];
  assert.match(aprovado.texto, /Te ligo hoje/, 'o aprovado fica como foi aprovado');
  assert.equal(aprovado.eventos.length, 1);
  const novoEmRevisao = await avisos('revisao');
  assert.equal(novoEmRevisao.length, 1, 'o ato novo espera revisão');
  await req('POST', `/api/whatsapp/avisos/${novoEmRevisao[0].id}/descartar`, { cookie: dona, corpo: {} });

  // desligado: nada
  await req('PATCH', '/api/whatsapp/config', { cookie: dona, corpo: { atualizar_cliente: { modo: 'desligado' } } });
  extras.push(ato('Acórdão'));
  const antes = (await avisos()).length;
  await dj.sincronizarProcesso(contaId, processoId);
  assert.equal((await avisos()).length, antes);
  assert.equal((await req('PATCH', '/api/whatsapp/config', { cookie: dona, corpo: { atualizar_cliente: { modo: 'qualquer' } } })).status, 400);

  // cliente que pediu SAIR (sem autorização) tem o aviso cancelado na hora de enviar
  await req('PATCH', `/api/clientes/${clienteId}`, { cookie: dona, corpo: { whatsapp_autorizado: false } });
  await req('POST', '/api/whatsapp/fila/enviar', { cookie: dona, corpo: {} });
  const cancelado = (await avisos()).find((a) => /Te ligo hoje/.test(a.texto));
  assert.equal(cancelado.situacao, 'cancelada');

  // cérebro para a equipe: cada ato com o significado e a lei (sem o índice instalado, fica a referência e o link oficial)
  assert.equal((await req('GET', `/api/processos/${processoId}/cerebro`, { cookie: sec })).status, 403, 'secretaria não');
  const c = (await req('GET', `/api/processos/${processoId}/cerebro`, { cookie: dona })).dados;
  // a amostra é do Juizado Especial Federal: recurso inominado e embargos da Lei 9.099, não a apelação do CPC
  assert.equal(c.ramo, 'juizado');
  const sentenca = c.atos.find((a) => a.tipo === 'sentenca');
  assert.ok(sentenca, JSON.stringify(c.atos.map((a) => a.tipo)));
  assert.deepEqual(sentenca.fundamentos.map((f) => f.referencia), ['art. 38 da Lei 9.099/1995', 'art. 41 da Lei 9.099/1995', 'art. 42 da Lei 9.099/1995', 'art. 48 da Lei 9.099/1995']);
  assert.match(sentenca.fundamentos[0].fonte, /planalto\.gov\.br\/ccivil_03\/leis\/l9099/);
  assert.match(c.contexto_ia, /Fase: /);
  assert.match(c.indice_legislacao, /não instalado/);
  assert.match(c.aviso, /confira vigência/);
  const comIa = (await req('GET', `/api/processos/${processoId}/cerebro?ia=1`, { cookie: dona })).dados;
  assert.equal(comIa.ia.fonte, 'regras', 'sem IA configurada, fica só o das regras');
});

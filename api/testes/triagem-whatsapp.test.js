// Assistente de atendimento pelo WhatsApp (simulador), de ponta a ponta: desligado não muda nada; ligado, o contato
// novo é acolhido, entendido, recebe a lista de documentos do caso, marca a reunião na agenda e o lead anda no funil.
// Dados fictícios.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
let pglite, socket, servidor, base, fecharBanco;

async function req(metodo, caminho, { corpo, cookie } = {}) {
  const res = await fetch(`${base}${caminho}`, {
    method: metodo,
    headers: { ...(corpo !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
    body: corpo !== undefined ? JSON.stringify(corpo) : undefined,
  });
  const setCookie = res.headers.get('set-cookie');
  return { status: res.status, dados: await res.json().catch(() => null), cookie: setCookie ? setCookie.split(';')[0] : cookie };
}

before(async () => {
  pglite = new PGlite();
  await pglite.exec('CREATE ROLE rito_app NOLOGIN');
  socket = new PGLiteSocketServer({ db: pglite, port: 0, host: '127.0.0.1' });
  await socket.start();
  const porta = socket.server?.address?.().port ?? Number(socket.getServerConn().split(':').pop());
  Object.assign(process.env, {
    CADASTRO_ABERTO: '1', DATABASE_URL: `postgres://postgres@127.0.0.1:${porta}/postgres?sslmode=disable`,
    DB_PAPEL: 'rito_app', PG_MAX_CONEXOES: '1', MONITOR: '0', WHATSAPP_PROVEDOR: 'simulador', WA_SIMULADOR_MS: '0', IA_PROVEDOR: 'nenhum',
    RITO_CHAVE_SEGREDOS: 'chave-mestra-de-teste-com-mais-de-32-caracteres-seguros', DATAJUD_URL: 'http://127.0.0.1:9', DATAJUD_TENTATIVAS: '1',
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
  if (servidor) await new Promise((ok) => servidor.close(ok));
  if (fecharBanco) await fecharBanco();
  if (socket) await socket.stop();
  if (pglite) await pglite.close();
});

test('assistente pelo WhatsApp: desligado segue a mensagem fixa; ligado entende, pede documentos, marca reunião e mexe no funil', async () => {
  const cad = await req('POST', '/api/auth/cadastro', { corpo: { escritorio: 'Escritório Exemplo', nome: 'Dora Dona', email: 'dora@assistente.test', senha: 'SenhaForte123' } });
  assert.equal(cad.status, 201, JSON.stringify(cad.dados));
  const dona = cad.cookie;
  const sec = await req('POST', '/api/equipe', { cookie: dona, corpo: { nome: 'Sara Secretária', email: 'sara@assistente.test', papel: 'secretaria' } });
  const sara = (await req('POST', '/api/auth/entrar', { corpo: { email: 'sara@assistente.test', senha: sec.dados.senha_provisoria } })).cookie;
  await req('POST', '/api/whatsapp/qr/iniciar', { cookie: dona, corpo: {} });
  assert.equal((await req('POST', '/api/whatsapp/qr/consultar', { cookie: dona, corpo: {} })).dados.status, 'conectado');
  const zap = (numero, texto, nome) => req('POST', '/api/whatsapp/simulador/mensagem', { cookie: dona, corpo: { numero, texto, nome } });

  // desligado por padrão: o contato novo recebe a mensagem fixa até o escritório ligar o assistente
  let cfg = await req('GET', '/api/whatsapp/assistente', { cookie: sara });
  assert.equal(cfg.status, 200);
  assert.equal(cfg.dados.config.ativo, false);
  let r = await zap('21944440010', 'Oi, queria falar com um advogado', 'Ana Exemplo');
  assert.equal(r.dados.acao, 'lead');
  assert.match(r.dados.resposta.texto, /Recebemos sua mensagem/);

  // ligado no botão: o contato novo já é atendido e triado sozinho
  assert.equal((await req('PUT', '/api/whatsapp/assistente', { cookie: dona, corpo: { ativo: true } })).status, 200);
  r = await zap('21944440009', 'Oi, meu chefe não me pagou as horas extras', 'Beto Exemplo');
  assert.equal(r.dados.acao, 'triagem');
  assert.match(r.dados.resposta.texto, /Aqui é Assistente/);

  // desligado pelo escritório: mensagem fixa, como sempre
  assert.equal((await req('PUT', '/api/whatsapp/assistente', { cookie: dona, corpo: { ativo: false } })).status, 200);
  r = await zap('21988880001', 'Boa tarde, fui demitido', 'Fulano Exemplo');
  assert.equal(r.dados.acao, 'lead');
  assert.match(r.dados.resposta.texto, /Recebemos sua mensagem/);

  // configuração: só o dono muda; a secretaria vê
  assert.equal(cfg.dados.podeEditar, false);
  assert.equal((await req('PUT', '/api/whatsapp/assistente', { cookie: sara, corpo: { ativo: true } })).status, 403);
  assert.equal((await req('PUT', '/api/whatsapp/assistente', { cookie: dona, corpo: { info: { horario: 'consulta a partir de R$ 200' } } })).status, 400, 'sem preço no cadastro');
  r = await req('PUT', '/api/whatsapp/assistente', { cookie: dona, corpo: { ativo: true, nome: 'Patrícia', agenda: { dias: [0, 1, 2, 3, 4, 5, 6], inicio: '08:00', fim: '20:00', duracao_min: 30, antecedencia_horas: 1, opcoes: 2, modalidade: 'online', local: '' } } });
  assert.equal(r.status, 200, JSON.stringify(r.dados));

  // a conversa do print: lê, entende e não pergunta o que a pessoa já disse
  r = await zap('21977770002', 'Bom dia dra', 'Maria Souza');
  assert.equal(r.dados.acao, 'triagem');
  assert.match(r.dados.resposta.texto, /^Bom dia, Maria! Aqui é Patrícia, do atendimento do Escritório Exemplo\./);
  r = await zap('21977770002', 'Meu patrão min demitiu comigo gravida');
  assert.match(r.dados.resposta.texto, /grávida|gravidez/);
  assert.match(r.dados.resposta.texto, /Quando foi a demissão\?/);
  // enquanto o assistente conduz: fora das filas da equipe, no filtro Assistente e em Assistente › Conversas
  let caixa = (await req('GET', '/api/whatsapp/inbox', { cookie: dona })).dados;
  const daMaria = () => caixa.conversas.find((c) => c.nome === 'Maria Souza');
  assert.equal(daMaria().com_assistente, true);
  assert.equal(caixa.contadores.assistente, 2, "Maria e Beto estão com o assistente");
  assert.equal(caixa.contadores.abertas, 2, 'abertas da equipe: Ana e Fulano, que chegaram com o assistente desligado (a da Maria está com ele)');
  let doAssistente = (await req('GET', '/api/whatsapp/assistente/conversas', { cookie: sara })).dados.conversas;
  const conversaMaria = doAssistente.find((c) => c.nome === 'Maria Souza');
  assert.equal(doAssistente.length, 2);
  assert.equal(conversaMaria.com_assistente, true);
  assert.equal(conversaMaria.area_nome, 'Trabalhista');
  r = await zap('21977770002', 'Nem carteira eu tinha');
  assert.doesNotMatch(r.dados.resposta.texto, /carteira assinada\?/);
  r = await zap('21977770002', 'foi em março do ano passado');
  assert.match(r.dados.resposta.texto, /gravidez, com a data/);
  r = await zap('21977770002', 'pronto');
  assert.match(r.dados.resposta.texto, /Qual fica melhor|Algum desses funciona/);
  r = await zap('21977770002', 'o primeiro');
  assert.equal(r.dados.acao, 'reuniao');
  assert.ok(r.dados.compromisso_id);
  assert.match(r.dados.resposta.texto, /^Prontinho, Maria! Ficou marcada/);
  // reunião marcada: volta para a fila da equipe
  caixa = (await req('GET', '/api/whatsapp/inbox', { cookie: dona })).dados;
  assert.equal(daMaria().com_assistente, false);
  assert.equal(caixa.contadores.assistente, 1, "só o Beto continua com o assistente");

  // o painel: lead qualificado com reunião, quente, com o resumo do que foi entendido
  const painel = (await req('GET', '/api/whatsapp/assistente', { cookie: dona })).dados;
  const lead = painel.leads.find((l) => l.nome === 'Maria Souza');
  assert.equal(lead.funil, 'reuniao');
  assert.equal(lead.area, 'Trabalhista');
  assert.equal(lead.temperatura, 'quente');
  assert.ok(lead.reuniao_em);
  assert.match(lead.resumo, /Pontos importantes: Foi demitido\(a\); Gravidez; Sem carteira assinada/);
  assert.equal(painel.metricas.reunioes_30d, 1);
  const agenda = await req('GET', '/api/compromissos', { cookie: dona });
  assert.ok((agenda.dados.compromissos || agenda.dados.itens || []).some((c) => /Reunião inicial: Maria \(Trabalhista\)|Reunião inicial: Maria Souza/.test(c.titulo)), JSON.stringify(agenda.dados).slice(0, 300));

  // depois da reunião marcada o assistente fica quieto: a mensagem vai para a equipe
  r = await zap('21977770002', 'obrigada!');
  assert.equal(r.dados.acao, 'equipe');
  assert.equal(r.dados.resposta, null);

  // agressão: urgente para a equipe, sem orientar ligar para número nenhum
  r = await zap('21966660003', 'meu ex marido me bateu ontem', 'Ana Lima');
  assert.equal(r.dados.acao, 'equipe');
  assert.match(r.dados.resposta.texto, /urgente/);
  assert.doesNotMatch(r.dados.resposta.texto, /190|ligue/);
  const urgente = (await req('GET', '/api/whatsapp/assistente', { cookie: dona })).dados.leads.find((l) => l.nome === 'Ana Lima');
  assert.equal(urgente.urgente, true);
  assert.equal(urgente.funil, 'equipe');

  // tela de teste: mesmo motor, nada gravado, e mostra o que entendeu
  r = await req('POST', '/api/whatsapp/assistente/simular', { cookie: sara, corpo: { texto: 'Meu patrão me demitiu grávida', estado: { etapa: 'conversa' }, nome_contato: 'Fé em cristo' } });
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  assert.deepEqual(r.dados.entendeu.fatos.sort(), ['demissao', 'gravidez']);
  assert.ok(r.dados.entendeu.respostas.some((x) => x.valor === 'Já saiu da empresa'));
  assert.equal(r.dados.escrita_por, 'roteiro');

  // funil à mão e virar cliente
  assert.equal((await req('POST', `/api/leads/${urgente.id}/funil`, { cookie: dona, corpo: { funil: 'perdido' } })).dados.lead.funil, 'perdido');
  assert.equal((await req('POST', `/api/leads/${urgente.id}/funil`, { cookie: dona, corpo: { funil: 'cliente' } })).status, 400);
});

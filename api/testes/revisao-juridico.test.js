// Revisão jurídica (acervo, MNI, coletor e DJEN): correções de segurança e de falhas silenciosas.
// - acervo: importação em lote não baixa de novo o documento cujo texto já estava no acervo por outro processo
// - MNI: processo/documento que ficou sigiloso sai também do acervo; capa parcial não apaga valor da causa; lista vazia
//   limpa os documentos; envio manual com número de processo que o usuário não vê é recusado
// - coletor: resposta de outro processo não é gravada
// - DJEN: cursor anda mesmo com dia acima do teto; djen_id repetido no lote; contagem de publicações do termo sem inflar
// PJe e DJEN simulados; tudo fictício.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { gerarCertificado } from './amostras/mni/certificado-em-memoria.js';
import { montarPdf } from './amostras/pdf-simples.js';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
let pglite, socket, servidor, base, fecharBanco, pje, db;

const P1 = '00008323520184013202', P1_CNJ = '0000832-35.2018.4.01.3202';
const P2 = '00008332020184013202', P2_CNJ = '0000833-20.2018.4.01.3202';
const FORA = '0000834-05.2018.4.01.3202'; // número válido que não é de processo do escritório

const SENTENCA = montarPdf([
  ['SENTENÇA', 'A ré inscreveu o nome do autor em cadastro de inadimplentes sem dívida.'],
  ['A negativação indevida gera dano moral presumido.', 'Ante o exposto, JULGO PROCEDENTE o pedido e condeno a ré em danos morais.'],
]);

// estado do PJe simulado, por número de processo
const sim = { downloads: 0, procs: {} };
const novoProc = (idDoc, data) => ({ sigilo: 0, semCapa: false,
  docs: [{ id: idDoc, descricao: 'Sentença', data, mime: 'application/pdf', conteudo: SENTENCA, sigilo: 0 }] });

function respostaMni(numero, { comConteudo = null, nomeParte = 'PARTE EXEMPLO' } = {}) {
  const p = sim.procs[numero] || { sigilo: 0, semCapa: false, docs: [] };
  const doc = (d) => `<ns2:documento idDocumento="${d.id}" tipoDocumento="9" descricao="${d.descricao}" dataHora="${d.data}" mimetype="${d.mime}" nivelSigilo="${d.sigilo}">${
    comConteudo === d.id ? `<ns2:conteudo><xop:Include xmlns:xop="http://www.w3.org/2004/08/xop/include" href="cid:doc-${d.id}"/></ns2:conteudo>` : ''}</ns2:documento>`;
  const capa = p.semCapa ? '' : 'codigoLocalidade="3202" competencia="28"';
  return `<?xml version="1.0" encoding="UTF-8"?>
<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body>
<ns4:consultarProcessoResposta xmlns:ns2="http://www.cnj.jus.br/intercomunicacao-2.2.2" xmlns:ns4="http://www.cnj.jus.br/servico-intercomunicacao-2.2.2/">
<sucesso>true</sucesso><mensagem>ok</mensagem><processo>
<ns2:dadosBasicos numero="${numero}" classeProcessual="436" ${capa} nivelSigilo="${p.sigilo}" dataAjuizamento="20180305103000">
  <ns2:polo polo="AT"><ns2:parte><ns2:pessoa nome="${nomeParte}" numeroDocumentoPrincipal="529.982.247-25" tipoPessoa="fisica"/></ns2:parte></ns2:polo>
  ${p.semCapa ? '' : '<ns2:valorCausa>1000.00</ns2:valorCausa>'}
</ns2:dadosBasicos>
${p.docs.map(doc).join('\n')}
</processo></ns4:consultarProcessoResposta></soap:Body></soap:Envelope>`;
}

before(async () => {
  const tribunal = gerarCertificado({ cn: 'PJe simulado', dns: ['localhost'], ips: ['127.0.0.1'] });
  pje = https.createServer({ key: tribunal.chavePem, cert: tribunal.certPem }, (req, res) => {
    let corpo = '';
    req.on('data', (p) => { corpo += p; });
    req.on('end', () => {
      const campo = (n) => (corpo.match(new RegExp(`<tip:${n}>([^<]*)</tip:${n}>`)) || [])[1];
      const numero = campo('numeroProcesso');
      const id = campo('documento');
      const d = id && sim.procs[numero]?.docs.find((x) => x.id === id);
      if (d) {
        sim.downloads++;
        const b = 'fronteira-mni';
        res.writeHead(200, { 'Content-Type': `multipart/related; type="application/xop+xml"; boundary="${b}"` });
        return res.end(Buffer.concat([Buffer.from(`--${b}\r\nContent-Type: application/xop+xml\r\nContent-ID: <raiz>\r\n\r\n${respostaMni(numero, { comConteudo: id })}\r\n--${b}\r\nContent-ID: <doc-${id}>\r\n\r\n`),
          d.conteudo, Buffer.from(`\r\n--${b}--\r\n`)]));
      }
      res.writeHead(200, { 'Content-Type': 'text/xml; charset=utf-8' });
      res.end(respostaMni(numero));
    });
  });
  await new Promise((ok) => pje.listen(0, '127.0.0.1', ok));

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
    DATAJUD_URL: 'http://127.0.0.1:9', DATAJUD_API_KEY: 'chave-de-teste', DATAJUD_INTERVALO_MS: '0', DATAJUD_ESPERA_MS: '0',
    DJEN_URL: 'http://127.0.0.1:1', DJEN_INTERVALO_MS: '0', DJEN_TEMPO_LIMITE_MS: '200',
    MNI_PERMITIR_TESTE: '1', MNI_CA_TESTE: tribunal.certPem,
    LEGISLACAO_INDICE: path.join(AQUI, 'nao-existe.sqlite'),
  });
  db = await import('../src/db.js');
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
  const { fecharLegislacao } = await import('../src/legislacao.js');
  await fecharLegislacao();
  for (const s of [servidor, pje]) if (s) await new Promise((ok) => s.close(ok));
  if (fecharBanco) await fecharBanco();
  if (socket) await socket.stop();
  if (pglite) await pglite.close();
});

async function req(metodo, caminho, { corpo, cookie, token } = {}) {
  const res = await fetch(`${base}${caminho}`, {
    method: metodo,
    headers: { ...(corpo !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: corpo !== undefined ? JSON.stringify(corpo) : undefined,
  });
  const setCookie = res.headers.get('set-cookie');
  return { status: res.status, dados: await res.json().catch(() => null), cookie: setCookie ? setCookie.split(';')[0] : cookie };
}

// consulta direta no banco, sem RLS (superusuário do PGlite)
async function semRls(sql, params = []) {
  await pglite.exec('RESET ROLE');
  try { return (await pglite.query(sql, params)).rows; } finally { await pglite.exec('SET ROLE rito_app'); }
}

const esperarSegundoPlano = async (contaId, ids) => {
  const { consultandoDjen } = await import('../src/intimacoes.js');
  const { sincronizando } = await import('../src/monitor.js');
  for (let i = 0; i < 80 && ids.some((id) => consultandoDjen(`processo:${contaId}:${id}`) || sincronizando(contaId, id)); i++) {
    await new Promise((ok) => setTimeout(ok, 25));
  }
};

let ctx = {};

test('acervo e MNI: sem baixar de novo, sigilo limpa o acervo, capa parcial, lista vazia e processo que o usuário não vê', async () => {
  const cad = await req('POST', '/api/auth/cadastro', { corpo: { escritorio: 'Escritório Revisão', nome: 'Dra. Rita Revisão', email: 'rita@revisao.test', senha: 'SenhaForte123' } });
  assert.equal(cad.status, 201, JSON.stringify(cad.dados));
  const dona = cad.cookie;
  const contaId = cad.dados.conta.id;
  ctx = { dona, contaId };
  sim.procs[P1] = novoProc('2001', '20261101100000');
  sim.procs[P2] = novoProc('3001', '20261001100000'); // a MESMA sentença (mesmo texto) em outro processo
  const ids = [];
  for (const numero_cnj of [P1_CNJ, P2_CNJ]) {
    const r = await req('POST', '/api/processos', { cookie: dona, corpo: { numero_cnj } });
    assert.equal(r.status, 201, JSON.stringify(r.dados));
    ids.push(r.dados.processo.id);
  }
  const [id1, id2] = ids;
  Object.assign(ctx, { id1, id2 });
  await esperarSegundoPlano(contaId, ids);
  const endpoint = `https://127.0.0.1:${pje.address().port}/pje/intercomunicacao`;
  assert.equal((await req('POST', '/api/mni/credenciais', { cookie: dona, corpo: { tribunal: 'trf1', endpoint, cpf: '52998224725', senha: 'senha-pje' } })).status, 201);
  for (const id of ids) assert.equal((await req('POST', `/api/processos/${id}/mni`, { cookie: dona, corpo: {} })).status, 200);

  // 1) importação: o 2º documento tem o mesmo texto do 1º (nada fica gravado para ele) e não volta a ser baixado
  let r = await req('POST', '/api/acervo/importar', { cookie: dona, corpo: { limite: 10 } });
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  assert.deepEqual([r.dados.importadas, r.dados.ja_tinha, r.dados.restantes], [1, 1, 0]);
  assert.ok(r.dados.ignorar.includes(`${id2}:3001`), 'o repetido vai para a lista de ignorados');
  assert.equal(sim.downloads, 2);
  r = await req('POST', '/api/acervo/importar', { cookie: dona, corpo: { limite: 10, ignorar: r.dados.ignorar } });
  assert.deepEqual([r.dados.importadas, r.dados.ja_tinha, r.dados.restantes], [0, 0, 0]);
  assert.equal(sim.downloads, 2, 'não baixa de novo do PJe');
  const lista = (await req('GET', `/api/acervo?processo_id=${id1}`, { cookie: dona })).dados;
  assert.equal(lista.decisoes.length, 1);
  assert.equal((await req('GET', `/api/acervo/${lista.decisoes[0].id}`, { cookie: dona })).dados.decisao.paginas_texto.length, 2, 'a leitura ainda traz o texto');

  // 3) resposta sem valor da causa/competência/localidade não apaga o que já se sabia
  sim.procs[P1].semCapa = true;
  assert.equal((await req('POST', `/api/processos/${id1}/mni`, { cookie: dona, corpo: {} })).status, 200);
  let mni = (await req('GET', `/api/processos/${id1}/mni`, { cookie: dona })).dados;
  assert.equal(mni.valor_causa, 1000);
  assert.equal(String(mni.competencia), '28');
  assert.equal(mni.codigo_localidade, '3202');

  // 2a) documento que passou a sigiloso: a decisão dele sai do acervo (com os trechos)
  sim.procs[P1].docs[0].sigilo = 5;
  assert.equal((await req('POST', `/api/processos/${id1}/mni`, { cookie: dona, corpo: {} })).status, 200);
  assert.equal((await semRls('SELECT count(*)::int AS n FROM acervo_decisoes WHERE processo_id = $1', [id1]))[0].n, 0);
  assert.equal((await semRls('SELECT count(*)::int AS n FROM acervo_trechos'))[0].n, 0, 'os trechos (busca e IA) saem junto');

  // 2b) lista vazia: o documento que sumiu sai da lista
  sim.procs[P1].docs = [];
  assert.equal((await req('POST', `/api/processos/${id1}/mni`, { cookie: dona, corpo: {} })).status, 200);
  mni = (await req('GET', `/api/processos/${id1}/mni`, { cookie: dona })).dados;
  assert.equal(mni.documentos.length, 0);

  // 2c) processo que ficou sigiloso: sai do acervo também o que foi guardado à mão ligado a ele
  r = await req('POST', '/api/acervo', { cookie: dona, corpo: { titulo: 'Decisão do processo 2', numero_cnj: P2_CNJ, tipo: 'decisao',
    texto: 'Decisão interlocutória. Defiro a tutela de urgência para suspender a cobrança até o julgamento final do pedido.' } });
  assert.equal(r.status, 201, JSON.stringify(r.dados));
  assert.equal(r.dados.decisao.processo_id, id2);
  sim.procs[P2].sigilo = 5;
  r = await req('POST', `/api/processos/${id2}/mni`, { cookie: dona, corpo: {} });
  assert.equal(r.dados.sigiloso, true, JSON.stringify(r.dados));
  assert.equal((await semRls('SELECT count(*)::int AS n FROM acervo_decisoes WHERE processo_id = $1', [id2]))[0].n, 0);
  assert.equal((await semRls('SELECT count(*)::int AS n FROM processo_documentos WHERE processo_id = $1', [id2]))[0].n, 0);

  // 7) envio à mão com o número de um processo que o advogado não acompanha: recusado (antes ia sem processo, para todos)
  const nova = await req('POST', '/api/equipe', { cookie: dona, corpo: { nome: 'Beto Restrito', email: 'beto@revisao.test', papel: 'advogado', acesso_processos: 'selecionados' } });
  assert.equal(nova.status, 201, JSON.stringify(nova.dados));
  const beto = (await req('POST', '/api/auth/entrar', { corpo: { email: 'beto@revisao.test', senha: nova.dados.senha_provisoria } })).cookie;
  const decisaoBeto = (numero_cnj, extra) => ({ titulo: 'Sentença enviada pelo Beto', numero_cnj, tipo: 'sentenca',
    texto: `Relatório. Fundamentação sobre cobrança indevida de tarifa bancária ${extra}. Ante o exposto, JULGO IMPROCEDENTE o pedido.` });
  r = await req('POST', '/api/acervo', { cookie: beto, corpo: decisaoBeto(P1_CNJ, 'A') });
  assert.equal(r.status, 403, JSON.stringify(r.dados));
  assert.match(r.dados.erro, /não acompanha/);
  // número de fora do escritório continua entrando (decisão de outra fonte), e a conexão volta ao contexto do Beto
  r = await req('POST', '/api/acervo', { cookie: beto, corpo: decisaoBeto(FORA, 'B') });
  assert.equal(r.status, 201, JSON.stringify(r.dados));
  assert.equal(r.dados.decisao.processo_id, null);
  const visto = (await req('GET', '/api/processos', { cookie: beto })).dados;
  assert.equal((visto.processos || []).length, 0, 'Beto continua sem ver os processos que não acompanha');
});

test('coletor: resposta de outro processo não é gravada', async () => {
  const { dona, id1 } = ctx;
  const { RESPOSTA_MNI } = await import('./amostras/mni/resposta-mni.js');
  let r = await req('POST', '/api/coletor/parear', { cookie: dona, corpo: { nome: 'Notebook' } });
  assert.equal(r.status, 201, JSON.stringify(r.dados));
  const token = r.dados.codigo;
  r = await req('POST', '/api/coletor/agente/ola', { token, corpo: { maquina: 'NOTE', versao: '1.0.0',
    certificado: { titular: 'ADVOGADA EXEMPLO', cpf: '52998224725', emissor: 'AC Ficticia', valido_ate: '2036-12-04T00:00:00', impressao: 'AB12', icp_brasil: true, origem: 'token' } } });
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  const partesAntes = (await semRls('SELECT nome FROM processo_partes WHERE processo_id = $1 ORDER BY nome', [id1])).map((x) => x.nome);
  r = await req('POST', '/api/coletor/coletas', { cookie: dona, corpo: { tipo: 'coleta', modo: 'coletor', processo_ids: [id1] } });
  assert.equal(r.status, 201, JSON.stringify(r.dados));
  const p = (await req('POST', '/api/coletor/agente/proxima', { token, corpo: {} })).dados;
  assert.equal(p.itens.length, 1, JSON.stringify(p));
  const outra = RESPOSTA_MNI(P2); // resposta válida, mas do processo 2
  r = await req('POST', `/api/coletor/agente/coletas/${p.tarefa.id}/item`, { token, corpo: { item_id: p.itens[0].id, http_status: 200,
    content_type: 'text/xml; charset=utf-8', resposta_base64: Buffer.from(outra).toString('base64'), duracao_ms: 10 } });
  assert.equal(r.dados.ok, false, JSON.stringify(r.dados));
  assert.match(r.dados.erro, /outro processo/);
  const partesDepois = (await semRls('SELECT nome FROM processo_partes WHERE processo_id = $1 ORDER BY nome', [id1])).map((x) => x.nome);
  assert.deepEqual(partesDepois, partesAntes, 'nada do outro processo foi gravado');
  await req('POST', `/api/coletor/agente/coletas/${p.tarefa.id}/fim`, { token, corpo: {} });
});

// ---------- DJEN ----------
const item = (id, numero, data, extra = {}) => ({ id, hash: `h-${id}`, numero_processo: numero, siglaTribunal: 'TRF1', tipoComunicacao: 'Intimação',
  tipoDocumento: 'Despacho', data_disponibilizacao: data, texto: `Texto fictício da comunicação ${id}.`, ...extra });
const resposta = (items, count = items.length) => ({ ok: true, status: 200, headers: new Headers(), text: async () => JSON.stringify({ status: 'success', count, items }) });

test('DJEN: dia acima do teto não trava o cursor da OAB; djen_id repetido no lote não derruba a gravação', async () => {
  const { contaId } = ctx;
  const { consultarOab, consultarProcessoDjen } = await import('../src/intimacoes.js');
  const { hoje, somarDias } = await import('../src/datas.js');
  const dia = hoje();
  const cheio = somarDias(dia, -10); // dia com mais de 1.000 comunicações
  let seq = 0;
  const fetchOab = async (url) => {
    const q = new URL(url).searchParams;
    const ini = q.get('dataDisponibilizacaoInicio'), fim = q.get('dataDisponibilizacaoFim');
    if (ini <= cheio && cheio <= fim) {
      return resposta(Array.from({ length: 100 }, () => item(++seq, '00008340520184013202', cheio)), 1500);
    }
    return resposta([item(++seq, '00008340520184013202', ini)]);
  };
  const oab = await db.comConta(contaId, () => db.linha(`INSERT INTO oabs_monitoradas (numero, uf) VALUES ('123456', 'SP') RETURNING id`));
  const r = await consultarOab(contaId, oab.id, { fetchFn: fetchOab });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.completo, false);
  const o = await db.comConta(contaId, () => db.linha(`SELECT to_char(ultima_data, 'YYYY-MM-DD') AS ultima_data, ultimo_erro FROM oabs_monitoradas WHERE id = $1`, [oab.id]));
  // antes: ficava NULL e toda rodada repetia a mesma janela de 30 dias (e as mesmas primeiras páginas do dia cheio)
  assert.equal(o.ultima_data, dia);
  assert.match(o.ultimo_erro, /Mais de 1\.000/);

  // processo: a paginação por deslocamento devolve o mesmo djen_id em duas páginas
  const { id1 } = ctx;
  await db.comConta(contaId, () => db.query('UPDATE processos SET djen_ultima_data = $2 WHERE id = $1', [id1, somarDias(dia, -3)]));
  const pagina1 = Array.from({ length: 100 }, (_, i) => item(900000 + i, P1, somarDias(dia, -1)));
  const fetchRepetido = async (url) => (new URL(url).searchParams.get('pagina') === '1' ? resposta(pagina1, 101) : resposta([pagina1[50]], 101));
  const rp = await consultarProcessoDjen(contaId, id1, { fetchFn: fetchRepetido });
  assert.equal(rp.ok, true, JSON.stringify(rp));
  assert.equal(rp.completo, true);
  assert.equal(rp.total, 100);
  assert.equal((await semRls('SELECT count(*)::int AS n FROM intimacoes WHERE djen_id BETWEEN 900000 AND 900099'))[0].n, 100);
});

test('termo monitorado: consultas com janelas que se sobrepõem não inflam a contagem de publicações', async () => {
  const { dona, contaId } = ctx;
  const { consultarTermo } = await import('../src/termos.js');
  const { hoje, somarDias } = await import('../src/datas.js');
  const cli = await req('POST', '/api/clientes', { cookie: dona, corpo: { nome: 'Fulana Exemplo de Teste' } });
  assert.equal(cli.status, 201, JSON.stringify(cli.dados));
  const termo = await db.comConta(contaId, () => db.linha(`INSERT INTO termos_monitorados (cliente_id, termo) VALUES ($1, 'Fulana Exemplo de Teste') RETURNING id`, [cli.dados.cliente.id]));
  const dest = { destinatarios: [{ nome: 'FULANA EXEMPLO DE TESTE', polo: 'P' }] };
  let itens = [item(1, '00008340520184013202', somarDias(hoje(), -1), dest), item(2, '00008340520184013202', somarDias(hoje(), -1), dest)];
  const fetchTermo = async () => resposta(itens);
  const contar = async () => (await semRls('SELECT publicacoes FROM termo_aparicoes WHERE termo_id = $1', [termo.id]))[0].publicacoes;
  assert.equal((await consultarTermo(contaId, termo.id, { fetchFn: fetchTermo })).ok, true);
  assert.equal(await contar(), 2);
  // a próxima consulta repete o último dia (1 dia de folga): as mesmas 2 publicações não somam de novo
  assert.equal((await consultarTermo(contaId, termo.id, { fetchFn: fetchTermo })).ok, true);
  assert.equal(await contar(), 2);
  // publicação nova, depois do último dia contado: soma
  itens = [...itens, item(3, '00008340520184013202', hoje(), dest)];
  assert.equal((await consultarTermo(contaId, termo.id, { fetchFn: fetchTermo })).ok, true);
  assert.equal(await contar(), 3);
});

test('DJEN: dividir o período devolve até onde foi percorrido (ate)', async () => {
  const { consultarComunicacoes } = await import('../src/djen.js');
  let seq = 0;
  const cheio = '2026-11-03';
  const fetchFn = async (url) => {
    const q = new URL(url).searchParams;
    const ini = q.get('dataDisponibilizacaoInicio'), fim = q.get('dataDisponibilizacaoFim');
    if (ini <= cheio && cheio <= fim) return resposta(Array.from({ length: 100 }, () => item(++seq, P1, cheio)), 1500);
    return resposta([item(++seq, P1, ini)]);
  };
  const r = await consultarComunicacoes({ numeroOab: '123456', ufOab: 'SP', inicio: '2026-11-01', fim: '2026-11-06' }, { fetchFn });
  assert.equal(r.completo, false);
  assert.equal(r.ate, '2026-11-06', 'o dia cheio é o máximo que a API entrega: conta como percorrido');
  const semPeriodo = await consultarComunicacoes({ numeroProcesso: P1 }, { fetchFn: async () => resposta(Array.from({ length: 100 }, () => item(++seq, P1, cheio)), 1500) });
  assert.deepEqual([semPeriodo.completo, semPeriodo.ate], [false, null], 'sem período não há até onde avançar');
  const ok = await consultarComunicacoes({ numeroOab: '123456', ufOab: 'SP', inicio: '2026-11-04', fim: '2026-11-06' }, { fetchFn });
  assert.deepEqual([ok.completo, ok.ate], [true, '2026-11-06']);
});

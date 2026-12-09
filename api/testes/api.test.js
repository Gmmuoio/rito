// Teste de ponta a ponta: API + PostgreSQL (PGlite, em memória) com RLS ligada + DataJud simulado.
// O DataJud simulado responde com a resposta REAL do exemplo da wiki do CNJ (testes/amostras), sem dados de partes.
// Nenhum dado real de cliente: nomes e CPF são fictícios (CPF de exemplo 529.982.247-25).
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

// ---------- DataJud simulado ----------
const dj = { modo: 'normal', extras: [], chamadas: 0 };
const servidorDj = http.createServer((req, res) => {
  let corpo = '';
  req.on('data', (p) => { corpo += p; });
  req.on('end', () => {
    dj.chamadas++;
    if (req.headers.authorization !== 'APIKey chave-de-teste') { res.writeHead(401); return res.end('{}'); }
    if (dj.modo === '429') { res.writeHead(429); return res.end('{}'); }
    if (dj.modo === 'fila') { res.writeHead(429, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ error: { caused_by: { type: 'es_rejected_execution_exception' } } })); }
    const numero = JSON.parse(corpo).query.match.numeroProcesso;
    if (dj.modo === 'vazio' || numero !== AMOSTRA.hits.hits[0]._source.numeroProcesso || !req.url.includes('api_publica_trf1')) {
      return res.end(JSON.stringify({ hits: { total: { value: 0 }, hits: [] } }));
    }
    const r = structuredClone(AMOSTRA);
    r.hits.hits[0]._source.movimentos.push(...dj.extras);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(r));
  });
});

// ---------- DJEN simulado (comunicações FICTÍCIAS no formato real da API) ----------
// OAB 123456/SP e nomes inventados. OUTRO = processo que o escritório ainda não cadastrou.
const djen = { modo: 'normal', chamadas: [], extras: [] };
let OUTRO;
function diasAtras(n) { return new Date(Date.now() - n * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }); }
function comunicacao(id, numero, dias, tipoComunicacao, tipoDocumento, orgao, oab = true) {
  return {
    id, data_disponibilizacao: diasAtras(dias), siglaTribunal: 'TRF1', tipoComunicacao, nomeOrgao: orgao, idOrgao: 1,
    texto: `Texto fictício da comunicação ${id}. Parte Exemplo A x Parte Exemplo B.`, numero_processo: numero, meio: 'D',
    link: 'https://comunica.pje.jus.br/', tipoDocumento, nomeClasse: 'Procedimento Comum Cível', codigoClasse: '7',
    numeroComunicacao: id, ativo: true, hash: `h${id}`, status: 'P', motivo_cancelamento: null, data_cancelamento: null,
    meiocompleto: 'Diário de Justiça Eletrônico Nacional',
    destinatarios: [{ comunicacao_id: id, nome: 'PARTE EXEMPLO A', polo: 'A' }],
    destinatarioadvogados: oab ? [{ id: 1, comunicacao_id: id, advogado_id: 9, advogado: { id: 9, nome: 'ADVOGADA EXEMPLO', numero_oab: '123456', uf_oab: 'SP' } }] : [],
  };
}
const servidorDjen = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  djen.chamadas.push(Object.fromEntries(u.searchParams));
  if (djen.modo === '429') { res.writeHead(429); return res.end(''); }
  const todas = [
    comunicacao(9001, '00008323520184013202', 1, 'Intimação', 'Decisão', 'Juizado Especial Federal de Tefé'),
    comunicacao(9002, '00008323520184013202', 20, 'Lista de distribuição', 'Distribuição', 'Juizado Especial Federal de Tefé', false),
    comunicacao(9003, OUTRO, 2, 'Intimação', 'Sentença', '1ª Vara Federal Exemplo'),
    comunicacao(9004, OUTRO, 40, 'Intimação', 'Despacho', '1ª Vara Federal Exemplo'),
    ...djen.extras,
  ];
  const q = Object.fromEntries(u.searchParams);
  const itens = todas.filter((c) => (q.numeroProcesso ? c.numero_processo === q.numeroProcesso : true)
    && (q.numeroOab ? c.destinatarioadvogados.some((a) => a.advogado.numero_oab === q.numeroOab && a.advogado.uf_oab === q.ufOab) : true)
    && (q.nomeParte ? c.destinatarios.some((d) => d.nome.toUpperCase().includes(q.nomeParte.toUpperCase())) : true)
    && (!q.dataDisponibilizacaoInicio || c.data_disponibilizacao >= q.dataDisponibilizacaoInicio)
    && (!q.dataDisponibilizacaoFim || c.data_disponibilizacao <= q.dataDisponibilizacaoFim));
  res.writeHead(200, { 'Content-Type': 'application/json', 'X-RateLimit-Limit': '20' });
  res.end(JSON.stringify({ status: 'success', message: 'Sucesso', count: itens.length, items: itens }));
});

// ---------- Ollama simulado (IA local) ----------
const ollama = { resposta: null, chamadas: 0 };
const servidorOllama = http.createServer((req, res) => {
  let corpo = '';
  req.on('data', (p) => { corpo += p; });
  req.on('end', () => {
    ollama.chamadas++;
    const texto = JSON.parse(corpo).messages.at(-1).content;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ message: { role: 'assistant', content: typeof ollama.resposta === 'function' ? ollama.resposta(texto) : ollama.resposta } }));
  });
});

let pglite, socket, api, base, monitor;

// SQL como dono do banco (fora da RLS), para preparar cenários (datas no passado etc.)
async function comoDono(sql, params) {
  await pglite.exec('RESET ROLE');
  try { return (await pglite.query(sql, params)).rows; } finally { await pglite.exec('SET ROLE rito_app'); }
}

before(async () => {
  await new Promise((ok) => servidorDj.listen(0, '127.0.0.1', ok));
  await new Promise((ok) => servidorDjen.listen(0, '127.0.0.1', ok));
  await new Promise((ok) => servidorOllama.listen(0, '127.0.0.1', ok));
  const { digitoVerificador } = await import('../src/cnj.js');
  OUTRO = `0000777${digitoVerificador('0000777', '2026', '4', '01', '3400')}20264013400`; // número fictício válido (TRF1)
  pglite = new PGlite();
  await pglite.exec(`CREATE ROLE rito_app NOLOGIN`);
  socket = new PGLiteSocketServer({ db: pglite, port: 0, host: '127.0.0.1' });
  await socket.start();
  const porta = socket.server?.address?.().port ?? Number(socket.getServerConn().split(':').pop());
  Object.assign(process.env, {
    DATABASE_URL: `postgres://postgres@127.0.0.1:${porta}/postgres?sslmode=disable`,
    DB_PAPEL: 'rito_app',
    PG_MAX_CONEXOES: '1', // o PGlite tem uma sessão só: uma conexão por vez
    DATAJUD_URL: `http://127.0.0.1:${servidorDj.address().port}`,
    DATAJUD_API_KEY: 'chave-de-teste',
    DATAJUD_INTERVALO_MS: '0',
    DATAJUD_ESPERA_MS: '0',
    MONITOR: '0',
    DJEN_URL: `http://127.0.0.1:${servidorDjen.address().port}`,
    DJEN_INTERVALO_MS: '0',
    WHATSAPP_PROVEDOR: 'simulador',
    WEBHOOK_PERMITIR_HTTP: '1',
    WEBHOOK_PERMITIR_LOCAL: '1',
    RITO_CHAVE_SEGREDOS: 'chave-mestra-so-para-os-testes-123',
    WA_SIMULADOR_MS: '0',
    IA_PROVEDOR: 'ollama',
    OLLAMA_URL: `http://127.0.0.1:${servidorOllama.address().port}`,
  });
  const { abrirBanco } = await import('../src/db.js');
  const { migrar } = await import('../src/migrar.js');
  abrirBanco();
  await migrar(path.join(AQUI, '..', 'migracoes'));
  monitor = await import('../src/monitor.js');
  const { criarServidor } = await import('../server.js');
  api = criarServidor();
  await new Promise((ok) => api.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${api.address().port}`;
});

after(async () => {
  await new Promise((ok) => api.close(ok));
  const { fecharBanco } = await import('../src/db.js');
  await fecharBanco();
  await socket.stop();
  await pglite.close();
  servidorDj.close();
  servidorDjen.close();
  servidorOllama.close();
});

// cliente HTTP com cookie de sessão
function sessao() {
  let cookie = '';
  return async (metodo, rota, corpo) => {
    const r = await fetch(base + rota, {
      method: metodo,
      headers: { ...(corpo !== undefined || metodo !== 'GET' ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
      body: corpo !== undefined ? JSON.stringify(corpo) : metodo !== 'GET' ? '{}' : undefined,
    });
    const sc = r.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    const texto = await r.text();
    return { status: r.status, corpo: texto ? JSON.parse(texto) : null };
  };
}

// espera a sincronização em segundo plano terminar e devolve o processo
async function esperarSincronizacao(quem, id) {
  for (let i = 0; i < 100; i++) {
    const r = await quem('GET', `/api/processos/${id}`);
    if (!r.corpo.processo.monitoramento.sincronizando) return r.corpo;
    await new Promise((ok) => setTimeout(ok, 50));
  }
  throw new Error('sincronização não terminou');
}

const A = sessao(); // dono do escritório A
const B = sessao(); // dono do escritório B
const SEC = sessao(); // secretaria do escritório A
const ctx = {};

test('cadastro, login e equipe', async () => {
  let r = await A('POST', '/api/auth/cadastro', { escritorio: 'Escritório Exemplo A', nome: 'Dra. Ana Exemplo', email: 'ana@exemplo.test', senha: 'senha12345', oab: '000001/SP' });
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  ctx.donoA = r.corpo.usuario.id;
  ctx.contaA = r.corpo.conta.id;
  r = await B('POST', '/api/auth/cadastro', { escritorio: 'Escritório Exemplo B', nome: 'Dr. Bruno Exemplo', email: 'bruno@exemplo.test', senha: 'senha12345' });
  assert.equal(r.status, 201);
  r = await A('POST', '/api/equipe', { nome: 'Sara Secretária', email: 'sara@exemplo.test', papel: 'secretaria' });
  assert.equal(r.status, 201);
  r = await SEC('POST', '/api/auth/entrar', { email: 'sara@exemplo.test', senha: r.corpo.senha_provisoria });
  assert.equal(r.status, 200);
  assert.equal(r.corpo.permissoes.juridico, false);
  assert.equal((await sessao()('GET', '/api/radar')).status, 401);
  assert.equal((await A('POST', '/api/auth/entrar', { email: 'ana@exemplo.test', senha: 'errada123' })).status, 401);
});

test('escrita sem JSON é recusada (proteção contra formulário de outro site)', async () => {
  const r = await fetch(`${base}/api/clientes`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'nome=x' });
  assert.equal(r.status, 415);
});

test('clientes: cadastro com CPF validado', async () => {
  assert.equal((await A('POST', '/api/clientes', { nome: 'Maria Exemplo', cpf_cnpj: '529.982.247-26' })).status, 400);
  const r = await A('POST', '/api/clientes', { nome: 'Maria Exemplo', cpf_cnpj: '529.982.247-25', telefone: '(11) 90000-0000' });
  assert.equal(r.status, 201);
  ctx.cliente = r.corpo.cliente.id;
  assert.equal((await A('POST', '/api/clientes', { nome: 'Outra', cpf_cnpj: '52998224725' })).status, 409);
  assert.equal((await A('GET', '/api/clientes?busca=maria')).corpo.clientes.length, 1);
});

test('processo: cadastro pelo número CNJ responde na hora e consulta o DataJud em segundo plano', async () => {
  assert.equal((await A('POST', '/api/processos', { numero_cnj: '0000832-36.2018.4.01.3202' })).status, 400);
  const r = await A('POST', '/api/processos', { numero_cnj: NUMERO, cliente_ids: [ctx.cliente], polo: 'ativo' });
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  ctx.processo = r.corpo.processo.id;
  assert.equal(r.corpo.processo.tribunal, 'trf1');
  assert.equal(r.corpo.sincronizacao.em_andamento, true);
  assert.equal(r.corpo.processo.clientes[0].nome, 'Maria Exemplo');
  const pronto = await esperarSincronizacao(A, ctx.processo);
  assert.equal(pronto.processo.classe, 'Procedimento do Juizado Especial Cível');
  assert.equal(pronto.processo.monitoramento.encontrado, true);
  const movs = (await A('GET', `/api/processos/${ctx.processo}/movimentacoes`)).corpo.movimentacoes;
  assert.equal(movs.length, 43);
  assert.equal(movs.filter((m) => m.nova).length, 5, 'na 1ª vez só as 5 mais recentes ficam como novas');
  assert.equal((await A('POST', '/api/processos', { numero_cnj: NUMERO })).status, 409);
  // sincronizar de novo logo em seguida: bloqueado por 5 min
  assert.equal((await A('POST', `/api/processos/${ctx.processo}/sincronizar`)).status, 429);
});

test('processo do STF: cadastrado, mas sem monitoramento', async () => {
  const { digitoVerificador } = await import('../src/cnj.js');
  const r = await A('POST', '/api/processos', { numero_cnj: `0000001-${digitoVerificador('0000001', '2024', '1', '00', '0000')}.2024.1.00.0000` });
  assert.equal(r.status, 201);
  assert.match(r.corpo.aviso, /não está na API pública/);
  assert.equal(r.corpo.processo.monitoramento.ligado, false);
});

test('rotina: nova intimação aparece; repetida não duplica', async () => {
  dj.extras = [{ codigo: 12263, nome: 'Intimação', dataHora: new Date().toISOString() }];
  await comoDono(`UPDATE processos SET proxima_sincronizacao = now() - interval '1 minute' WHERE numero_limpo = '00008323520184013202'`);
  let r = await monitor.rodada();
  assert.equal(r.processados, 1);
  const lista = (await A('GET', `/api/processos/${ctx.processo}/movimentacoes`)).corpo.movimentacoes;
  const intim = lista.find((m) => m.nome === 'Intimação' && m.nova && m.codigo === 12263 && m.data_hora > '2026');
  assert.ok(intim, 'a intimação nova está na lista');
  assert.equal(intim.prazo_sugerido.dias, 15);
  ctx.intimacao = intim.id;
  // de novo: nada novo
  await comoDono(`UPDATE processos SET proxima_sincronizacao = now() - interval '1 minute'`);
  r = await monitor.rodada();
  const [{ n }] = await comoDono(`SELECT count(*)::int AS n FROM movimentacoes`);
  assert.equal(n, 44);
});

test('falha do DataJud: espera cada vez maior, sem quebrar', async () => {
  dj.modo = 'fila';
  await comoDono(`UPDATE processos SET proxima_sincronizacao = now() - interval '1 minute' WHERE tribunal IS NOT NULL`);
  await monitor.rodada();
  let [p] = await comoDono(`SELECT falhas_seguidas, ultimo_erro, proxima_sincronizacao > now() + interval '50 minutes' AS adiado FROM processos WHERE tribunal = 'trf1'`);
  assert.equal(p.falhas_seguidas, 1);
  assert.match(p.ultimo_erro, /espera|temporário/);
  assert.equal(p.adiado, true);
  dj.modo = 'normal';
  await comoDono(`UPDATE processos SET proxima_sincronizacao = now() - interval '1 minute' WHERE tribunal = 'trf1'`);
  await monitor.rodada();
  [p] = await comoDono(`SELECT falhas_seguidas FROM processos WHERE tribunal = 'trf1'`);
  assert.equal(p.falhas_seguidas, 0);
});

test('botão Atualizar com o DataJud falhando não dispara o alerta de falhas', async () => {
  dj.modo = '429';
  await comoDono(`UPDATE processos SET sincronizado_em = now() - interval '10 minutes', falhas_seguidas = 0 WHERE tribunal = 'trf1'`);
  const r = await A('POST', `/api/processos/${ctx.processo}/sincronizar`);
  assert.equal(r.status, 202);
  const pronto = await esperarSincronizacao(A, ctx.processo);
  dj.modo = 'normal';
  assert.equal(pronto.processo.monitoramento.falhas_seguidas, 0, 'falha de pedido manual não conta');
  assert.match(pronto.processo.monitoramento.ultimo_erro, /esperar/);
});

test('criar prazo a partir da intimação', async () => {
  const r = await A('POST', `/api/movimentacoes/${ctx.intimacao}/prazo`, {});
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  assert.equal(r.corpo.prazo.dias, 15);
  assert.equal(r.corpo.prazo.dias_uteis, true);
  assert.ok(r.corpo.prazo.vencimento > r.corpo.prazo.inicio);
  ctx.prazoIntimacao = r.corpo.prazo.id;
  const c = await A('POST', '/api/prazos/calcular', { inicio: '2026-12-10', dias: 15 });
  assert.equal(c.corpo.vencimento, '2027-02-02');
  assert.ok(c.corpo.nao_contados.some((d) => d.motivo.includes('art. 220')));
});

test('Radar: junta as cinco fontes em ordem de urgência', async () => {
  const { hoje, somarDias } = await import('../src/datas.js');
  const h = hoje();
  // prazo vencendo hoje (crítico), tarefa atrasada (alta), documento vencido (alta), lead sem resposta há 30 h (alta)
  let r = await A('POST', '/api/prazos', { descricao: 'Contestação', vencimento: h, processo_id: ctx.processo });
  ctx.prazoHoje = r.corpo.prazo.id;
  await A('POST', '/api/tarefas', { titulo: 'Ligar para a cliente', vencimento: somarDias(h, -1), cliente_id: ctx.cliente });
  await A('POST', '/api/documentos-pendentes', { cliente_id: ctx.cliente, descricoes: ['RG', 'Comprovante de residência'], ate: somarDias(h, -2) });
  r = await sessao()('POST', `/api/publico/contato/${ctx.contaA}`, { nome: 'Pessoa Interessada', telefone: '(11) 90000-0001', mensagem: 'Gostaria de uma consulta.' });
  assert.equal(r.status, 201);
  await comoDono(`UPDATE leads SET ultima_entrada_em = now() - interval '30 hours'`);

  r = await A('GET', '/api/radar?de=todos');
  assert.equal(r.status, 200);
  const radar = r.corpo;
  const tipos = new Set(radar.itens.map((i) => i.tipo));
  for (const t of ['prazo', 'movimentacao', 'tarefa', 'lead', 'documento']) assert.ok(tipos.has(t), `Radar tem ${t}`);
  assert.equal(radar.itens[0].id, `prazo:${ctx.prazoHoje}`);
  assert.equal(radar.itens[0].urgencia, 'critica');
  assert.equal(radar.itens[0].motivo, 'vence hoje');
  const niveis = radar.itens.map((i) => ['critica', 'alta', 'media', 'baixa'].indexOf(i.urgencia));
  assert.deepEqual(niveis, [...niveis].sort((a, b) => a - b), 'ordenado por nível');
  const lead = radar.itens.find((i) => i.tipo === 'lead');
  assert.equal(lead.urgencia, 'alta');
  assert.equal(lead.motivo, 'sem resposta há 30 h');
  const mov = radar.itens.find((i) => i.tipo === 'movimentacao');
  assert.equal(mov.processo.numero_cnj, NUMERO);
  assert.equal(mov.cliente.nome, 'Maria Exemplo');
  const resumo = (await A('GET', '/api/radar/resumo?de=todos')).corpo;
  assert.equal(resumo.total, radar.itens.length);
  ctx.lead = lead.id.split(':')[1];
});

test('ações rápidas tiram o item do Radar', async () => {
  let r = await A('POST', `/api/prazos/${ctx.prazoHoje}/cumprir`);
  assert.equal(r.corpo.saiu_do_radar, true);
  r = await A('POST', `/api/leads/${ctx.lead}/respondido`);
  assert.equal(r.status, 200);
  r = await A('POST', `/api/processos/${ctx.processo}/movimentacoes/vistas`);
  assert.ok(r.corpo.marcadas >= 1);
  const radar = (await A('GET', '/api/radar?de=todos')).corpo;
  assert.ok(!radar.itens.some((i) => i.id === `prazo:${ctx.prazoHoje}`));
  assert.ok(!radar.itens.some((i) => i.tipo === 'lead'));
  assert.ok(!radar.itens.some((i) => i.tipo === 'movimentacao'));
  // cobrar documentos: uma mensagem com todos os pendentes do cliente
  const doc = radar.itens.find((i) => i.tipo === 'documento');
  r = await A('POST', `/api/documentos-pendentes/${doc.id.split(':')[1]}/cobrar`);
  assert.equal(r.corpo.cobrados, 2);
  assert.match(r.corpo.mensagem_sugerida, /RG/);
  // adiar prazo fica no histórico
  r = await A('POST', `/api/prazos/${ctx.prazoIntimacao}/adiar`, { vencimento: '2027-03-01', motivo: 'Suspensão de expediente no tribunal' });
  assert.equal(r.status, 200);
  r = await A('GET', `/api/prazos/${ctx.prazoIntimacao}/historico`);
  assert.equal(r.corpo.historico.length, 1);
});

test('secretaria vê o Radar sem conteúdo jurídico', async () => {
  await comoDono(`UPDATE movimentacoes SET vista_em = NULL WHERE codigo = 12263`);
  const { hoje, somarDias } = await import('../src/datas.js');
  await A('POST', '/api/prazos', { descricao: 'Réplica (texto sigiloso)', vencimento: somarDias(hoje(), 2), processo_id: ctx.processo });
  const radar = (await SEC('GET', '/api/radar')).corpo;
  const prazo = radar.itens.find((i) => i.tipo === 'prazo');
  assert.equal(prazo.titulo, 'Prazo');
  assert.deepEqual(prazo.acoes, []);
  const mov = radar.itens.find((i) => i.tipo === 'movimentacao');
  assert.equal(mov.titulo, 'Movimentação nova');
  assert.equal(mov.data_movimentacao, undefined);
  assert.equal((await SEC('GET', `/api/processos/${ctx.processo}/movimentacoes`)).status, 403);
  assert.equal((await SEC('POST', '/api/prazos', { descricao: 'x', vencimento: '2027-01-01' })).status, 403);
  const p = (await SEC('GET', `/api/processos/${ctx.processo}`)).corpo.processo;
  assert.equal(p.numero_cnj, NUMERO);
  assert.equal(p.anotacoes, undefined);
  assert.equal(p.classe, undefined);
});

test('isolamento: outro escritório não vê nem aponta para dados do primeiro', async () => {
  assert.equal((await B('GET', '/api/processos')).corpo.processos.length, 0);
  assert.equal((await B('GET', `/api/clientes/${ctx.cliente}`)).status, 404);
  assert.equal((await B('GET', `/api/processos/${ctx.processo}`)).status, 404);
  assert.equal((await B('GET', '/api/radar?de=todos')).corpo.itens.length, 0);
  // tentar vincular o cliente do escritório A a um processo do B
  const r = await B('POST', '/api/processos', { numero_cnj: NUMERO, cliente_ids: [ctx.cliente] });
  assert.equal(r.status, 400);
  // o mesmo número pode ser cadastrado por outro escritório (cada um monitora o seu)
  assert.equal((await B('POST', '/api/processos', { numero_cnj: NUMERO })).status, 201);
  // sem conta definida, o banco não devolve nada (a RLS falha fechada)
  await assert.rejects(() => pglite.query('SELECT count(*) FROM clientes'));
});

test('número que o DataJud não encontra fica marcado, sem virar erro', async () => {
  const { digitoVerificador } = await import('../src/cnj.js');
  dj.modo = 'vazio';
  const r = await A('POST', '/api/processos', { numero_cnj: `0000002-${digitoVerificador('0000002', '2025', '8', '26', '0100')}.2025.8.26.0100` });
  assert.equal(r.status, 201);
  const pronto = await esperarSincronizacao(A, r.corpo.processo.id);
  dj.modo = 'normal';
  assert.equal(pronto.processo.monitoramento.encontrado, false);
  assert.equal(pronto.processo.monitoramento.falhas_seguidas, 0);
  const st = (await A('GET', '/api/monitoramento')).corpo;
  assert.equal(st.escritorio.nao_encontrados, 1);
});

// ======================= DJEN =======================
async function esperarDjen(quem, rota, campo) {
  for (let i = 0; i < 100; i++) {
    const r = await quem('GET', rota);
    if (!campo(r.corpo)) return r.corpo;
    await new Promise((ok) => setTimeout(ok, 50));
  }
  throw new Error('consulta ao DJEN não terminou');
}

test('DJEN: processo cadastrado recebe as intimações pelo número (as antigas entram como lidas)', async () => {
  // o cadastro do processo (teste lá de cima) já disparou a consulta ao DJEN pelo número
  const r = await A('GET', `/api/intimacoes?processo=${ctx.processo}`);
  assert.equal(r.status, 200);
  const ids = r.corpo.intimacoes.map((i) => i.numero_cnj && i.tipo_documento);
  assert.ok(ids.includes('Decisão') && ids.includes('Distribuição'), JSON.stringify(r.corpo));
  const decisao = r.corpo.intimacoes.find((i) => i.tipo_documento === 'Decisão');
  const distrib = r.corpo.intimacoes.find((i) => i.tipo_documento === 'Distribuição');
  assert.equal(decisao.nova, true);
  assert.equal(distrib.nova, false, 'lista de distribuição é informativa: entra como lida');
  assert.ok(decisao.data_publicacao > decisao.data_disponibilizacao, 'publicação = 1º dia útil depois da disponibilização');
  ctx.intimDecisao = decisao.id;
  // a chamada usou o número sem pontuação
  assert.ok(djen.chamadas.some((c) => c.numeroProcesso === '00008323520184013202'));
});

test('DJEN: OAB da equipe traz intimação de processo ainda não cadastrado, sem duplicar', async () => {
  assert.equal((await A('POST', '/api/oabs', { oab: '12345678/SP' })).status, 400);
  const r = await A('POST', '/api/oabs', { oab: '123456/SP' });
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  ctx.oab = r.corpo.oab.id;
  const oabs = await esperarDjen(A, '/api/oabs', (c) => c.oabs.some((o) => o.consultando));
  assert.equal(oabs.oabs[0].ultima_data !== null, true);
  const chamada = djen.chamadas.find((c) => c.numeroOab === '123456');
  assert.equal(chamada.ufOab, 'SP');
  assert.match(chamada.dataDisponibilizacaoInicio, /^\d{4}-\d{2}-\d{2}$/, 'datas em AAAA-MM-DD');
  const todas = (await A('GET', '/api/intimacoes')).corpo.intimacoes;
  assert.equal(todas.filter((i) => i.tipo_documento === 'Decisão').length, 1, 'a mesma comunicação não entra duas vezes');
  const sentenca = todas.find((i) => i.tipo_documento === 'Sentença');
  assert.ok(sentenca, 'intimação do processo não cadastrado chegou pela OAB');
  assert.equal(sentenca.processo_id, null);
  assert.ok(!todas.some((i) => i.tipo_documento === 'Despacho'), 'fora da janela de 30 dias não vem');
  ctx.intimSentenca = sentenca.id;
});

test('DJEN no Radar: intimação nova, com ação de cadastrar o processo', async () => {
  const radar = (await A('GET', '/api/radar?de=todos')).corpo;
  const its = radar.itens.filter((i) => i.tipo === 'intimacao');
  assert.equal(its.length, 2);
  const sem = its.find((i) => i.id === `intimacao:${ctx.intimSentenca}`);
  assert.equal(sem.urgencia, 'alta');
  assert.match(sem.motivo, /Sentença nova/);
  assert.ok(sem.acoes.includes('cadastrar_processo'));
  assert.equal(sem.processo.id, null);
  // mais de 24 h sem leitura: crítica
  await comoDono(`UPDATE intimacoes SET criado_em = now() - interval '30 hours' WHERE id = ${ctx.intimDecisao}`);
  const r2 = (await A('GET', '/api/radar?de=todos')).corpo;
  const dec = r2.itens.find((i) => i.id === `intimacao:${ctx.intimDecisao}`);
  assert.equal(dec.urgencia, 'critica');
  assert.match(dec.motivo, /sem leitura há 30 h/);
  // secretaria: só sabe que existe
  const sec = (await SEC('GET', '/api/radar')).corpo.itens.find((i) => i.tipo === 'intimacao');
  assert.equal(sec.titulo, 'Intimação nova');
  assert.deepEqual(sec.acoes, []);
  assert.equal((await SEC('GET', `/api/intimacoes/${ctx.intimDecisao}`)).status, 403);
});

test('DJEN: prazo conta da publicação e intimação vira processo cadastrado', async () => {
  const det = (await A('GET', `/api/intimacoes/${ctx.intimDecisao}`)).corpo;
  assert.equal(det.prazo_sugerido.inicio, det.intimacao.data_publicacao);
  assert.match(det.intimacao.texto, /Texto fictício/);
  let r = await A('POST', `/api/intimacoes/${ctx.intimDecisao}/prazo`, {});
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  assert.equal(r.corpo.prazo.inicio, det.intimacao.data_publicacao);
  assert.equal(r.corpo.prazo.processo_id, ctx.processo);
  assert.ok(r.corpo.prazo.vencimento > r.corpo.prazo.inicio);
  // cadastrar o processo a partir da intimação da OAB
  r = await A('POST', `/api/intimacoes/${ctx.intimSentenca}/cadastrar-processo`, { cliente_ids: [ctx.cliente] });
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  const novo = r.corpo.processo.id;
  const i = (await A('GET', `/api/intimacoes/${ctx.intimSentenca}`)).corpo.intimacao;
  assert.equal(i.processo_id, novo, 'a intimação passa a apontar para o processo');
  assert.equal((await A('POST', `/api/intimacoes/${ctx.intimSentenca}/cadastrar-processo`)).status, 409);
  // marcar lidas tira do Radar
  r = await A('POST', '/api/intimacoes/lidas', {});
  assert.ok(r.corpo.marcadas >= 1);
  assert.ok(!(await A('GET', '/api/radar?de=todos')).corpo.itens.some((x) => x.tipo === 'intimacao'));
});

test('DJEN: outro escritório não vê as intimações; falha do DJEN não quebra', async () => {
  assert.equal((await B('GET', '/api/intimacoes')).corpo.intimacoes.filter((i) => i.tipo_documento === 'Sentença').length, 0);
  assert.equal((await B('GET', `/api/intimacoes/${ctx.intimSentenca}`)).status, 404);
  djen.modo = '429';
  await comoDono(`UPDATE oabs_monitoradas SET proxima_consulta = now() - interval '1 minute'`);
  const { rodadaDjen } = await import('../src/intimacoes.js');
  await rodadaDjen();
  djen.modo = 'normal';
  const [o] = await comoDono(`SELECT falhas_seguidas, ultimo_erro, proxima_consulta > now() + interval '50 minutes' AS adiada FROM oabs_monitoradas`);
  assert.equal(o.falhas_seguidas, 1);
  assert.match(o.ultimo_erro, /esperar/);
  assert.equal(o.adiada, true);
});

test('DJEN: a mesma sentença republicada e enviada a cada parte vira uma intimação só', async () => {
  // o DJEN de verdade faz isso: ids diferentes, texto idêntico (espaços e maiúsculas podem mudar)
  const texto = 'TEXTO FICTÍCIO da   comunicação 9003. Parte Exemplo A x Parte Exemplo B.';
  djen.extras = [
    { ...comunicacao(9101, OUTRO, 0, 'Intimação', 'Sentença', '1ª Vara Federal Exemplo'), texto },
    { ...comunicacao(9102, OUTRO, 0, 'Intimação', 'Sentença', '1ª Vara Federal Exemplo'), texto, destinatarios: [{ nome: 'PARTE EXEMPLO B', polo: 'P' }] },
  ];
  await comoDono(`UPDATE oabs_monitoradas SET proxima_consulta = now() - interval '1 minute'`);
  await comoDono(`UPDATE processos SET djen_proxima = now() - interval '1 minute'`);
  const { rodadaDjen } = await import('../src/intimacoes.js');
  await rodadaDjen();
  djen.extras = [];
  const todas = (await A('GET', '/api/intimacoes?copias=1&limite=500')).corpo.intimacoes.filter((i) => i.tipo_documento === 'Sentença');
  assert.equal(todas.length, 3, 'as três ficam gravadas');
  const visiveis = (await A('GET', '/api/intimacoes')).corpo.intimacoes.filter((i) => i.tipo_documento === 'Sentença');
  assert.equal(visiveis.length, 1, 'mas aparece uma só');
  assert.equal(visiveis[0].copias, 2);
  assert.equal(visiveis[0].republicada, true);
  assert.equal(visiveis[0].data_disponibilizacao, diasAtras(0), 'a principal é a publicação mais recente (conta para o prazo)');
  // republicação volta como nova (pode reabrir prazo); a cópia do mesmo dia não
  const novas = (await A('GET', '/api/intimacoes?novas=1')).corpo.intimacoes;
  assert.ok(novas.every((i) => i.nova), 'novas=1 filtra de verdade');
  assert.equal(novas.filter((i) => i.tipo_documento === 'Sentença').length, 1);
  const radar = (await A('GET', '/api/radar?de=todos')).corpo.itens.filter((i) => i.tipo === 'intimacao');
  assert.equal(radar.length, 1);
  assert.match(radar[0].titulo, /Sentença.*republicada/);
  await A('POST', '/api/intimacoes/lidas', {});
});

// ---------- WhatsApp (simulador) + assistente com IA local ----------
const MARIA_WA = '11900000000'; // telefone fictício da Maria Exemplo no cadastro: (11) 90000-0000
const zap = (quem, numero, texto, nome) => quem('POST', '/api/whatsapp/simulador/mensagem', { numero, texto, nome });

// ---------- equipe: vários advogados, estagiário e processo compartilhado ----------
const EVA = sessao(); // estagiária do escritório A
const BETO = sessao(); // outro advogado do escritório A

test('equipe: estagiário vê só os processos liberados pelo responsável e não pratica ato de advogado', async () => {
  let r = await A('POST', '/api/equipe', { nome: 'Eva Estagiária', email: 'eva@exemplo.test', papel: 'estagiario' });
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  assert.equal(r.corpo.usuario.acesso_processos, 'selecionados', 'estagiário começa sem ver processo');
  ctx.eva = r.corpo.usuario.id;
  assert.equal((await EVA('POST', '/api/auth/entrar', { email: 'eva@exemplo.test', senha: r.corpo.senha_provisoria })).status, 200);
  r = await A('POST', '/api/equipe', { nome: 'Beto Advogado', email: 'beto@exemplo.test', papel: 'advogado' });
  ctx.beto = r.corpo.usuario.id;
  assert.equal((await BETO('POST', '/api/auth/entrar', { email: 'beto@exemplo.test', senha: r.corpo.senha_provisoria })).status, 200);
  const todos = (await A('GET', '/api/processos')).corpo.processos.map((p) => p.id);
  assert.ok(todos.length >= 2);
  assert.equal((await BETO('GET', '/api/processos')).corpo.processos.length, todos.length, 'advogado vê todos por padrão');

  // sem liberação: nada do processo, nem pelas bordas
  assert.equal((await EVA('GET', '/api/processos')).corpo.processos.length, 0);
  assert.equal((await EVA('GET', `/api/processos/${ctx.processo}`)).status, 404);
  assert.equal(((await EVA('GET', `/api/processos/${ctx.processo}/movimentacoes`)).corpo?.movimentacoes || []).length, 0);
  assert.equal((await EVA('GET', '/api/intimacoes?copias=1&limite=500')).corpo.intimacoes.length, 0);
  assert.ok(!(await EVA('GET', '/api/radar?de=todos')).corpo.itens.some((i) => i.processo?.id === ctx.processo));

  // o responsável libera um processo
  assert.equal((await BETO('PUT', `/api/equipe/${ctx.eva}/processos`, { processo_ids: [ctx.processo] })).status, 403, 'só o responsável escolhe');
  r = await A('PUT', `/api/equipe/${ctx.eva}/processos`, { processo_ids: [ctx.processo] });
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.deepEqual(r.corpo.processos.filter((p) => p.liberado).map((p) => p.id), [ctx.processo]);
  assert.deepEqual((await EVA('GET', '/api/processos')).corpo.processos.map((p) => p.id), [ctx.processo]);
  assert.ok((await EVA('GET', `/api/processos/${ctx.processo}/movimentacoes`)).corpo.movimentacoes.length > 0);
  assert.ok((await EVA('GET', '/api/intimacoes?copias=1&limite=500')).corpo.intimacoes.every((i) => i.processo_id === ctx.processo));
  const outro = todos.find((id) => id !== ctx.processo);
  assert.equal((await EVA('GET', `/api/processos/${outro}`)).status, 404);

  // lê, mas atos de advogado não
  assert.equal((await EVA('POST', '/api/prazos', { descricao: 'x', vencimento: '2027-01-29', processo_id: ctx.processo })).status, 403);
  assert.equal((await EVA('POST', '/api/processos', { numero_cnj: NUMERO })).status, 403);
  assert.equal((await EVA('POST', `/api/processos/${ctx.processo}/compartilhar`, { usuario_id: ctx.beto })).status, 403);
  assert.equal((await EVA('POST', `/api/processos/${ctx.processo}/resumo-cliente`)).status, 403);
  assert.equal((await EVA('POST', '/api/oabs', { oab: '999999/SP' })).status, 403);
  assert.equal((await EVA('POST', `/api/processos/${ctx.processo}/movimentacoes/vistas`)).status, 200, 'marcar como visto pode');
  assert.equal((await EVA('GET', '/api/eu')).corpo.permissoes.advogado, false);

  // advogado também pode ficar restrito
  assert.equal((await A('PATCH', `/api/equipe/${ctx.beto}`, { acesso_processos: 'selecionados' })).corpo.usuario.acesso_processos, 'selecionados');
  assert.equal((await BETO('GET', '/api/processos')).corpo.processos.length, 0);
  assert.equal((await A('PATCH', `/api/equipe/${ctx.donoA}`, { acesso_processos: 'selecionados' })).status, 400, 'o responsável sempre vê tudo');
});

test('compartilhar: um advogado manda o processo para outro, que passa a ver e é avisado no Radar', async () => {
  assert.equal((await A('POST', `/api/processos/${ctx.processo}/compartilhar`, { usuario_id: ctx.eva })).status, 400, 'estagiário recebe pela liberação, não por compartilhamento');
  let r = await A('POST', `/api/processos/${ctx.processo}/compartilhar`, { usuario_id: ctx.beto, mensagem: 'Pode cuidar da audiência?' });
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  assert.deepEqual((await BETO('GET', '/api/processos')).corpo.processos.map((p) => p.id), [ctx.processo]);
  const item = (await BETO('GET', '/api/radar')).corpo.itens.find((i) => i.tipo === 'compartilhado');
  assert.ok(item, 'aparece no Radar de quem recebeu');
  assert.match(item.titulo, /Dra\. Ana Exemplo compartilhou um processo com você/);
  assert.match(item.motivo, /Pode cuidar da audiência/);
  // abrir o processo tira do Radar
  assert.equal((await BETO('GET', `/api/processos/${ctx.processo}`)).status, 200);
  assert.ok(!(await BETO('GET', '/api/radar')).corpo.itens.some((i) => i.tipo === 'compartilhado'));
  // quem vê o processo e por quê
  const acessos = (await A('GET', `/api/processos/${ctx.processo}/acessos`)).corpo.acessos;
  assert.equal(acessos.find((a) => a.id === ctx.beto).motivo, 'compartilhado');
  assert.equal(acessos.find((a) => a.id === ctx.eva).motivo, 'selecao');
  assert.equal(acessos.find((a) => a.id === ctx.donoA).motivo, 'responsavel', 'quem cadastrou é a responsável');
  assert.equal((await B('GET', `/api/processos/${ctx.processo}/acessos`)).status, 404, 'outro escritório não vê');
  // o advogado que recebeu também pode compartilhar o que vê; e pode devolver
  assert.equal((await BETO('POST', `/api/processos/${ctx.processo}/compartilhar`, { usuario_id: ctx.donoA })).status, 201);
  assert.equal((await BETO('DELETE', `/api/processos/${ctx.processo}/compartilhar/${ctx.beto}`)).status, 200);
  assert.equal((await BETO('GET', '/api/processos')).corpo.processos.length, 0);
  await A('PATCH', `/api/equipe/${ctx.beto}`, { acesso_processos: 'todos' });
});

test('WhatsApp: login por QR (status → QR → escaneou → conectado → sair)', async () => {
  let r = await A('GET', '/api/whatsapp');
  assert.equal(r.corpo.conexao.situacao, 'desconectado');
  assert.equal(r.corpo.conexao.provedor, 'simulador');
  assert.equal((await zap(A, '21999990001', 'oi')).status, 409, 'sem conexão não recebe');
  assert.equal((await SEC('POST', '/api/whatsapp/qr/iniciar')).status, 403, 'só o dono conecta');
  r = await A('POST', '/api/whatsapp/qr/iniciar');
  assert.equal(r.corpo.status, 'aguardando');
  assert.match(r.corpo.qr_png, /^data:image\//);
  r = await A('POST', '/api/whatsapp/qr/consultar');
  assert.equal(r.corpo.status, 'conectado');
  assert.equal(r.corpo.qr_png, null);
  assert.equal((await A('POST', '/api/whatsapp/qr/iniciar')).corpo.status, 'ja_conectado');
  assert.equal((await B('GET', '/api/whatsapp')).corpo.conexao.situacao, 'desconectado', 'cada escritório tem a sua conexão');
});

test('WhatsApp: número desconhecido vira lead e recebe só a mensagem fixa (sem IA)', async () => {
  const antes = ollama.chamadas;
  let r = await zap(A, '21999990001', 'Boa tarde, fui demitido e quero entrar com ação', 'Fulano Exemplo');
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.equal(r.corpo.acao, 'lead');
  assert.equal(r.corpo.resposta.autor, 'sistema');
  assert.match(r.corpo.resposta.texto, /Recebemos sua mensagem no Escritório Exemplo A/);
  r = await zap(A, '21999990001', 'Alô?');
  assert.equal(r.corpo.acao, 'lead');
  assert.equal(r.corpo.resposta, undefined, 'a mensagem fixa vai no máximo 1 vez por dia');
  assert.equal(ollama.chamadas, antes, 'a IA não conversa com quem não é cliente');
  const leads = (await A('GET', '/api/leads')).corpo.leads.filter((l) => l.origem === 'whatsapp');
  assert.equal(leads.length, 1);
  assert.equal(leads[0].mensagem, 'Alô?');
});

test('WhatsApp: configuração do escritório (só o dono muda; consulta de processos começa em "alguns")', async () => {
  let r = await A('GET', '/api/whatsapp/config');
  assert.equal(r.corpo.config.consulta_processos, 'alguns');
  assert.equal(r.corpo.config.confirmar_atendimento.horas, 24);
  assert.equal((await SEC('PATCH', '/api/whatsapp/config', { consulta_processos: 'todos' })).status, 403);
  assert.equal((await A('PATCH', '/api/whatsapp/config', { consulta_processos: 'qualquer' })).status, 400);
  assert.equal((await A('PATCH', '/api/whatsapp/config', { janela: { ini: '25:00' } })).status, 400);
  // no teste o escritório "atende" o dia todo, para o resultado não depender da hora em que o teste roda
  r = await A('PATCH', '/api/whatsapp/config', { expediente: { dias: [0, 1, 2, 3, 4, 5, 6], ini: '00:00', fim: '23:59' }, janela: { ini: '00:00', fim: '23:59' } });
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.deepEqual(r.corpo.config.expediente.dias, [0, 1, 2, 3, 4, 5, 6]);
  assert.match(r.corpo.config.modelos.confirmacao, /Responda \*1\*/);
});

test('WhatsApp: modo "alguns" — sem processo liberado vai para a equipe; o advogado libera e o cliente consulta', async () => {
  let r = await zap(A, MARIA_WA, 'Como está meu processo?');
  assert.equal(r.corpo.acao, 'equipe');
  assert.equal(r.corpo.motivo, 'consulta não liberada');
  assert.match(r.corpo.resposta.texto, /não está liberada/);
  const item = (await A('GET', '/api/radar?de=todos')).corpo.itens.find((i) => i.tipo === 'whatsapp');
  assert.ok(item, 'cliente esperando resposta aparece no Radar');
  ctx.conversaMaria = Number(item.id.split(':')[1]);
  // a equipe responde: sai do Radar e o assistente fica quieto nessa conversa por algumas horas
  assert.equal((await A('POST', `/api/whatsapp/conversas/${ctx.conversaMaria}/responder`, { texto: 'Olá, Maria! Já vou verificar.' })).status, 201);
  assert.ok(!(await A('GET', '/api/radar?de=todos')).corpo.itens.some((i) => i.tipo === 'whatsapp'));
  r = await zap(A, MARIA_WA, 'oi');
  assert.equal(r.corpo.acao, 'equipe');
  assert.match(r.corpo.motivo, /equipe respondeu/);
  await comoDono('UPDATE wa_conversas SET pausado_ate = NULL, aguardando_equipe_desde = NULL');
  // o advogado libera este processo para esta cliente (a secretaria não pode)
  assert.equal((await SEC('PATCH', `/api/processos/${ctx.processo}/clientes/${ctx.cliente}`, { whatsapp_consulta: true })).status, 403);
  r = await A('PATCH', `/api/processos/${ctx.processo}/clientes/${ctx.cliente}`, { whatsapp_consulta: true });
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.equal(r.corpo.clientes[0].whatsapp_consulta, true);
  r = await zap(A, '5511900000000', 'oi'); // como o WhatsApp manda: com 55
  assert.equal(r.corpo.acao, 'menu');
  assert.match(r.corpo.resposta.texto, /1 - Andamento do seu processo/);
  assert.match(r.corpo.resposta.texto, /3 - Seus próximos compromissos/);
  // IA inventa um prazo: descartada, vai o texto-modelo (que vem só do banco)
  ollama.resposta = 'Oi Maria! O juiz decidiu e você tem 15 dias para recorrer.';
  r = await zap(A, MARIA_WA, '1');
  assert.equal(r.corpo.acao, 'resumo');
  assert.equal(r.corpo.fonte, 'modelo');
  assert.match(r.corpo.resposta.texto, /Processo 0000832-35\.2018\.4\.01\.3202 \(TRF1/);
  assert.match(r.corpo.resposta.texto, /Últimas novidades/);
  // IA só simplifica o texto: aceita
  ollama.resposta = (t) => `Maria, aqui vai o resumo: ${t.split('Texto:\n')[1].split('\n')[0]} segue em andamento.`;
  r = await zap(A, MARIA_WA, 'alguma novidade?');
  assert.equal(r.corpo.fonte, 'ia', JSON.stringify(r.corpo));
  // a secretaria vê a conversa, mas não o resumo do processo
  const sec = (await SEC('GET', `/api/whatsapp/conversas/${ctx.conversaMaria}`)).corpo.mensagens;
  assert.ok(sec.some((m) => m.texto === '[resumo do processo enviado ao cliente]'));
  assert.ok(!sec.some((m) => /0000832/.test(m.texto)));
});

test('WhatsApp: modos "nenhum" e "todos" da consulta de processos', async () => {
  await A('PATCH', '/api/whatsapp/config', { consulta_processos: 'nenhum' });
  let r = await zap(A, MARIA_WA, 'resumo');
  assert.equal(r.corpo.acao, 'equipe', 'nenhum: ninguém consulta, nem com o processo liberado');
  assert.doesNotMatch((await zap(A, MARIA_WA, 'oi')).corpo.resposta.texto, /1 - Andamento/);
  await A('PATCH', `/api/processos/${ctx.processo}/clientes/${ctx.cliente}`, { whatsapp_consulta: false });
  await A('PATCH', '/api/whatsapp/config', { consulta_processos: 'todos' });
  r = await zap(A, MARIA_WA, 'resumo');
  assert.equal(r.corpo.acao, 'resumo', 'todos: vale para qualquer processo ligado ao cliente');
  await A('PATCH', '/api/whatsapp/config', { consulta_processos: 'alguns' });
  await comoDono('UPDATE wa_conversas SET aguardando_equipe_desde = NULL');
});

test('WhatsApp: liga vários processos a um cliente de uma vez, já liberando a consulta', async () => {
  const ids = (await A('GET', '/api/processos')).corpo.processos.filter((p) => !p.arquivado).map((p) => p.id);
  assert.ok(ids.length >= 2);
  assert.equal((await SEC('POST', `/api/clientes/${ctx.cliente}/processos`, { processo_ids: ids })).status, 403);
  assert.equal((await A('POST', `/api/clientes/${ctx.cliente}/processos`, { processo_ids: [999999] })).status, 400);
  const r = await A('POST', `/api/clientes/${ctx.cliente}/processos`, { processo_ids: ids, whatsapp_consulta: true });
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.deepEqual(r.corpo.processos.filter((p) => ids.includes(p.id)).map((p) => p.whatsapp_consulta), ids.map(() => true));
});

test('WhatsApp: pedir atendente pausa o assistente; pergunta jurídica vai para a equipe', async () => {
  let r = await zap(A, MARIA_WA, 'Posso pedir danos morais também?');
  assert.equal(r.corpo.acao, 'equipe');
  assert.match(r.corpo.resposta.texto, /passei para a equipe/);
  r = await zap(A, MARIA_WA, 'quero falar com o advogado');
  assert.equal(r.corpo.acao, 'atendente');
  r = await zap(A, MARIA_WA, 'resumo');
  assert.equal(r.corpo.acao, 'equipe', 'com a equipe na conversa, o assistente fica quieto');
  assert.equal(r.corpo.resposta, undefined);
  const c = (await A('GET', '/api/whatsapp/conversas?aguardando=1')).corpo.conversas;
  assert.equal(c.length, 1);
  assert.equal(c[0].ia_pausada, true);
  assert.equal((await A('POST', `/api/whatsapp/conversas/${ctx.conversaMaria}/assistente`, { ligado: true })).corpo.conversa.ia_pausada, false);
  assert.equal((await zap(A, MARIA_WA, 'resumo')).corpo.acao, 'resumo');
});

const daqui = (horas) => new Date(Date.now() + horas * 3600000).toISOString();
const ultimaMensagem = async (conversa) => (await A('GET', `/api/whatsapp/conversas/${conversa}`)).corpo.mensagens.at(-1);

test('agenda: confirmação do atendimento sai 24 h antes, só para quem autorizou; "1" confirma', async () => {
  await A('PATCH', `/api/clientes/${ctx.cliente}`, { whatsapp_autorizado: true });
  const joao = (await A('POST', '/api/clientes', { nome: 'João Exemplo', telefone: '(11) 90000-0001' })).corpo.cliente.id; // não autorizou
  let r = await A('POST', '/api/compromissos', { tipo: 'atendimento', cliente_id: ctx.cliente, inicio: daqui(20), local: 'Rua Exemplo, 100' });
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  const atendimento = r.corpo.compromisso.id;
  await A('POST', '/api/compromissos', { tipo: 'atendimento', cliente_id: joao, inicio: daqui(20) });
  await A('POST', '/api/compromissos', { tipo: 'atendimento', cliente_id: ctx.cliente, inicio: daqui(24 * 5) });
  assert.equal((await A('POST', '/api/compromissos', { cliente_id: ctx.cliente, inicio: 'amanhã' })).status, 400);
  let fila = (await A('GET', '/api/whatsapp/fila')).corpo.fila;
  assert.equal(fila.length, 1, 'só o atendimento da Maria, que está dentro das 24 h e autorizou');
  assert.equal(fila[0].tipo, 'confirmacao');
  // o Radar mostra o atendimento das próximas 24 h ainda sem confirmação
  assert.ok((await A('GET', '/api/radar?de=todos')).corpo.itens.some((i) => i.id === `compromisso:${atendimento}` && /sem confirmação/.test(i.motivo)));
  r = await A('POST', '/api/whatsapp/fila/enviar');
  assert.equal(r.corpo.tratados.length, 1);
  assert.equal(r.corpo.tratados[0].situacao, 'enviada');
  const m = await ultimaMensagem(ctx.conversaMaria);
  assert.match(m.texto, /Lembrete do seu atendimento (hoje|amanhã)/);
  assert.match(m.texto, /em Rua Exemplo, 100/);
  assert.match(m.texto, /responda SAIR/);
  // "1" responde ao lembrete (não é o menu)
  r = await zap(A, MARIA_WA, '1');
  assert.equal(r.corpo.acao, 'confirmou', JSON.stringify(r.corpo));
  assert.match(r.corpo.resposta.texto, /Está confirmado/);
  assert.equal((await A('GET', `/api/compromissos/${atendimento}`)).corpo.compromisso.situacao, 'confirmado');
  assert.ok(!(await A('GET', '/api/radar?de=todos')).corpo.itens.some((i) => i.id === `compromisso:${atendimento}`));
  // lembrete respondido: "1" volta a ser o menu (andamento do processo)
  assert.equal((await zap(A, MARIA_WA, '1')).corpo.acao, 'resumo');
  // "3": próximos compromissos
  r = await zap(A, MARIA_WA, '3');
  assert.equal(r.corpo.acao, 'agenda');
  assert.match(r.corpo.resposta.texto, /Atendimento .*✅/);
  fila = (await A('GET', '/api/whatsapp/fila')).corpo.fila;
  assert.equal(fila.length, 1, 'nada é enviado duas vezes');
});

test('agenda: audiência recebe instruções 48 h antes; "2" avisa o advogado; mudar a data e SAIR cancelam a fila', async () => {
  let r = await A('POST', '/api/compromissos', { tipo: 'audiencia', cliente_id: ctx.cliente, processo_id: ctx.processo, inicio: daqui(30),
    modalidade: 'online', local: 'https://exemplo.test/sala', instrucoes: 'Leve a carteira de trabalho.' });
  const aud = r.corpo.compromisso.id;
  const previa = (await A('GET', `/api/compromissos/${aud}`)).corpo.previa_lembrete;
  assert.match(previa, /audiência \(processo 0000832-35\.2018\.4\.01\.3202\)/);
  assert.match(previa, /https:\/\/exemplo\.test\/sala/);
  assert.match(previa, /15 minutos antes/);
  assert.match(previa, /Leve a carteira de trabalho/);
  r = await A('POST', '/api/whatsapp/fila/enviar');
  assert.equal(r.corpo.tratados.length, 1);
  r = await zap(A, MARIA_WA, '2');
  assert.equal(r.corpo.acao, 'remarcar');
  assert.match(r.corpo.resposta.texto, /Avisei o seu advogado/);
  const item = (await A('GET', '/api/radar?de=todos')).corpo.itens.find((i) => i.id === `compromisso:${aud}`);
  assert.equal(item.urgencia, 'alta');
  assert.match(item.motivo, /pediu para remarcar/);
  // remarcado pelo escritório: o lembrete pendente é cancelado e sai de novo na nova antecedência
  const outro = (await A('POST', '/api/compromissos', { tipo: 'atendimento', cliente_id: ctx.cliente, inicio: daqui(10) })).corpo.compromisso.id;
  assert.equal((await A('GET', `/api/compromissos/${outro}`)).corpo.fila[0].situacao, 'pendente');
  await A('PATCH', `/api/compromissos/${outro}`, { inicio: daqui(24 * 3) });
  const f = (await A('GET', `/api/compromissos/${outro}`)).corpo.fila;
  assert.deepEqual(f.map((x) => [x.situacao, x.erro]), [['cancelada', 'Compromisso remarcado.']]);
  // SAIR: tira a autorização e cancela o que estava na fila
  const terceiro = (await A('POST', '/api/compromissos', { tipo: 'atendimento', cliente_id: ctx.cliente, inicio: daqui(6) })).corpo.compromisso.id;
  r = await zap(A, MARIA_WA, 'SAIR');
  assert.equal(r.corpo.acao, 'sair');
  assert.match(r.corpo.resposta.texto, /não vai mais receber lembretes/);
  assert.equal((await A('GET', `/api/clientes/${ctx.cliente}`)).corpo.cliente.whatsapp_autorizado, false);
  assert.equal((await A('GET', `/api/compromissos/${terceiro}`)).corpo.fila[0].situacao, 'cancelada');
  assert.equal((await A('POST', '/api/whatsapp/fila/enviar')).corpo.tratados.length, 0);
  assert.equal((await A('POST', `/api/compromissos/${terceiro}/lembrete`)).status, 409, 'sem autorização, nem o envio manual');
  // outro escritório não vê a agenda
  assert.equal((await B('GET', `/api/compromissos/${aud}`)).status, 404);
  assert.equal((await B('GET', '/api/compromissos')).corpo.compromissos.length, 0);
  await A('PATCH', `/api/clientes/${ctx.cliente}`, { whatsapp_autorizado: true });
  await comoDono('UPDATE wa_conversas SET aguardando_equipe_desde = NULL');
});

test('IA do assistente: o dono escolhe o provedor; a chave fica cifrada e nunca volta inteira', async () => {
  let r = await A('GET', '/api/whatsapp/ia');
  assert.equal(r.corpo.ia.provedor, 'ollama');
  assert.deepEqual(Object.keys(r.corpo.provedores).sort(), ['chatgpt_conta', 'claude', 'gemini', 'nenhum', 'ollama', 'openai']);
  assert.equal((await SEC('PATCH', '/api/whatsapp/ia', { provedor: 'claude' })).status, 403);
  assert.equal((await A('PATCH', '/api/whatsapp/ia', { provedor: 'outro' })).status, 400);
  r = await A('PATCH', '/api/whatsapp/ia', { provedor: 'claude', chave: 'sk-ant-teste-0000000000000000wxyz' });
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.equal(r.corpo.ia.chave, '••••wxyz');
  assert.equal(r.corpo.ia.modelo, 'claude-opus-5-5');
  assert.equal(r.corpo.ia.pronta, false, 'falta o aceite de enviar para a nuvem');
  const [guardada] = await comoDono(`SELECT ia::text AS t FROM wa_conexoes c JOIN contas ct ON ct.id = c.conta_id WHERE ct.nome = 'Escritório Exemplo A'`);
  assert.doesNotMatch(guardada.t, /sk-ant-teste/, 'no banco só a versão cifrada');
  r = await A('POST', '/api/whatsapp/ia/testar');
  assert.equal(r.corpo.ok, false);
  assert.match(r.corpo.erro, /não autorizou enviar dados para a nuvem/);
  assert.equal((await A('PATCH', '/api/whatsapp/ia', { aceite_nuvem: true, modelo: 'modelo com espaço' })).status, 400);
  r = await A('PATCH', '/api/whatsapp/ia', { aceite_nuvem: true, modelo: 'claude-sonnet-5-5' });
  assert.equal(r.corpo.ia.pronta, true);
  assert.equal((await B('GET', '/api/whatsapp/ia')).corpo.ia.provedor, 'ollama', 'cada escritório tem a sua');
  // trocar de provedor apaga a chave e o aceite do anterior
  r = await A('PATCH', '/api/whatsapp/ia', { provedor: 'ollama' });
  assert.equal(r.corpo.ia.chave, null);
  assert.equal(r.corpo.ia.aceite_nuvem, false);
  // de volta ao Ollama simulado, o teste de conexão funciona
  ollama.resposta = 'O processo 0000000-00.2026.8.26.0001 teve um despacho em 04/12/2026, um andamento simples.';
  r = await A('POST', '/api/whatsapp/ia/testar');
  assert.equal(r.corpo.ok, true, JSON.stringify(r.corpo));
  assert.equal(r.corpo.confiavel, true);
});

// ---------- ChatGPT com a conta: OpenAI simulada (login por código de dispositivo + respostas em eventos) ----------
const oai = { aprovacoes: 0, renovacoes: 0, recusarUmaVez: false, pedidos: [] };
const jwtFalso = (extra = {}) => ['e30', Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600,
  'https://api.openai.com/auth': { chatgpt_account_id: 'acc_teste', chatgpt_plan_type: 'plus' }, 'https://api.openai.com/profile': { email: 'advogada@exemplo.test' }, ...extra })).toString('base64url'), 'assinatura'].join('.');
async function openaiFalsa(url, op = {}) {
  const corpo = typeof op.body === 'string' ? op.body : op.body?.toString() || '';
  oai.pedidos.push({ url: String(url), headers: op.headers || {}, corpo });
  const json = (v, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'Content-Type': 'application/json' } });
  if (url.endsWith('/deviceauth/usercode')) return json({ device_auth_id: 'dev_1', user_code: 'ABCD-1234', interval: '1' });
  if (url.endsWith('/deviceauth/token')) return ++oai.aprovacoes < 2 ? json({}, 403) : json({ authorization_code: 'cod_1', code_verifier: 'ver_1' });
  if (url.endsWith('/oauth/token')) {
    const p = new URLSearchParams(corpo);
    if (p.get('grant_type') === 'refresh_token') oai.renovacoes++;
    return json({ access_token: jwtFalso({ n: oai.renovacoes }), refresh_token: `ref_${oai.renovacoes}`, id_token: jwtFalso(), expires_in: 3600 });
  }
  if (url.includes('/codex/models')) return json({ models: [{ slug: 'gpt-5' }, { slug: 'escondido', visibility: 'hide' }] });
  if (url.endsWith('/codex/responses')) {
    if (oai.recusarUmaVez) { oai.recusarUmaVez = false; return json({ detail: 'expirado' }, 401); }
    const sse = ['data: {"type":"response.created"}', 'data: {"type":"response.output_text.delta","delta":"O processo 0000000-00.2026.8.26.0001 "}',
      'data: {"type":"response.output_text.delta","delta":"teve um despacho em 04/12/2026."}', 'data: {"type":"response.completed","response":{}}', ''].join('\n\n');
    return new Response(sse, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
  }
  return json({ erro: 'rota inesperada' }, 500);
}

test('IA com a conta do ChatGPT: login por código, tokens cifrados, resposta pela conta, renovação e saída', async () => {
  const conta = await import('../src/chatgpt-conta.js');
  conta._definirFetchConta(openaiFalsa);
  assert.ok((await A('GET', '/api/whatsapp/ia')).corpo.provedores.chatgpt_conta.experimental);
  assert.equal((await SEC('POST', '/api/whatsapp/ia/conta/entrar')).status, 403);
  let r = await A('POST', '/api/whatsapp/ia/conta/entrar');
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.equal(r.corpo.login.codigo, 'ABCD-1234');
  assert.equal(r.corpo.login.url, 'https://auth.openai.com/codex/device');
  // o responsável aprova no site da OpenAI; o servidor percebe sozinho
  let c;
  for (let i = 0; i < 60 && !(c = (await A('GET', '/api/whatsapp/ia/conta')).corpo).conta; i++) await new Promise((ok) => setTimeout(ok, 100));
  assert.deepEqual(c.conta, { email: 'advogada@exemplo.test', plano: 'plus' });
  assert.equal(c.login.situacao, 'conectado');
  const [g] = await comoDono(`SELECT ia::text AS t FROM wa_conexoes c JOIN contas ct ON ct.id = c.conta_id WHERE ct.nome = 'Escritório Exemplo A'`);
  assert.doesNotMatch(g.t, /ref_0|eyJ|e30\./, 'tokens só cifrados no banco');
  assert.deepEqual((await A('GET', '/api/whatsapp/ia/conta/modelos')).corpo.modelos, ['gpt-5']);
  r = await A('PATCH', '/api/whatsapp/ia', { provedor: 'chatgpt_conta' });
  r = await A('PATCH', '/api/whatsapp/ia', { aceite_nuvem: true, modelo: 'gpt-5' });
  assert.equal(r.corpo.ia.pronta, true, JSON.stringify(r.corpo));
  assert.equal(r.corpo.ia.conta_chatgpt.email, 'advogada@exemplo.test');
  oai.pedidos.length = 0;
  r = await A('POST', '/api/whatsapp/ia/testar');
  assert.equal(r.corpo.ok, true, JSON.stringify(r.corpo));
  assert.equal(r.corpo.confiavel, true);
  const p = oai.pedidos.find((x) => x.url.endsWith('/codex/responses'));
  assert.equal(p.headers['chatgpt-account-id'], 'acc_teste');
  assert.match(p.headers.Authorization, /^Bearer /);
  const corpo = JSON.parse(p.corpo);
  assert.equal(corpo.store, false);
  assert.equal(corpo.model, 'gpt-5');
  assert.match(corpo.instructions, /Use SOMENTE as informações/);
  // acesso vencido: renova sozinho e tenta de novo
  oai.recusarUmaVez = true;
  r = await A('POST', '/api/whatsapp/ia/testar');
  assert.equal(r.corpo.ok, true, JSON.stringify(r.corpo));
  assert.equal(oai.renovacoes, 1);
  assert.equal((await B('GET', '/api/whatsapp/ia/conta')).corpo.conta, null, 'outro escritório não vê a conta');
  // desligado no servidor
  process.env.IA_CONTA_CHATGPT = '0';
  assert.equal((await A('GET', '/api/whatsapp/ia')).corpo.provedores.chatgpt_conta, undefined);
  assert.equal((await A('POST', '/api/whatsapp/ia/conta/entrar')).status, 403);
  delete process.env.IA_CONTA_CHATGPT;
  // sair: apaga os tokens e volta ao Ollama
  r = await A('POST', '/api/whatsapp/ia/conta/sair');
  assert.equal(r.corpo.ia.provedor, 'ollama');
  assert.equal((await A('GET', '/api/whatsapp/ia/conta')).corpo.conta, null);
});

test('WhatsApp: advogado gera o resumo, revisa e manda; outro escritório não vê', async () => {
  let r = await A('POST', `/api/processos/${ctx.processo}/resumo-cliente`);
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.match(r.corpo.texto, /0000832-35\.2018\.4\.01\.3202/);
  assert.deepEqual(r.corpo.clientes.map((c) => [c.nome, c.pode_enviar]), [['Maria Exemplo', true]]);
  assert.equal((await SEC('POST', `/api/processos/${ctx.processo}/resumo-cliente`)).status, 403);
  r = await A('POST', `/api/processos/${ctx.processo}/avisar-cliente`, { cliente_id: ctx.cliente, texto: r.corpo.texto });
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  assert.equal(r.corpo.conversa_id, ctx.conversaMaria, 'usa a mesma conversa do cliente');
  assert.equal((await B('GET', `/api/whatsapp/conversas/${ctx.conversaMaria}`)).status, 404);
  assert.equal((await B('GET', '/api/whatsapp/conversas')).corpo.conversas.length, 0);
  // sem consentimento não manda
  await A('PATCH', `/api/clientes/${ctx.cliente}`, { whatsapp_autorizado: false });
  assert.equal((await A('POST', `/api/processos/${ctx.processo}/avisar-cliente`, { cliente_id: ctx.cliente, texto: 'x' })).status, 409);
  await A('PATCH', `/api/clientes/${ctx.cliente}`, { whatsapp_autorizado: true });
  // desconectado: falha com mensagem clara
  assert.equal((await A('POST', '/api/whatsapp/sair')).corpo.situacao, 'desconectado');
  r = await A('POST', `/api/processos/${ctx.processo}/avisar-cliente`, { cliente_id: ctx.cliente, texto: 'teste' });
  assert.equal(r.status, 409);
  assert.match(r.corpo.erro, /desconectado/);
});

// ---------- WhatsApp conectado no painel do escritório: o Rito decide, o painel envia ----------
const painel = (chave) => async (metodo, rota, corpo) => {
  const r = await fetch(base + rota, { method: metodo, headers: { ...(chave ? { Authorization: `Bearer ${chave}` } : {}), ...(metodo !== 'GET' ? { 'Content-Type': 'application/json' } : {}) },
    body: metodo !== 'GET' ? JSON.stringify(corpo || {}) : undefined });
  const t = await r.text();
  return { status: r.status, corpo: t ? JSON.parse(t) : null };
};

test('integração com o painel: chave do escritório, mensagem recebida, fila de saída e confirmação', async () => {
  assert.equal((await SEC('POST', '/api/integracoes', { nome: 'Painel' })).status, 403);
  let r = await A('POST', '/api/integracoes', { nome: 'Painel do escritório' });
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  const chave = r.corpo.chave;
  assert.match(chave, /^rito_\d+_[A-Za-z0-9_-]{40,}$/);
  const lista = (await A('GET', '/api/integracoes')).corpo.integracoes;
  assert.ok(!JSON.stringify(lista).includes(chave.split('_')[2]), 'a chave inteira não volta');
  const P = painel(chave);
  assert.equal((await painel(null)('POST', '/api/integracao/whatsapp/conexao', { situacao: 'conectado' })).status, 401);
  assert.equal((await painel('rito_1_' + 'x'.repeat(43))('POST', '/api/integracao/whatsapp/conexao', { situacao: 'conectado' })).status, 401);

  process.env.WHATSAPP_PROVEDOR = 'painel';
  try {
    assert.equal((await P('POST', '/api/integracao/whatsapp/conexao', { situacao: 'conectado', numero: '5511912345678', nome: 'Escritório A' })).status, 200);
    const con = (await A('GET', '/api/whatsapp')).corpo.conexao;
    assert.equal(con.provedor, 'painel');
    assert.equal(con.conectado, true);
    assert.equal(con.numero, '5511912345678');
    assert.equal((await A('POST', '/api/whatsapp/qr/iniciar')).status, 409, 'o QR fica no painel');

    // número desconhecido: vira lead e a resposta fixa volta para o painel enviar
    r = await P('POST', '/api/integracao/whatsapp/recebida', { telefone: '21999990002', nome: 'Visitante', texto: 'Olá, preciso de um advogado', id: 'WAHA-1' });
    assert.equal(r.status, 200, JSON.stringify(r.corpo));
    assert.equal(r.corpo.acao, 'lead');
    assert.equal(r.corpo.saida.length, 1);
    assert.equal(r.corpo.saida[0].telefone, '5521999990002');
    assert.match(r.corpo.saida[0].texto, /Recebemos sua mensagem/);
    assert.equal((await P('POST', '/api/integracao/whatsapp/recebida', { telefone: '21999990002', texto: 'Olá, preciso de um advogado', id: 'WAHA-1' })).corpo.acao, 'duplicada');
    assert.equal((await P('POST', `/api/integracao/whatsapp/saida/${r.corpo.saida[0].id}`, { ok: true, wa_id: 'WAHA-OUT-1' })).corpo.situacao, 'enviada');
    assert.equal((await P('POST', `/api/integracao/whatsapp/saida/${r.corpo.saida[0].id}`, { ok: true })).status, 404, 'não confirma duas vezes');

    // cliente: o assistente responde e o painel envia
    r = await P('POST', '/api/integracao/whatsapp/recebida', { telefone: MARIA_WA, texto: 'oi' });
    assert.equal(r.corpo.acao, 'menu');
    assert.match(r.corpo.saida[0].texto, /secretaria virtual/);
    await P('POST', `/api/integracao/whatsapp/saida/${r.corpo.saida[0].id}`, { ok: true, wa_id: 'WAHA-OUT-2' });
    const msgs = (await A('GET', `/api/whatsapp/conversas/${ctx.conversaMaria}`)).corpo.mensagens;
    assert.equal(msgs.at(-1).wa_id, 'WAHA-OUT-2', 'o id do WhatsApp volta para a conversa');

    // a equipe responde pelo Rito: vai para a fila; o painel busca, e o que não confirmar volta em 2 min
    assert.equal((await A('POST', `/api/whatsapp/conversas/${ctx.conversaMaria}/responder`, { texto: 'Maria, já estou vendo.' })).status, 201);
    let fila = (await P('GET', '/api/integracao/whatsapp/saida')).corpo.saida;
    assert.deepEqual(fila.map((x) => x.texto), ['Maria, já estou vendo.']);
    assert.equal((await P('GET', '/api/integracao/whatsapp/saida')).corpo.saida.length, 0, 'entregue ao painel: não repete na hora');
    await comoDono(`UPDATE wa_saida SET entregue_em = now() - interval '3 minutes' WHERE situacao = 'pendente'`);
    fila = (await P('GET', '/api/integracao/whatsapp/saida')).corpo.saida;
    assert.equal(fila.length, 1, 'sem confirmação, volta para a fila');
    assert.equal((await P('POST', `/api/integracao/whatsapp/saida/${fila[0].id}`, { ok: false, erro: 'número sem WhatsApp' })).corpo.situacao, 'erro');
    assert.equal((await A('GET', `/api/whatsapp/conversas/${ctx.conversaMaria}`)).corpo.mensagens.at(-1).erro, 'número sem WhatsApp');

    // painel desconectado: não aceita envio
    await P('POST', '/api/integracao/whatsapp/conexao', { situacao: 'desconectado' });
    r = await A('POST', `/api/whatsapp/conversas/${ctx.conversaMaria}/responder`, { texto: 'x' });
    assert.equal(r.status, 409);
    assert.match(r.corpo.erro, /desconectado no painel/);

    // a chave é só do escritório A
    const chaveB = (await B('POST', '/api/integracoes', {})).corpo.chave;
    await painel(chaveB)('POST', '/api/integracao/whatsapp/conexao', { situacao: 'conectado' });
    await painel(chaveB)('POST', '/api/integracao/whatsapp/recebida', { telefone: MARIA_WA, texto: 'oi' });
    const conversasB = (await B('GET', '/api/whatsapp/conversas')).corpo.conversas;
    assert.equal(conversasB.length, 1);
    assert.equal(conversasB[0].cliente_id, null, 'no escritório B a Maria não é cliente');

    // revogada: deixa de funcionar
    const id = (await A('GET', '/api/integracoes')).corpo.integracoes[0].id;
    assert.equal((await A('DELETE', `/api/integracoes/${id}`)).status, 200);
    assert.equal((await P('GET', '/api/integracao/whatsapp/saida')).status, 401);
  } finally {
    process.env.WHATSAPP_PROVEDOR = 'simulador';
  }
});

// ---------- API completa: capa, partes, consulta avulsa no DJEN, nome de cliente monitorado, webhooks e tokens ----------
const recebidos = [];
let respostaWebhook = 200;
const servidorWebhook = http.createServer((req, res) => {
  let corpo = '';
  req.on('data', (p) => { corpo += p; });
  req.on('end', () => { recebidos.push({ headers: req.headers, corpo }); res.writeHead(respostaWebhook); res.end('ok'); });
});

test('processo: capa completa, partes e advogados (do DJEN), resumo técnico e tribunais cobertos', async () => {
  let r = await A('GET', `/api/processos/${ctx.processo}/capa`);
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  const capa = r.corpo.capa;
  assert.equal(capa.numero_cnj, '0000832-35.2018.4.01.3202');
  assert.ok(capa.classe?.nome);
  assert.ok(capa.assuntos.every((a) => a.codigo && a.nome), 'assuntos com código da TPU do CNJ');
  assert.ok(capa.movimentacoes.quantidade > 0);
  assert.ok(['ativo', 'arquivado'].includes(capa.situacao));
  assert.ok(capa.nao_disponivel.includes('valor da causa'), 'diz o que as fontes públicas não têm');
  r = await A('GET', `/api/processos/${ctx.processo}/envolvidos`);
  assert.ok(r.corpo.partes.some((p) => p.nome === 'PARTE EXEMPLO A' && p.polo === 'ativo'));
  assert.ok(r.corpo.advogados.some((a) => a.oab === '123456/SP'));
  r = await A('GET', `/api/processos/${ctx.processo}/resumo`);
  assert.match(r.corpo.resumo.texto, /0000832-35\.2018\.4\.01\.3202/);
  assert.equal(typeof r.corpo.resumo.qualidade.usou_movimentacoes, 'boolean');
  assert.equal(r.corpo.resumo.qualidade.usou_documentos, false);
  const naoLiberado = (await A('GET', '/api/processos')).corpo.processos.map((p) => p.id).find((id) => id !== ctx.processo);
  assert.equal((await EVA('GET', `/api/processos/${naoLiberado}/capa`)).status, 404, 'estagiária não vê capa de processo não liberado');
  assert.equal((await EVA('GET', `/api/processos/${ctx.processo}/capa`)).status, 200);
  const t = (await A('GET', '/api/tribunais')).corpo;
  assert.ok(t.tribunais.some((x) => x.indice === 'tjsp'));
  assert.ok(t.tribunais.some((x) => x.indice === 'trt2'));
});

test('consulta avulsa no DJEN: por OAB, por nome de parte e por número, agrupada por processo e registrada', async () => {
  let r = await A('GET', '/api/consultas/djen?oab=123456/SP&de=' + diasAtras(60));
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.ok(r.corpo.processos.length >= 2);
  const p = r.corpo.processos.find((x) => x.numero_cnj.startsWith('0000832'));
  assert.equal(p.processo_id, ctx.processo, 'diz se o escritório já tem o processo');
  r = await A('GET', '/api/consultas/djen?parte=' + encodeURIComponent('Parte Exemplo A') + '&de=' + diasAtras(60));
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.ok(r.corpo.processos.every((x) => x.polo === 'ativo'));
  assert.match(r.corpo.aviso, /homônimos/);
  assert.equal((await A('GET', '/api/consultas/djen?parte=Maria')).status, 400, 'nome completo');
  assert.equal((await A('GET', `/api/consultas/djen?oab=123456/SP&de=2020-01-01&ate=${diasAtras(0)}`)).status, 400, 'período máximo');
  r = await A('GET', '/api/consultas/djen?processo=0000832-35.2018.4.01.3202');
  assert.equal(r.corpo.processos.length, 1);
  assert.equal((await EVA('GET', '/api/consultas/djen?oab=123456/SP')).status, 403, 'consulta avulsa é de advogado');
  const reg = (await A('GET', '/api/consultas')).corpo.consultas;
  assert.deepEqual(reg.slice(0, 3).map((c) => c.tipo), ['processo', 'parte', 'oab']);
  assert.equal(reg[1].termo, 'Parte Exemplo A');
});

test('nome de cliente monitorado: aparece num processo novo, vai para o Radar e para o webhook; vira processo cadastrado', async () => {
  await new Promise((ok) => servidorWebhook.listen(0, '127.0.0.1', ok));
  const urlWh = `http://127.0.0.1:${servidorWebhook.address().port}/rito`;
  // webhook: endereço interno é recusado fora do modo de teste
  process.env.WEBHOOK_PERMITIR_LOCAL = '0';
  assert.equal((await A('POST', '/api/webhooks', { url: urlWh, eventos: ['cliente.novo_processo'] })).status, 400);
  process.env.WEBHOOK_PERMITIR_LOCAL = '1';
  assert.equal((await SEC('POST', '/api/webhooks', { url: urlWh, eventos: ['cliente.novo_processo'] })).status, 403);
  let r = await A('POST', '/api/webhooks', { url: urlWh, eventos: ['cliente.novo_processo', 'intimacao.nova'] });
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  const { segredo } = r.corpo;
  const whId = r.corpo.webhook.id;
  r = await A('POST', `/api/webhooks/${whId}/testar`);
  assert.equal(r.corpo.entrega.situacao, 'entregue');
  const teste = recebidos.at(-1);
  const [, t, v1] = teste.headers['x-rito-assinatura'].match(/^t=(\d+),v1=([0-9a-f]+)$/);
  const crypto = await import('node:crypto');
  assert.equal(v1, crypto.createHmac('sha256', segredo).update(`${t}.${teste.corpo}`).digest('hex'), 'assinatura confere');

  // o cliente aparece citado num processo que o escritório não tem
  const { digitoVerificador } = await import('../src/cnj.js');
  const NOVO = `0000555${digitoVerificador('0000555', '2026', '8', '26', '0100')}20268260100`;
  djen.extras = [{ ...comunicacao(9201, NOVO, 1, 'Intimação', 'Citação', '2ª Vara Cível Exemplo'), destinatarios: [{ nome: 'PARTE EXEMPLO A', polo: 'P' }] }];
  assert.equal((await EVA('POST', '/api/termos', { cliente_id: ctx.cliente, termo: 'Parte Exemplo A' })).status, 403);
  assert.equal((await A('POST', '/api/termos', { cliente_id: ctx.cliente, termo: 'Exemplo' })).status, 400, 'nome completo');
  r = await A('POST', '/api/termos', { cliente_id: ctx.cliente, termo: 'Parte Exemplo A' });
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  let termo;
  for (let i = 0; i < 50 && !(termo = (await A('GET', '/api/termos')).corpo.termos[0])?.consultado_em; i++) await new Promise((ok) => setTimeout(ok, 50));
  djen.extras = [];
  assert.equal(termo.novas, 1, 'só o processo que o escritório não tem conta como novo');
  const ap = (await A('GET', '/api/termos/aparicoes?novas=1')).corpo.aparicoes;
  assert.equal(ap.length, 1);
  assert.equal(ap[0].polo, 'P');
  const item = (await A('GET', '/api/radar?de=todos')).corpo.itens.find((i) => i.tipo === 'novo_processo');
  assert.equal(item.urgencia, 'alta');
  assert.match(item.motivo, /polo passivo/);
  // aviso para o outro sistema (sem texto de publicação)
  const { rodadaWebhooks } = await import('../src/webhooks.js');
  await rodadaWebhooks();
  const ev = recebidos.map((x) => JSON.parse(x.corpo)).find((x) => x.evento === 'cliente.novo_processo');
  assert.ok(ev, 'webhook recebeu o evento');
  assert.equal(ev.dados.polo, 'passivo');
  assert.equal(ev.dados.texto, undefined);
  // vira processo cadastrado, ligado ao cliente no polo passivo
  r = await A('POST', `/api/termos/aparicoes/${ap[0].id}/cadastrar`);
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  assert.ok(!(await A('GET', '/api/radar?de=todos')).corpo.itens.some((i) => i.tipo === 'novo_processo'));
  const cli = (await A('GET', `/api/processos/${r.corpo.processo_id}`)).corpo.processo.clientes;
  assert.deepEqual(cli.map((c) => [c.id, c.polo]), [[ctx.cliente, 'passivo']]);
  // entrega que falha fica pendente para nova tentativa
  respostaWebhook = 500;
  r = await A('POST', `/api/webhooks/${whId}/testar`);
  assert.equal(r.corpo.entrega.situacao, 'pendente');
  respostaWebhook = 200;
  assert.equal((await B('GET', '/api/webhooks')).corpo.webhooks.length, 0, 'outro escritório não vê');
  servidorWebhook.close();
});

test('tokens de API pessoais: agem como o usuário; leitura só faz GET; revogado deixa de valer', async () => {
  let r = await A('POST', '/api/tokens', { nome: 'Integração de leitura' });
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  const leitura = r.corpo.token;
  assert.match(leitura, /^ritopat_\d+_/);
  const T = (tok) => async (metodo, rota, corpo) => {
    const x = await fetch(base + rota, { method: metodo, headers: { Authorization: `Bearer ${tok}`, ...(metodo !== 'GET' ? { 'Content-Type': 'application/json' } : {}) }, body: metodo !== 'GET' ? JSON.stringify(corpo || {}) : undefined });
    return { status: x.status, corpo: JSON.parse((await x.text()) || 'null') };
  };
  assert.ok((await T(leitura)('GET', '/api/processos')).corpo.processos.length > 0);
  assert.equal((await T(leitura)('POST', '/api/tarefas', { titulo: 'x' })).status, 403, 'leitura não escreve');
  assert.equal((await T(leitura)('POST', '/api/tokens', {})).status, 403, 'token não cria token');
  const escrita = (await A('POST', '/api/tokens', { nome: 'Escrita', escopo: 'escrita', dias: 7 })).corpo.token;
  assert.equal((await T(escrita)('POST', '/api/tarefas', { titulo: 'Criada pela integração' })).status, 201);
  assert.equal((await T(escrita)('POST', '/api/eu/senha', { atual: 'x', nova: 'y' })).status, 403);
  // o token da estagiária só vê o que ela vê
  const tokEva = (await EVA('POST', '/api/tokens', {})).corpo.token;
  assert.deepEqual((await T(tokEva)('GET', '/api/processos')).corpo.processos.map((p) => p.id), [ctx.processo]);
  const lista = (await A('GET', '/api/tokens')).corpo.tokens;
  assert.ok(!JSON.stringify(lista).includes(leitura.split('_')[2]), 'o token inteiro não volta');
  await A('DELETE', `/api/tokens/${lista.find((t) => t.nome === 'Integração de leitura').id}`);
  assert.equal((await T(leitura)('GET', '/api/processos')).status, 401);
});

test('clientes: filtro por ?situacao=ativos|inativos|todos e retrocompatibilidade com ?inativos=1', async () => {
  const c1 = (await A('POST', '/api/clientes', { nome: 'Cliente Ativo Filtro' })).corpo.cliente;
  const c2 = (await A('POST', '/api/clientes', { nome: 'Cliente Inativo Filtro' })).corpo.cliente;
  assert.equal((await A('PATCH', `/api/clientes/${c2.id}`, { ativo: false })).status, 200);

  const ativos = (await A('GET', '/api/clientes?situacao=ativos&busca=Filtro')).corpo.clientes;
  assert.deepEqual(ativos.map((c) => c.id), [c1.id]);

  const inativos = (await A('GET', '/api/clientes?situacao=inativos&busca=Filtro')).corpo.clientes;
  assert.deepEqual(inativos.map((c) => c.id), [c2.id]);

  const todos = (await A('GET', '/api/clientes?situacao=todos&busca=Filtro')).corpo.clientes;
  assert.deepEqual(todos.map((c) => c.id).sort(), [c1.id, c2.id].sort());

  const legado = (await A('GET', '/api/clientes?inativos=1&busca=Filtro')).corpo.clientes;
  assert.deepEqual(legado.map((c) => c.id).sort(), [c1.id, c2.id].sort());

  assert.equal((await A('GET', '/api/clientes?situacao=qualquer')).status, 400);
});

test('prazos: filtro por ?cliente= inclui direto (cliente_id) e via processo (processo_clientes)', async () => {
  const outro = (await A('POST', '/api/clientes', { nome: 'Cliente Sem Prazo' })).corpo.cliente;
  const pzDireto = (await A('POST', '/api/prazos', {
    descricao: 'Prazo direto do cliente',
    vencimento: '2027-04-10',
    cliente_id: outro.id,
  })).corpo.prazo;
  const pzCtxDireto = (await A('POST', '/api/prazos', {
    descricao: 'Prazo direto de Maria',
    vencimento: '2027-04-12',
    cliente_id: ctx.cliente,
  })).corpo.prazo;

  const prazosMaria = (await A('GET', `/api/prazos?situacao=aberto&cliente=${ctx.cliente}`)).corpo.prazos;
  const idsMaria = new Set(prazosMaria.map((p) => p.id));
  assert.ok(idsMaria.has(pzCtxDireto.id), 'inclui prazo com cliente_id direto');
  assert.ok(prazosMaria.some((p) => p.processo_id === ctx.processo), 'inclui prazo ligado via processo_clientes');
  assert.ok(!idsMaria.has(pzDireto.id), 'não mistura prazo de outro cliente');

  const prazosOutro = (await A('GET', `/api/prazos?situacao=aberto&cliente=${outro.id}`)).corpo.prazos;
  assert.deepEqual(prazosOutro.map((p) => p.id), [pzDireto.id]);

  // outro escritório não vê prazos mesmo passando o id do cliente do escritório A
  assert.deepEqual((await B('GET', `/api/prazos?situacao=todos&cliente=${ctx.cliente}`)).corpo.prazos, []);
  assert.equal((await A('GET', '/api/prazos?cliente=abc')).status, 400);
});

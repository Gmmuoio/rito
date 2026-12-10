// Detalhe do contato no WhatsApp (clicar no nome): cliente, processos em correlação (vinculado, CPF/CNPJ nas partes,
// nome nas partes), prazos, última movimentação, compromissos; a secretaria vê o cliente mas não os processos.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
let pglite, socket, servidor, base, fecharBanco, db;

async function req(metodo, caminho, { corpo, cookie } = {}) {
  const res = await fetch(`${base}${caminho}`, {
    method: metodo,
    headers: { ...(corpo !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
    body: corpo !== undefined ? JSON.stringify(corpo) : undefined,
  });
  const setCookie = res.headers.get('set-cookie');
  return { status: res.status, dados: await res.json().catch(() => null), cookie: setCookie ? setCookie.split(';')[0] : cookie };
}
// número CNJ válido (dígito verificador pelo módulo 97)
function cnj(seq, ano, j, tr, origem) {
  const n = String(seq).padStart(7, '0');
  const dv = 98 - Number(BigInt(`${n}${ano}${j}${tr}${origem}00`) % 97n);
  return `${n}-${String(dv).padStart(2, '0')}.${ano}.${j}.${tr}.${origem}`;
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
    DB_PAPEL: 'rito_app', PG_MAX_CONEXOES: '1', MONITOR: '0', WHATSAPP_PROVEDOR: 'simulador', IA_PROVEDOR: 'nenhum',
    RITO_CHAVE_SEGREDOS: 'chave-mestra-de-teste-com-mais-de-32-caracteres-seguros', DATAJUD_URL: 'http://127.0.0.1:9', DATAJUD_TENTATIVAS: '1',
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
  if (servidor) await new Promise((ok) => servidor.close(ok));
  if (fecharBanco) await fecharBanco();
  if (socket) await socket.stop();
  if (pglite) await pglite.close();
});

test('detalhe do contato: cliente, processos vinculados e em correlação, prazos e compromissos', async () => {
  const cad = await req('POST', '/api/auth/cadastro', { corpo: { escritorio: 'Escritório Contato', nome: 'Célia Dona', email: 'celia@contato.test', senha: 'SenhaForte123' } });
  const dona = cad.cookie;
  const contaId = cad.dados.conta.id;
  const sec = await req('POST', '/api/equipe', { cookie: dona, corpo: { nome: 'Sueli Secretária', email: 'sueli@contato.test', papel: 'secretaria' } });
  const sueli = (await req('POST', '/api/auth/entrar', { corpo: { email: 'sueli@contato.test', senha: sec.dados.senha_provisoria } })).cookie;

  // cliente com telefone e CPF; um processo vinculado, um em que o CPF está nas partes e um em que o nome está nas partes
  const cli = (await req('POST', '/api/clientes', { cookie: dona, corpo: { nome: 'José Antônio Pereira', cpf_cnpj: '529.982.247-25', telefone: '(11) 93333-2222', whatsapp_autorizado: true } })).dados.cliente;
  const p1 = (await req('POST', '/api/processos', { cookie: dona, corpo: { numero_cnj: cnj(1001, 2024, 8, 26, '0100'), cliente_ids: [cli.id], polo: 'ativo' } })).dados.processo;
  const p2 = (await req('POST', '/api/processos', { cookie: dona, corpo: { numero_cnj: cnj(2002, 2023, 5, '02', '0001') } })).dados.processo;
  const p3 = (await req('POST', '/api/processos', { cookie: dona, corpo: { numero_cnj: cnj(3003, 2022, 4, '03', '6100') } })).dados.processo;
  const p4 = (await req('POST', '/api/processos', { cookie: dona, corpo: { numero_cnj: cnj(4004, 2021, 8, 26, '0001') } })).dados.processo;
  assert.ok(p1 && p2 && p3 && p4);
  await db.comConta(contaId, async () => {
    await db.query(`INSERT INTO processo_partes (processo_id, polo, nome, documento) VALUES ($1, 'AT', 'JOSE ANTONIO PEREIRA', '52998224725')`, [p2.id]);
    await db.query(`INSERT INTO processo_partes (processo_id, polo, nome) VALUES ($1, 'PA', 'José Antônio Pereira')`, [p3.id]);
    await db.query(`INSERT INTO processo_partes (processo_id, polo, nome) VALUES ($1, 'PA', 'Outra Pessoa Qualquer')`, [p4.id]);
    await db.query(`INSERT INTO movimentacoes (processo_id, data_hora, nome, relevante, impressao) VALUES ($1, now() - interval '2 days', 'Sentença', true, 'x1')`, [p1.id]);
    await db.query(`INSERT INTO prazos (processo_id, descricao, vencimento) VALUES ($1, 'Apelação', current_date + 10)`, [p1.id]);
  });
  await req('POST', '/api/compromissos', { cookie: dona, corpo: { tipo: 'atendimento', cliente_id: cli.id, inicio: new Date(Date.now() + 2 * 86400000).toISOString(), titulo: 'Reunião' } });

  // o cliente escreve: a conversa se liga a ele pelo telefone
  const conv = (await req('POST', '/api/whatsapp/inbox/simular', { cookie: dona, corpo: { numero: '11933332222', nome: 'Zé', texto: 'Oi, alguma novidade?' } })).dados.conversa;
  const r = await req('GET', `/api/whatsapp/inbox/${conv.id}/contato`, { cookie: dona });
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  assert.equal(r.dados.cliente.nome, 'José Antônio Pereira');
  assert.equal(r.dados.cliente.cpf_cnpj, '52998224725');
  const porId = Object.fromEntries(r.dados.processos.map((p) => [p.id, p]));
  assert.equal(porId[p1.id].correlacao, 'vinculado');
  assert.equal(porId[p1.id].prazos_abertos, 1);
  assert.equal(porId[p1.id].ultima_movimentacao.nome, 'Sentença');
  assert.equal(porId[p2.id].correlacao, 'documento', 'CPF nas partes');
  assert.equal(porId[p3.id].correlacao, 'nome', 'nome nas partes, sem acento e sem diferença de maiúscula');
  assert.equal(porId[p4.id], undefined, 'outra pessoa não entra');
  assert.deepEqual(r.dados.processos.map((p) => p.correlacao), ['vinculado', 'documento', 'nome'], 'vinculado primeiro');
  assert.equal(r.dados.compromissos.length, 1);
  assert.equal(r.dados.contato.mensagens >= 1, true);

  // a secretaria vê o cliente (CPF mascarado) e os compromissos, mas não os processos
  const s = (await req('GET', `/api/whatsapp/inbox/${conv.id}/contato`, { cookie: sueli })).dados;
  assert.equal(s.cliente.cpf_cnpj, '•••••••4725');
  assert.deepEqual([s.processos.length, s.ve_processos, s.compromissos.length], [0, false, 1]);

  // número desconhecido: sem cliente; aparece o lead e, se outro cliente tiver o mesmo telefone, a sugestão
  const desconhecido = (await req('POST', '/api/whatsapp/inbox/simular', { cookie: dona, corpo: { numero: '11988887777', nome: 'Fulano', texto: 'quero um advogado' } })).dados.conversa;
  const d = (await req('GET', `/api/whatsapp/inbox/${desconhecido.id}/contato`, { cookie: dona })).dados;
  assert.equal(d.cliente, null);
  assert.ok(d.lead, 'virou lead');
  assert.deepEqual(d.processos, []);
  await req('POST', '/api/clientes', { cookie: dona, corpo: { nome: 'Fulano de Tal', telefone: '(11) 98888-7777' } });
  await req('POST', '/api/clientes', { cookie: dona, corpo: { nome: 'Fulana de Tal', telefone: '11 98888 7777' } });
  const d2 = (await req('GET', `/api/whatsapp/inbox/${desconhecido.id}/contato`, { cookie: dona })).dados;
  assert.deepEqual(d2.mesmo_telefone.map((x) => x.nome).sort(), ['Fulana de Tal', 'Fulano de Tal'], 'telefone em dois cadastros: o advogado escolhe');
  assert.equal((await req('GET', '/api/whatsapp/inbox/999999/contato', { cookie: dona })).status, 404);
});

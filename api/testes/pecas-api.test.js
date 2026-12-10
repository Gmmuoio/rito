// Editor de peças de ponta a ponta: API + PostgreSQL (PGlite) com RLS. Só dados fictícios.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { criarIndiceFicticio } from './amostras/legislacao/criar-indice.js';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
let pglite, socket, api, base;

async function comoDono(sql, params) {
  await pglite.exec('RESET ROLE');
  try { return (await pglite.query(sql, params)).rows; } finally { await pglite.exec('SET ROLE rito_app'); }
}

before(async () => {
  pglite = new PGlite();
  await pglite.exec('CREATE ROLE rito_app NOLOGIN');
  socket = new PGLiteSocketServer({ db: pglite, port: 0, host: '127.0.0.1' });
  await socket.start();
  const porta = socket.server?.address?.().port ?? Number(socket.getServerConn().split(':').pop());
  Object.assign(process.env, {
    CADASTRO_ABERTO: '1', // os testes criam vários escritórios (sem a variável, só a primeira conta)
    DATABASE_URL: `postgres://postgres@127.0.0.1:${porta}/postgres?sslmode=disable`, DB_PAPEL: 'rito_app', PG_MAX_CONEXOES: '1', MONITOR: '0',
    DATAJUD_URL: 'http://127.0.0.1:9', DJEN_URL: 'http://127.0.0.1:9', IA_PROVEDOR: 'nenhum', WHATSAPP_PROVEDOR: 'simulador',
    LEGISLACAO_INDICE: criarIndiceFicticio(),
  });
  const { abrirBanco } = await import('../src/db.js');
  const { migrar } = await import('../src/migrar.js');
  abrirBanco();
  await migrar(path.join(AQUI, '..', 'migracoes'));
  const { criarServidor } = await import('../server.js');
  api = criarServidor();
  await new Promise((ok) => api.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${api.address().port}`;
});

// cada passo protegido: se o preparo falhar no meio, o resto fecha mesmo assim (senão o socket prende o processo)
after(async () => {
  if (api) await new Promise((ok) => api.close(ok));
  await (await import('../src/legislacao.js')).fecharLegislacao().catch(() => {});
  await (await import('../src/db.js')).fecharBanco().catch(() => {});
  if (socket) await socket.stop().catch(() => {});
  if (pglite) await pglite.close().catch(() => {});
});

function sessao() {
  let cookie = '';
  return async (metodo, rota, corpo, { bruto = false } = {}) => {
    const r = await fetch(base + rota, {
      method: metodo,
      headers: { ...(metodo !== 'GET' ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
      body: metodo !== 'GET' ? JSON.stringify(corpo ?? {}) : undefined,
    });
    const sc = r.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    if (bruto) return { status: r.status, headers: r.headers, buf: Buffer.from(await r.arrayBuffer()) };
    const t = await r.text();
    return { status: r.status, corpo: t ? JSON.parse(t) : null };
  };
}
const A = sessao(), B = sessao(), SEC = sessao(), EST = sessao(), ADV = sessao();
const ctx = {};
const textoDe = (doc) => doc.blocos.flatMap((b) => [...(b.c ? [b.c] : []), ...(b.itens || [])]).map((c) => c.map((t) => t.x).join('')).join(' | ');

test('preparo: escritório, equipe, cliente e processo fictícios', async () => {
  let r = await A('POST', '/api/auth/cadastro', { escritorio: 'Escritório Exemplo A', nome: 'Dra. Ana Exemplo', email: 'ana@exemplo.test', senha: 'senha12345', oab: '000001/SP' });
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  ctx.conta = r.corpo.conta.id;
  assert.equal((await B('POST', '/api/auth/cadastro', { escritorio: 'Escritório Exemplo B', nome: 'Dr. Bruno Exemplo', email: 'bruno@exemplo.test', senha: 'senha12345' })).status, 201);
  for (const [quem, papel, email] of [[SEC, 'secretaria', 'sara@exemplo.test'], [EST, 'estagiario', 'edu@exemplo.test'], [ADV, 'advogado', 'caio@exemplo.test']]) {
    r = await A('POST', '/api/equipe', { nome: `Pessoa ${papel}`, email, papel });
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    assert.equal((await quem('POST', '/api/auth/entrar', { email, senha: r.corpo.senha_provisoria })).status, 200);
  }
  r = await A('POST', '/api/clientes', { nome: 'Maria Exemplo', cpf_cnpj: '529.982.247-25', endereco: 'Rua Exemplo, 10, São Paulo/SP' });
  ctx.cliente = r.corpo.cliente.id;
  const [p] = await comoDono(`INSERT INTO processos (conta_id, numero_cnj, numero_limpo, tribunal, segmento, orgao_julgador, classe, monitorar)
    VALUES ($1, '0000001-00.2026.8.26.0001', '00000010020268260001', 'tjsp', 8, '1ª Vara Cível da Comarca de São Paulo', 'Procedimento Comum Cível', false) RETURNING id`, [ctx.conta]);
  ctx.processo = p.id;
  await comoDono('INSERT INTO processo_clientes (conta_id, processo_id, cliente_id) VALUES ($1, $2, $3)', [ctx.conta, ctx.processo, ctx.cliente]);
});

test('peças: só a equipe jurídica; preferências só o responsável muda', async () => {
  assert.equal((await SEC('GET', '/api/pecas')).status, 403, 'secretaria não escreve peças');
  assert.equal((await EST('GET', '/api/pecas')).status, 200, 'estagiário escreve');
  assert.equal((await EST('PUT', '/api/pecas/config', { cidade: 'São Paulo' })).status, 403);
  assert.equal((await A('PUT', '/api/pecas/config', { fonte: 'Comic Sans' })).status, 400);
  const r = await A('PUT', '/api/pecas/config', { cidade: 'São Paulo', cabecalho: 'Escritório Exemplo A · OAB/SP' });
  assert.equal(r.corpo.config.cidade, 'São Paulo');
  const m = (await A('GET', '/api/pecas/modelos')).corpo.modelos;
  assert.ok(['padrao:inicial', 'padrao:contestacao', 'padrao:manifestacao', 'padrao:procuracao'].every((id) => m.some((x) => x.id === id)));
});

test('peças: contestação a partir do modelo já vem preenchida com cliente, processo, vara e cidade', async () => {
  const r = await A('POST', '/api/pecas', { modelo: 'padrao:contestacao', processo_id: ctx.processo });
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  const t = textoDe(r.corpo.peca.conteudo);
  assert.match(t, /JUIZ\(A\) DE DIREITO DA 1ª VARA CÍVEL DA COMARCA DE SÃO PAULO/);
  assert.match(t, /0000001-00\.2026\.8\.26\.0001/);
  assert.match(t, /MARIA EXEMPLO/, 'o cliente vem do processo');
  assert.match(t, /São Paulo, \d{1,2}º? de \w+ de \d{4}\./);
  assert.match(t, /Dra\. Ana Exemplo\nOAB 000001\/SP/);
  assert.deepEqual(r.corpo.pendentes, ['parte_contraria'], 'só falta o que o Rito não sabe');
  assert.equal(r.corpo.peca.versao, 1);
  ctx.peca = r.corpo.peca.id;
  // procuração com o cliente escolhido: qualificação completa
  const pr = await A('POST', '/api/pecas', { modelo: 'padrao:procuracao', cliente_id: ctx.cliente });
  assert.match(textoDe(pr.corpo.peca.conteudo), /MARIA EXEMPLO, inscrito\(a\) no CPF sob o nº 529\.982\.247-25, residente e domiciliado\(a\) em Rua Exemplo, 10, São Paulo\/SP/);
  assert.equal((await A('POST', '/api/pecas', { modelo: 'padrao:naoexiste' })).status, 400);
  assert.equal((await A('POST', '/api/pecas', { processo_id: 999999 })).status, 400);
});

test('peças: salvar exige a versão aberta (duas pessoas não se sobrescrevem) e guarda o histórico', async () => {
  const doc = (x) => ({ blocos: [{ t: 'titulo', nivel: 1, c: [{ x: 'Do mérito' }] }, { t: 'p', c: [{ x }] }] });
  let r = await A('PUT', `/api/pecas/${ctx.peca}`, { versao: 1, conteudo: doc('Primeira versão.'), titulo: 'Contestação — Maria' });
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.equal(r.corpo.versao, 2);
  r = await ADV('PUT', `/api/pecas/${ctx.peca}`, { versao: 1, conteudo: doc('Por cima!') });
  assert.equal(r.status, 409, 'quem abriu a versão 1 não sobrescreve a 2');
  assert.equal(r.corpo.versao_atual, 2);
  assert.equal(r.corpo.atualizado_por, 'Dra. Ana Exemplo');
  r = await ADV('PUT', `/api/pecas/${ctx.peca}`, { versao: 2, conteudo: doc('Revisão do colega.'), situacao: 'revisao' });
  assert.equal(r.status, 200);
  assert.equal((await A('PUT', `/api/pecas/${ctx.peca}`, { versao: 3, conteudo: { blocos: [{ t: 'script', c: [] }] } })).status, 400);
  const v = (await A('GET', `/api/pecas/${ctx.peca}/versoes`)).corpo;
  assert.equal(v.atual, 3);
  assert.ok(v.versoes.length >= 2, 'guardou as versões de cada autor');
  const v2 = (await A('GET', `/api/pecas/${ctx.peca}/versoes/2`)).corpo.versao;
  assert.match(textoDe(v2.conteudo), /Primeira versão/);
  r = await A('POST', `/api/pecas/${ctx.peca}/restaurar`, { versao: 2, versao_atual: 3 });
  assert.equal(r.status, 200);
  const atual = (await A('GET', `/api/pecas/${ctx.peca}`)).corpo.peca;
  assert.equal(atual.versao, 4);
  assert.match(textoDe(atual.conteudo), /Primeira versão/);
});

test('peças: .docx para baixar, no padrão do escritório', async () => {
  const r = await A('GET', `/api/pecas/${ctx.peca}/docx`, undefined, { bruto: true });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  assert.match(r.headers.get('content-disposition'), /attachment; filename="Contestacao-Maria\.docx"/);
  assert.equal(r.buf.subarray(0, 2).toString(), 'PK');
  const { lerZip } = await import('../src/pecas-doc.js');
  const z = lerZip(r.buf);
  assert.match(z['word/document.xml'], /Do mérito/);
  assert.match(z['word/header1.xml'], /Escritório Exemplo A · OAB\/SP/);
});

test('peças: quem não vê o processo não vê a peça; outro escritório não vê nada', async () => {
  // o estagiário começa vendo só os processos selecionados
  assert.equal((await EST('GET', `/api/pecas/${ctx.peca}`)).status, 404);
  assert.ok(!(await EST('GET', '/api/pecas')).corpo.pecas.some((p) => p.id === ctx.peca));
  const solta = (await EST('POST', '/api/pecas', { modelo: 'padrao:manifestacao' })).corpo.peca;
  assert.equal((await EST('GET', `/api/pecas/${solta.id}`)).status, 200, 'peça sem processo ele vê');
  assert.equal((await EST('GET', `/api/pecas/${ctx.peca}/docx`)).status, 404);
  assert.equal((await B('GET', `/api/pecas/${ctx.peca}`)).status, 404);
  assert.equal((await B('GET', '/api/pecas')).corpo.pecas.length, 0);
  assert.equal((await B('POST', '/api/pecas', { processo_id: ctx.processo })).status, 400, 'não aponta para processo de outro escritório');
});

test('peças: modelo do escritório a partir de uma peça; arquivar tira da lista', async () => {
  let r = await A('POST', '/api/pecas/modelos', { nome: 'Contestação do escritório', tipo: 'contestacao', de_peca: ctx.peca });
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  const modelo = r.corpo.modelo.id;
  r = await A('POST', '/api/pecas', { modelo, processo_id: ctx.processo, titulo: 'Nova a partir do modelo' });
  assert.equal(r.status, 201);
  assert.match(textoDe(r.corpo.peca.conteudo), /Primeira versão/);
  assert.equal(r.corpo.peca.modelo_id, modelo);
  assert.equal((await B('POST', '/api/pecas', { modelo })).status, 400, 'modelo de outro escritório não existe para ele');
  assert.equal((await A('DELETE', `/api/pecas/${r.corpo.peca.id}`)).corpo.arquivada, true);
  assert.ok(!(await A('GET', '/api/pecas')).corpo.pecas.some((p) => p.id === r.corpo.peca.id));
  assert.ok((await A('GET', '/api/pecas?arquivadas=1')).corpo.pecas.some((p) => p.id === r.corpo.peca.id));
});

test('legislação: só a equipe jurídica; busca e artigo com fonte, pela thread de consultas', async () => {
  assert.equal((await SEC('GET', '/api/legislacao/busca?q=dano')).status, 403, 'secretaria não acessa');
  let r = await EST('GET', '/api/legislacao/status');
  assert.equal(r.status, 200);
  assert.equal(r.corpo.disponivel, true);
  r = await A('GET', `/api/legislacao/busca?q=${encodeURIComponent('art. 186 CC')}`);
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.equal(r.corpo.atalho, 'CC');
  assert.equal(r.corpo.resultados[0].referencia, '(CC, art. 186)');
  assert.equal(r.corpo.acervo, 'f'.repeat(40));
  assert.match(r.corpo.aviso, /fonte oficial/);
  r = await A('GET', `/api/legislacao/artigo?norma=constituicao.md&numero=${encodeURIComponent('5º')}`);
  assert.equal(r.corpo.ocorrencias.length, 2);
  assert.equal((await A('GET', '/api/legislacao/artigo?norma=constituicao.md&numero=999')).status, 404);
  assert.equal((await A('GET', '/api/legislacao/artigo?norma=constituicao.md&numero=x%27')).status, 400);
  assert.equal((await A('GET', '/api/legislacao/busca?q=')).status, 400);
  assert.equal((await A('GET', '/api/legislacao/busca?q=dano&limite=500')).status, 400);
  assert.equal((await A('GET', '/api/legislacao/busca?q=dano&uf=SP1')).status, 400);
  // várias consultas ao mesmo tempo voltam cada uma com a sua resposta
  const varias = await Promise.all(['art. 186 CC', 'art. 927 CC', 'art. 18 CDC'].map((q) => A('GET', `/api/legislacao/busca?q=${encodeURIComponent(q)}`)));
  assert.deepEqual(varias.map((x) => x.corpo.resultados[0].referencia), ['(CC, art. 186)', '(CC, art. 927)', '(CDC, art. 18)']);
});

test('legislação: conferência das citações da peça (só lê; equipe jurídica)', async () => {
  const blocos = [
    { texto: 'Nos termos do art. 186 do Código Civil e do art. 194 do CC, além da Súmula 9999 do STJ e do REsp 1.234.567/SP.' },
    { texto: 'Art. 186. Aquele que, por ação ou omissão voluntária, negligência ou imprudência, violar direito e causar dano a outrem, ainda que exclusivamente moral, comete ato ilícito. (CC, art. 186)', citacao: true },
  ];
  assert.equal((await SEC('POST', '/api/legislacao/conferir', { blocos })).status, 403, 'secretaria não acessa');
  const r = await A('POST', '/api/legislacao/conferir', { blocos });
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.deepEqual(r.corpo.resumo, { ok: 2, atencao: 0, erro: 2, conferir: 1 });
  const por = (cod) => r.corpo.citacoes.filter((c) => c.codigo === cod);
  assert.equal(por('artigo_revogado')[0].trecho, 'art. 194 do CC');
  assert.equal(por('precedente_nao_encontrado').length, 1);
  assert.equal(por('conferir_na_fonte')[0].trecho, 'REsp 1.234.567/SP');
  assert.equal(r.corpo.citacoes.find((c) => c.bloco === 1).trecho_confere, true);
  assert.match(r.corpo.aviso, /só a leitura diz/);
  // texto corrido também serve; corpo errado, vazio ou grande demais é recusado
  const t = await EST('POST', '/api/legislacao/conferir', { texto: 'Art. 15 do CDC.\n\nSúmula 142 do STJ.' });
  assert.deepEqual(t.corpo.citacoes.map((c) => c.codigo), ['artigo_vetado', 'precedente_cancelado']);
  assert.equal((await A('POST', '/api/legislacao/conferir', {})).status, 400);
  assert.equal((await A('POST', '/api/legislacao/conferir', { blocos: [{ texto: 3 }] })).status, 400);
  assert.equal((await A('POST', '/api/legislacao/conferir', { texto: '   ' })).status, 400);
  assert.equal((await A('POST', '/api/legislacao/conferir', { texto: 'a'.repeat(300_001) })).status, 413);
});

test('peças: imagem dentro da peça passa do limite comum do corpo (256 KB) e vai para o .docx', async () => {
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
  const recheio = Buffer.concat([Buffer.from(png, 'base64'), Buffer.alloc(1.2 * 1024 * 1024)]).toString('base64');
  const nova = await A('POST', '/api/pecas', { titulo: 'Com foto' });
  assert.equal(nova.status, 201, JSON.stringify(nova.corpo));
  const conteudo = { blocos: [{ t: 'p', c: [{ x: 'Foto:' }] }, { t: 'imagem', src: `data:image/png;base64,${recheio}`, largura: 40, legenda: 'Fachada' }] };
  const r = await A('PUT', `/api/pecas/${nova.corpo.peca.id}`, { versao: nova.corpo.peca.versao, conteudo });
  assert.equal(r.status, 200, JSON.stringify(r.corpo).slice(0, 200));
  const lida = await A('GET', `/api/pecas/${nova.corpo.peca.id}`);
  assert.equal(lida.corpo.peca.conteudo.blocos[1].legenda, 'Fachada');
  const falsa = await A('PUT', `/api/pecas/${nova.corpo.peca.id}`, { versao: r.corpo.versao, conteudo: { blocos: [{ t: 'imagem', src: 'data:image/png;base64,QUJD' }] } });
  assert.equal(falsa.status, 400);
  assert.equal((await A('POST', '/api/clientes', { nome: 'x'.repeat(10), observacoes: 'y'.repeat(1.5 * 1024 * 1024) })).status, 413, 'as outras rotas seguem com o limite comum');
});

test('legislação: busca de jurisprudência pela rota (escopo e tribunal)', async () => {
  const r = await A('GET', `/api/legislacao/busca?q=${encodeURIComponent('súmula 37 stj')}&escopo=jurisprudencia`);
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.equal(r.corpo.resultados[0].referencia, '(Súmula nº 37 do STJ)');
  assert.match(r.corpo.resultados[0].enunciado, /^São cumuláveis/);
  assert.equal((await A('GET', '/api/legislacao/busca?q=dano&escopo=jurisprudencia&tribunal=stj')).status, 200);
  assert.equal((await A('GET', '/api/legislacao/busca?q=dano&escopo=jurisprudencia&tribunal=xyz')).status, 400);
  assert.equal((await A('GET', '/api/legislacao/busca?q=dano&tribunal=stj')).status, 400, 'tribunal só com escopo de jurisprudência');
  assert.equal((await A('GET', '/api/legislacao/busca?q=dano&escopo=tudo')).status, 400);
});

test('peças: subir modelo (.docx/.md) pela rota, prévia, ver, renomear e usar para criar peça', async () => {
  const md = Buffer.from('# Dos fatos\n\n[NOME DO CLIENTE] contratou com [RÉU].\n\n> Citação.').toString('base64');
  assert.equal((await SEC('POST', '/api/pecas/modelos/importar', { nome_arquivo: 'a.md', conteudo_base64: md })).status, 403, 'secretaria não sobe modelo');
  const previa = await A('POST', '/api/pecas/modelos/importar', { nome_arquivo: 'Notificação.md', conteudo_base64: md, so_previa: true });
  assert.equal(previa.status, 200, JSON.stringify(previa.corpo));
  assert.deepEqual(previa.corpo.campos.sort(), ['cliente.nome', 'parte_contraria']);
  assert.equal(previa.corpo.resumo.titulos, 1);
  assert.equal((await A('GET', '/api/pecas/modelos')).corpo.modelos.filter((x) => x.nome === 'Notificação').length, 0, 'prévia não salva');
  const salvo = await A('POST', '/api/pecas/modelos/importar', { nome_arquivo: 'Notificação.md', conteudo_base64: md, tipo: 'manifestacao' });
  assert.equal(salvo.status, 201, JSON.stringify(salvo.corpo));
  const id = salvo.corpo.modelo.id;
  assert.equal(salvo.corpo.modelo.nome, 'Notificação');
  assert.equal(salvo.corpo.modelo.descricao, 'Importado de Notificação.md');
  const visto = await A('GET', `/api/pecas/modelos/${id}`);
  assert.equal(visto.corpo.modelo.conteudo.blocos[0].t, 'titulo');
  assert.equal((await A('GET', '/api/pecas/modelos/padrao:inicial')).corpo.modelo.padrao, true);
  assert.equal((await A('PUT', `/api/pecas/modelos/${id}`, { nome: 'Notificação extrajudicial' })).corpo.modelo.nome, 'Notificação extrajudicial');
  const peca = await A('POST', '/api/pecas', { modelo: id });
  assert.equal(peca.status, 201);
  assert.ok(peca.corpo.pendentes.includes('parte_contraria'));
  // .docx grande (até 5 MB de arquivo) passa pelo limite do corpo dessa rota
  const { zip } = await import('../src/pecas-doc.js');
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  const docx = zip([['word/document.xml', Buffer.from(`<w:document ${W}><w:body><w:p><w:r><w:t>Texto do Word</w:t></w:r></w:p></w:body></w:document>`)], ['word/media/x.bin', Buffer.alloc(1.5 * 1024 * 1024, 7)]]);
  const r = await A('POST', '/api/pecas/modelos/importar', { nome_arquivo: 'grande.docx', conteudo_base64: docx.toString('base64'), so_previa: true });
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.equal((await A('POST', '/api/pecas/modelos/importar', { nome_arquivo: 'a.pdf', conteudo_base64: 'JVBERi0x' })).status, 400);
  assert.equal((await A('POST', '/api/pecas/modelos/importar', { nome_arquivo: 'a.docx', conteudo_base64: '***' })).status, 400);
});

// Testes sem banco: número CNJ, prazos, movimentações, urgência e leitura da resposta do DataJud.
import { test } from 'node:test';
process.env.DATAJUD_INTERVALO_MS = '0';
process.env.DATAJUD_ESPERA_MS = '0';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { lerNumeroCnj, indiceDataJud, digitoVerificador } from '../src/cnj.js';
import { calcularVencimento, feriadosNacionais, motivoNaoUtil } from '../src/datas.js';
import { classificar, sugerirPrazo, impressao } from '../src/movimentos.js';
import { ordenarRadar, classificarItem } from '../src/urgencia.js';
import { normalizar } from '../src/datajud.js';

test('número CNJ: confere o dígito verificador e acha o tribunal', () => {
  const ok = lerNumeroCnj('0000832-35.2018.4.01.3202'); // exemplo da wiki do DataJud
  assert.equal(ok.limpo, '00008323520184013202');
  assert.equal(ok.tribunal, 'trf1');
  assert.match(lerNumeroCnj('0000832-36.2018.4.01.3202').erro, /dígito verificador/);
  assert.match(lerNumeroCnj('123').erro, /20 dígitos/);
  // gera um número válido para cada segmento e confere o índice
  const num = (j, tr) => { const dv = digitoVerificador('1234567', '2024', j, tr, '0001'); return `1234567-${dv}.2024.${j}.${tr}.0001`; };
  assert.equal(lerNumeroCnj(num('8', '26')).tribunal, 'tjsp');
  assert.equal(lerNumeroCnj(num('8', '07')).tribunal, 'tjdft');
  assert.equal(lerNumeroCnj(num('5', '02')).tribunal, 'trt2');
  assert.equal(lerNumeroCnj(num('5', '00')).tribunal, 'tst');
  assert.equal(lerNumeroCnj(num('6', '07')).tribunal, 'tre-dft');
  assert.equal(lerNumeroCnj(num('9', '13')).tribunal, 'tjmmg');
  assert.equal(lerNumeroCnj(num('1', '00')).tribunal, null); // STF não está na API pública
  assert.equal(indiceDataJud(8, '19'), 'tjrj');
  assert.equal(indiceDataJud(4, '06'), 'trf6');
});

test('feriados nacionais móveis de 2026', () => {
  const f = feriadosNacionais(2026);
  assert.equal(f.get('2026-04-03'), 'Sexta-feira Santa');
  assert.equal(f.get('2026-02-16'), 'Carnaval');
  assert.equal(f.get('2026-06-04'), 'Corpus Christi');
  assert.ok(f.get('2026-11-20'));
});

test('prazo em dias úteis: pula feriado, fim de semana e o recesso de 20/12 a 20/01', () => {
  assert.equal(calcularVencimento('2026-04-01', 5), '2026-04-09'); // Sexta-feira Santa no meio
  assert.equal(calcularVencimento('2026-12-10', 15), '2027-02-02'); // atravessa a suspensão do art. 220
  assert.equal(calcularVencimento('2026-11-05', 10, { diasUteis: false }), '2026-11-16'); // cai em domingo/feriado → segunda
  assert.equal(calcularVencimento('2026-03-02', 1, { feriados: ['2026-03-03'] }), '2026-03-04'); // feriado local
  assert.equal(motivoNaoUtil('2027-01-05'), 'suspensão de prazos (CPC, art. 220)');
  assert.throws(() => calcularVencimento('2026-02-30', 5));
});

test('movimentação: relevância e prazo sugerido', () => {
  assert.deepEqual(classificar({ nome: 'Intimação' }), { relevante: true, tipo: 'intimacao' });
  assert.equal(classificar({ nome: 'Conclusão', complementos: [{ nome: 'para decisão' }] }).relevante, false);
  assert.equal(classificar({ nome: 'Audiência', complementos: [{ nome: 'designada' }] }).relevante, true);
  assert.equal(classificar({ nome: 'Audiência', complementos: [{ nome: 'realizada' }] }).relevante, false);
  assert.equal(classificar({ nome: 'Trânsito em julgado' }).tipo, 'transito');
  assert.equal(sugerirPrazo({ nome: 'Intimação' }, { segmento: 8 }).dias, 15);
  assert.equal(sugerirPrazo({ nome: 'Intimação' }, { segmento: 5 }).dias, 5);
  assert.equal(sugerirPrazo({ nome: 'Sentença' }, { segmento: 5 }).dias, 8);
  assert.equal(sugerirPrazo({ nome: 'Julgamento' }, { segmento: 4, grau: 'JE' }).dias, 10);
  assert.equal(sugerirPrazo({ nome: 'Remessa' }, { segmento: 8 }), null);
  const a = { grau: 'G1', data_hora: '2026-01-01T10:00:00.000Z', codigo: 1, nome: 'X', complementos: [{ codigo: 1, valor: 2, nome: 'a' }] };
  assert.equal(impressao(a), impressao({ ...a }));
  assert.notEqual(impressao(a), impressao({ ...a, nome: 'Y' }));
});

test('urgência: níveis e ordem do Radar', () => {
  const hoje = '2026-12-07';
  const agora = Date.parse('2026-12-07T15:00:00Z');
  const h = (horas) => new Date(agora - horas * 3600000).toISOString();
  const itens = [
    { id: 'doc', tipo: 'documento', ate: '2026-12-20', pedido_em: h(1) },
    { id: 'p5', tipo: 'prazo', vencimento: '2026-12-12' },
    { id: 'lead30', tipo: 'lead', ultima_entrada_em: h(30) },
    { id: 'lead1', tipo: 'lead', ultima_entrada_em: h(1) },
    { id: 'pVencido', tipo: 'prazo', vencimento: '2026-12-04' },
    { id: 'tarefa', tipo: 'tarefa', vencimento: '2026-12-06' },
    { id: 'pHoje', tipo: 'prazo', vencimento: '2026-12-07' },
    { id: 'mov', tipo: 'movimentacao', relevante: true, nome_tipo: 'Intimação', detectada_em: h(3) },
    { id: 'pAmanha', tipo: 'prazo', vencimento: '2026-12-08' },
  ];
  const r = ordenarRadar(itens, { hoje, agora });
  assert.deepEqual(r.map((i) => i.id), ['pVencido', 'pHoje', 'tarefa', 'lead30', 'mov', 'pAmanha', 'p5', 'doc']);
  assert.equal(r.find((i) => i.id === 'pVencido').motivo, 'vencido há 3 dias');
  assert.equal(r.find((i) => i.id === 'lead30').motivo, 'sem resposta há 30 h');
  assert.equal(r.find((i) => i.id === 'p5').urgencia, 'baixa');
  // lead com menos de 2 h não entra
  assert.equal(r.find((i) => i.id === 'lead1'), undefined);
  // limites do escritório mudam a classificação
  assert.equal(classificarItem({ tipo: 'prazo', vencimento: '2026-12-12' }, { hoje, agora, limites: { prazo_dias_media: 5 } }).nivel, 'media');
  // documento ligado a prazo que vence em 1 dia é crítico
  assert.equal(classificarItem({ tipo: 'documento', ate: '2026-12-20', prazo_vencimento: '2026-12-08' }, { hoje, agora }).nivel, 'critica');
});

test('DataJud: lê a resposta real do exemplo da wiki', () => {
  const resposta = JSON.parse(fs.readFileSync(new URL('./amostras/datajud-trf1-exemplo-wiki.json', import.meta.url)));
  const d = normalizar(resposta.hits.hits.map((h) => h._source));
  assert.equal(d.encontrado, true);
  assert.equal(d.classe, 'Procedimento do Juizado Especial Cível');
  assert.equal(d.grau, 'JE');
  assert.equal(d.data_ajuizamento, '2018-10-29');
  assert.equal(d.movimentos.length, 43);
  assert.ok(d.movimentos.every((m, i, a) => i === 0 || a[i - 1].data_hora <= m.data_hora), 'em ordem cronológica');
  assert.equal(normalizar([]).encontrado, false);
  // formato compacto de data de alguns tribunais
  const compacto = normalizar([{ dataAjuizamento: '20190219120925', movimentos: [{ nome: 'Distribuição', dataHora: '20190219120925' }] }]);
  assert.equal(compacto.data_ajuizamento, '2019-02-19');
  assert.equal(compacto.movimentos[0].data_hora, '2019-02-19T15:09:25.000Z');
});

test('DataJud: resposta vazia com shards falhando é falha temporária, não "não encontrado"', async () => {
  const { consultarProcesso, ErroDataJud } = await import('../src/datajud.js');
  const resposta = (status, corpo) => async () => new Response(JSON.stringify(corpo), { status });
  const op = { chave: 'x' };
  // visto ao vivo: 200, 6 de 7 shards falharam, 0 resultados
  await assert.rejects(consultarProcesso('00008323520184013202', 'trf1', { ...op, fetchFn: resposta(200, { timed_out: false, _shards: { total: 7, failed: 6 }, hits: { hits: [] } }) }),
    (e) => e instanceof ErroDataJud && e.temporario && /incompleto/.test(e.message));
  await assert.rejects(consultarProcesso('00008323520184013202', 'trf1', { ...op, fetchFn: resposta(429, { error: { caused_by: { type: 'es_rejected_execution_exception' } } }) }),
    (e) => e instanceof ErroDataJud && e.temporario);
  await assert.rejects(consultarProcesso('00008323520184013202', 'trf1', { ...op, fetchFn: resposta(401, {}) }),
    (e) => e instanceof ErroDataJud && !e.temporario);
  // tudo certo e vazio: aí sim, não encontrado
  assert.deepEqual(await consultarProcesso('00008323520184013202', 'trf1', { ...op, fetchFn: resposta(200, { _shards: { total: 7, failed: 0 }, hits: { hits: [] } }) }), []);
});

test('DJEN: data de publicação e prazo sugerido da intimação', async () => {
  const { dataPublicacao } = await import('../src/intimacoes.js');
  const { sugerirPrazoIntimacao } = await import('../src/rotas-intimacoes.js');
  const { normalizarComunicacao } = await import('../src/djen.js');
  assert.equal(dataPublicacao('2026-12-04'), '2026-12-07'); // sexta → segunda
  assert.equal(dataPublicacao('2026-04-02'), '2026-04-06'); // quinta antes da Sexta-feira Santa → segunda
  const trab = { numero_limpo: '00000012220265010001', tipo_comunicacao: 'Intimação', tipo_documento: 'Notificação', nome_orgao: '1ª Vara do Trabalho' };
  assert.equal(sugerirPrazoIntimacao(trab).dias, 5, 'notificação trabalhista: 5 dias e aviso para conferir');
  assert.equal(sugerirPrazoIntimacao({ ...trab, tipo_documento: 'Sentença' }).dias, 8);
  assert.equal(sugerirPrazoIntimacao({ numero_limpo: '00000025420268190001', tipo_comunicacao: 'Intimação', tipo_documento: 'Decisão', nome_orgao: 'Juizado Especial Adjunto Cível' }).dias, 5);
  const civel = { numero_limpo: '00008323520184013202', tipo_comunicacao: 'Intimação', tipo_documento: 'Despacho', nome_orgao: 'Vara Federal' };
  assert.equal(sugerirPrazoIntimacao(civel).dias, 5);
  const jec = { numero_limpo: '00008323520184013202', tipo_comunicacao: 'Intimação', tipo_documento: 'Sentença', nome_orgao: 'Juizado Especial Federal' };
  assert.equal(sugerirPrazoIntimacao(jec).dias, 10);
  const c = normalizarComunicacao({ id: 5, numero_processo: '00008323520184013202', data_disponibilizacao: '2026-12-01', link: 'javascript:alert(1)',
    destinatarioadvogados: [{ advogado: { nome: 'X', numero_oab: '1', uf_oab: 'SP' } }] });
  assert.equal(c.numero_cnj, '0000832-35.2018.4.01.3202');
  assert.equal(c.link, null, 'link que não é http(s) é descartado');
  assert.deepEqual(c.advogados, [{ nome: 'X', numero_oab: '1', uf_oab: 'SP' }]);
});

test('webhooks: recusa endereço interno; assinatura HMAC com carimbo de tempo', async () => {
  const { ipInterno, assinar } = await import('../src/webhooks.js');
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.9', '192.168.0.1', '169.254.169.254', '100.64.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1']) assert.equal(ipInterno(ip), true, ip);
  for (const ip of ['8.8.8.8', '172.32.0.1', '2001:4860:4860::8888']) assert.equal(ipInterno(ip), false, ip);
  assert.match(assinar('whsec_x', 1700000000, '{"a":1}'), /^t=1700000000,v1=[0-9a-f]{64}$/);
});

test('nome monitorado: publicações juntadas por processo, com o polo do cliente', async () => {
  const { agruparPorProcesso } = await import('../src/termos.js');
  const g = agruparPorProcesso([
    { numero_processo: '00000012220265010001', data_disponibilizacao: '2026-11-03', siglaTribunal: 'TRT1', tipoDocumento: 'Notificação', destinatarios: [{ nome: 'Ré Exemplo Ltda', polo: 'P' }, { nome: 'José Exemplo', polo: 'A' }] },
    { numero_processo: '00000012220265010001', data_disponibilizacao: '2026-11-20', siglaTribunal: 'TRT1', tipoDocumento: 'Decisão', destinatarios: [{ nome: 'JOSÉ EXEMPLO', polo: 'A' }] },
    { numero_processo: '123', data_disponibilizacao: '2026-11-20' },
  ], 'Jose Exemplo');
  assert.equal(g.length, 1);
  assert.deepEqual([g[0].polo, g[0].publicacoes, g[0].primeira_data, g[0].ultima_data, g[0].tipo_documento], ['A', 2, '2026-11-03', '2026-11-20', 'Decisão']);
});

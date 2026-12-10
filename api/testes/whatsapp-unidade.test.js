// WhatsApp e IA: regras sem banco (o que o cliente pediu, telefone, trava contra IA que inventa, texto-modelo).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { entenderPedido, chaveTelefone } from '../src/atendimento.js';
import { respostaConfiavel, gerarTexto, reescreverParaCliente, _zerarPausaIa } from '../src/ia.js';
import { textoModelo } from '../src/resumo.js';
import { jidDoTelefone, numeroDoJid } from '../src/whatsapp.js';

test('WhatsApp: entende o pedido do cliente sem IA', () => {
  for (const t of ['1', 'Como está meu processo?', 'alguma novidade?', 'Resumo', 'andamento']) assert.equal(entenderPedido(t), 'processo', t);
  for (const t of ['2', 'ATENDENTE', 'quero falar com o advogado', 'Advogada']) assert.equal(entenderPedido(t), 'atendente', t);
  for (const t of ['oi', 'Olá, bom dia', 'menu']) assert.equal(entenderPedido(t), 'menu', t);
  for (const t of ['Posso pedir danos morais?', 'quanto vou receber', '']) assert.equal(entenderPedido(t), 'outro', t);
});

test('WhatsApp: telefone do cadastro bate com o do WhatsApp (com ou sem 9º dígito e +55)', () => {
  const k = chaveTelefone('(11) 98765-4321');
  assert.equal(k, '1187654321');
  assert.equal(chaveTelefone('5511987654321'), k);
  assert.equal(chaveTelefone('551187654321'), k); // conta antiga do WhatsApp, sem o 9
  assert.notEqual(chaveTelefone('(21) 98765-4321'), k); // outro DDD
  assert.equal(chaveTelefone('123'), null);
  assert.equal(jidDoTelefone('(11) 98765-4321'), '5511987654321@s.whatsapp.net');
  assert.equal(numeroDoJid('5511987654321:3@s.whatsapp.net'), '5511987654321');
  assert.equal(numeroDoJid('12345@lid'), null);
  assert.equal(jidDoTelefone('999'), null);
});

test('IA: resposta com número inventado ou promessa é descartada', () => {
  const original = 'Processo 0000832-35.2018.4.01.3202 (TRF1)\n• 04/12/2026: o juiz tomou uma decisão.';
  assert.equal(respostaConfiavel(original, 'Em 4 de dezembro de 2026 o juiz decidiu no processo 0000832-35.2018.4.01.3202.'), true);
  assert.equal(respostaConfiavel(original, 'O juiz decidiu e você tem 15 dias para recorrer.'), false);
  assert.equal(respostaConfiavel(original, 'O juiz decidiu e você vai ganhar a causa.'), false);
  assert.equal(respostaConfiavel(original, 'x'.repeat(2000)), false);
  assert.equal(respostaConfiavel(original, ''), false);
});

test('IA: sem Ollama no ar, usa o texto-modelo (e não fica esperando a cada mensagem)', async () => {
  _zerarPausaIa();
  let chamadas = 0;
  const fora = async () => { chamadas++; throw new Error('ECONNREFUSED'); };
  const r = await reescreverParaCliente('Processo 1.\nTexto.', { fetchFn: fora });
  assert.deepEqual(r, { texto: 'Processo 1.\nTexto.', fonte: 'modelo' });
  assert.equal(await gerarTexto({ sistema: 's', usuario: 'u' }, { fetchFn: fora }), null);
  assert.equal(chamadas, 1, 'depois de falhar, espera alguns minutos antes de tentar de novo');
  _zerarPausaIa();
  const ok = async () => ({ ok: true, json: async () => ({ message: { content: '<think>x</think>Processo 1: texto simples.' } }) });
  assert.deepEqual(await reescreverParaCliente('Processo 1.\nTexto.', { fetchFn: ok }), { texto: 'Processo 1: texto simples.', fonte: 'ia' });
  process.env.IA_PROVEDOR = 'nenhum';
  assert.equal(await gerarTexto({ sistema: 's', usuario: 'u' }, { fetchFn: ok }), null);
  delete process.env.IA_PROVEDOR;
});

test('resumo: texto-modelo em linguagem simples, com segredo de justiça protegido', () => {
  const processo = { numero_cnj: '0000832-35.2018.4.01.3202', tribunal: 'trf1', classe: 'Procedimento Comum' };
  const t = textoModelo({ processo, sigilo: false, eventos: [{ data: '2026-12-04', texto: 'o juiz tomou uma decisão no processo' }] });
  assert.match(t, /Processo 0000832-35\.2018\.4\.01\.3202 \(TRF1 · Procedimento Comum\)/);
  assert.match(t, /• 04\/12\/2026: o juiz tomou uma decisão no processo\./);
  assert.match(textoModelo({ processo, sigilo: false, eventos: [] }), /Ainda não há novidades/);
  const s = textoModelo({ processo, sigilo: true, eventos: [{ data: '2026-12-04', texto: 'sentença' }] });
  assert.match(s, /segredo de justiça/);
  assert.doesNotMatch(s, /sentença/);
});

import { interpretarLembrete, quandoTexto, foraDoExpediente, dentroDaJanela, expedienteTexto, mesclarConfig, preencher } from '../src/secretaria.js';

test('secretaria: lê a resposta ao lembrete (1 confirma, 2 remarca, SAIR)', () => {
  for (const t of ['1', 'Sim', 'confirmo', 'Confirmado!', 'ok', '👍', 'recebi']) assert.equal(interpretarLembrete(t), 'confirmou', t);
  for (const t of ['2', 'preciso remarcar', 'Não vou poder', 'cancelar', 'tive um imprevisto']) assert.equal(interpretarLembrete(t), 'remarcar', t);
  for (const t of ['SAIR', 'parar', 'não quero mais receber']) assert.equal(interpretarLembrete(t), 'sair', t);
  for (const t of ['3', 'oi', 'qual o endereço?']) assert.equal(interpretarLembrete(t), null, t);
});

test('secretaria: data em linguagem de gente e horário de atendimento no fuso do escritório', () => {
  const agora = new Date('2026-12-07T13:00:00Z'); // segunda, 10h em Brasília
  assert.equal(quandoTexto('2026-12-07T17:30:00Z', agora), 'hoje às 14h30');
  assert.equal(quandoTexto('2026-12-08T12:00:00Z', agora), 'amanhã (terça, 08/12) às 9h');
  assert.equal(quandoTexto('2026-12-12T13:00:00Z', agora), 'no sábado, 12/12, às 10h');
  assert.equal(quandoTexto('2026-12-10T13:00:00Z', agora), 'na quinta, 10/12, às 10h');
  const cfg = mesclarConfig({});
  assert.equal(foraDoExpediente(cfg, agora), false);
  assert.equal(foraDoExpediente(cfg, new Date('2026-12-07T22:00:00Z')), true, '19h: fechado');
  assert.equal(foraDoExpediente(cfg, new Date('2026-12-12T13:00:00Z')), true, 'sábado');
  assert.equal(dentroDaJanela(cfg, new Date('2026-12-07T23:30:00Z')), false, '20h30: lembrete espera');
  assert.equal(expedienteTexto(cfg), 'de segunda a sexta, das 9h às 18h');
  assert.equal(mesclarConfig({ janela: { fim: '21:00' } }).janela.ini, '08:00', 'o que não foi salvo usa o padrão');
  assert.equal(preencher('Olá, {nome}! {x}', { nome: 'Ana' }), 'Olá, Ana! ');
});

import { gerarTexto as gerar, reescreverParaCliente as reescrever, _zerarPausaIa as zerar } from '../src/ia.js';
import { cifrar, decifrar } from '../src/segredos.js';

// provedor falso: guarda o pedido e responde no formato de cada API
function provedorFalso(resposta) {
  const pedidos = [];
  const fetchFn = async (url, op) => { pedidos.push({ url, headers: op.headers, corpo: JSON.parse(op.body) }); return { ok: true, status: 200, json: async () => resposta }; };
  return { pedidos, fetchFn };
}
const nuvem = (provedor, modelo) => ({ provedor, modelo, chave: 'chave-de-teste-1234567890', aceite_nuvem: true, tempoMs: 5000 });

test('IA: Claude API — cabeçalhos e corpo atuais, lê só os blocos de texto, recusa vira texto-modelo', async () => {
  zerar();
  const { pedidos, fetchFn } = provedorFalso({ stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: 'Resumo simples.' }] });
  assert.equal(await gerar({ sistema: 'S', usuario: 'U' }, { cfg: nuvem('claude', 'claude-opus-5-5'), fetchFn }), 'Resumo simples.');
  const p = pedidos[0];
  assert.equal(p.url, 'https://api.anthropic.com/v1/messages');
  assert.equal(p.headers['x-api-key'], 'chave-de-teste-1234567890');
  assert.equal(p.headers['anthropic-version'], '2026-10-21');
  assert.equal(p.corpo.system, 'S');
  assert.deepEqual(p.corpo.messages, [{ role: 'user', content: 'U' }]);
  assert.deepEqual(p.corpo.output_config, { effort: 'low' });
  assert.equal(p.corpo.fallbacks, 'default');
  assert.equal('temperature' in p.corpo, false, 'a API atual recusa temperature');
  zerar();
  const recusa = provedorFalso({ stop_reason: 'refusal', content: [] });
  assert.equal(await gerar({ sistema: 'S', usuario: 'U' }, { cfg: nuvem('claude', 'claude-opus-5-5'), fetchFn: recusa.fetchFn }), null);
});

test('IA: ChatGPT API e Gemini API no formato de cada uma', async () => {
  zerar();
  const o = provedorFalso({ choices: [{ message: { content: 'Do ChatGPT.' } }] });
  assert.equal(await gerar({ sistema: 'S', usuario: 'U' }, { cfg: nuvem('openai', 'gpt-5-mini'), fetchFn: o.fetchFn }), 'Do ChatGPT.');
  assert.equal(o.pedidos[0].url, 'https://api.openai.com/v1/chat/completions');
  assert.equal(o.pedidos[0].headers.Authorization, 'Bearer chave-de-teste-1234567890');
  assert.deepEqual(o.pedidos[0].corpo.messages.map((m) => m.role), ['system', 'user']);
  const g = provedorFalso({ candidates: [{ content: { parts: [{ text: 'Do ' }, { text: 'Gemini.' }] } }] });
  assert.equal(await gerar({ sistema: 'S', usuario: 'U' }, { cfg: nuvem('gemini', 'gemini-2.5-flash'), fetchFn: g.fetchFn }), 'Do Gemini.');
  assert.match(g.pedidos[0].url, /models\/gemini-2\.5-flash:generateContent$/);
  assert.equal(g.pedidos[0].headers['x-goog-api-key'], 'chave-de-teste-1234567890');
  assert.equal(g.pedidos[0].corpo.systemInstruction.parts[0].text, 'S');
});

test('IA na nuvem: sem aceite ou sem chave não chama; nunca recebe o nome do cliente', async () => {
  zerar();
  const f = provedorFalso({ choices: [{ message: { content: 'x' } }] });
  assert.equal(await gerar({ sistema: 'S', usuario: 'U' }, { cfg: { ...nuvem('openai', 'gpt-5-mini'), aceite_nuvem: false }, fetchFn: f.fetchFn }), null);
  assert.equal(await gerar({ sistema: 'S', usuario: 'U' }, { cfg: { ...nuvem('openai', 'gpt-5-mini'), chave: null }, fetchFn: f.fetchFn }), null);
  assert.equal(f.pedidos.length, 0);
  await assert.rejects(gerar({ sistema: 'S', usuario: 'U' }, { cfg: { ...nuvem('gemini', 'gemini-2.5-flash'), chave: null }, lancarErro: true }), /falta a chave/);
  await reescrever('Processo 1.\nTexto.', { primeiroNome: 'Maria', cfg: nuvem('openai', 'gpt-5-mini'), fetchFn: f.fetchFn });
  assert.doesNotMatch(f.pedidos[0].corpo.messages[1].content, /Maria/);
});

test('segredos: chave de API cifrada (AES-GCM); sem a chave mestra, não guarda', () => {
  const antes = process.env.RITO_CHAVE_SEGREDOS;
  delete process.env.RITO_CHAVE_SEGREDOS;
  assert.throws(() => cifrar('sk-teste'), /RITO_CHAVE_SEGREDOS/);
  process.env.RITO_CHAVE_SEGREDOS = 'chave-mestra-de-teste-com-tamanho';
  const c = cifrar('sk-teste-123');
  assert.doesNotMatch(c, /sk-teste/);
  assert.equal(decifrar(c), 'sk-teste-123');
  assert.notEqual(cifrar('sk-teste-123'), c, 'cada cifragem usa um IV novo');
  process.env.RITO_CHAVE_SEGREDOS = 'outra-chave-mestra-qualquer-xyz';
  assert.equal(decifrar(c), null, 'chave mestra trocada: trata como sem chave');
  if (antes === undefined) delete process.env.RITO_CHAVE_SEGREDOS; else process.env.RITO_CHAVE_SEGREDOS = antes;
});

test('IA: resposta que some com o número do processo é descartada', () => {
  const original = 'Processo 0000832-35.2018.4.01.3202 (TRF1)\n• 04/12/2026: o juiz deu um despacho.';
  assert.equal(respostaConfiavel(original, 'Seu processo teve um despacho em 04/12/2026.'), false);
  assert.equal(respostaConfiavel(original, 'No processo 0000832-35.2018.4.01.3202, o juiz deu um despacho em 04/12/2026.'), true);
});

import { lerEventos } from '../src/chatgpt-conta.js';
test('ChatGPT com a conta: lê a resposta em eventos; falha e corte viram erro', () => {
  assert.equal(lerEventos('data: {"type":"response.output_text.delta","delta":"Olá, "}\n\ndata: {"type":"response.output_text.delta","delta":"mundo."}\n\ndata: {"type":"response.completed","response":{}}\n'), 'Olá, mundo.');
  assert.equal(lerEventos('data: {"type":"response.completed","response":{"output":[{"content":[{"type":"output_text","text":"Tudo junto."}]}]}}'), 'Tudo junto.');
  assert.throws(() => lerEventos('data: {"type":"response.failed","response":{"error":{"message":"limite"}}}'), /limite/);
  assert.throws(() => lerEventos('data: {"type":"response.output_text.delta","delta":"meio"}'), /terminou no meio/);
});

test('trava da IA: pedaços do número do processo, número por extenso, dígito de largura total e palpite não passam', async () => {
  const { respostaConfiavel } = await import('../src/ia.js');
  const original = 'Processo 0001234-56.2026.8.26.0100: em 10/03/2026 foi juntada uma petição.';
  assert.equal(respostaConfiavel(original, 'No processo 0001234-56.2026.8.26.0100, em 10/03/2026, juntaram uma petição.'), true);
  assert.equal(respostaConfiavel(original, 'Processo 0001234-56.2026.8.26.0100: você deve receber R$ 100 em até 8 dias.'), false, 'pedaços do número do processo');
  assert.equal(respostaConfiavel(original, 'Processo 0001234-56.2026.8.26.0100: decisão em até oito dias.'), false, 'por extenso');
  assert.equal(respostaConfiavel(original, 'Processo 0001234-56.2026.8.26.0100: prazo de ５ dias.'), false, 'largura total');
  assert.equal(respostaConfiavel(original, 'Processo 0001234-56.2026.8.26.0100: certamente vamos vencer.'), false, 'palpite');
  assert.equal(respostaConfiavel(original, 'Processo 0001234-56.2026.8.26.0100: em 11/03/2026 foi juntada uma petição.'), false, 'data trocada');
});

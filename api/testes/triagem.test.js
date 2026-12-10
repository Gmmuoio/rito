// Assistente de atendimento de novos contatos (src/triagem.js): o motor lê e entende cada mensagem antes de responder.
// Dados fictícios.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { passo, mesclarConfig, lerMensagem, validarLeituraIa, conferirEscrita, proximosHorarios, horarioEscolhido, temperatura, nomeDoPerfil, extrairNome, estadoInicial } from '../src/triagem.js';

const cfg = mesclarConfig({ ativo: true, nome: 'Patrícia', usar_ia: false, info: { endereco: 'Rua das Flores, 100, Centro', horario: 'segunda a sexta, das 9h às 18h' } });
const HORARIOS = ['2027-01-11T13:00:00.000Z', '2027-01-12T17:00:00.000Z'];
const ctx = (extra = {}) => ({ cfg, escritorio: 'Escritório Exemplo', nomeContato: 'Maria Souza', horarios: async () => HORARIOS, ...extra });
async function conversar(falas, extra = {}) {
  let estado = {};
  const saidas = [];
  for (const f of falas) {
    const r = await passo(estado, f, ctx(extra));
    estado = r.estado;
    saidas.push(r);
  }
  return { estado, saidas, msg: (i) => saidas[i].mensagens.join(' ') };
}

test('entende antes de responder: "me demitiu grávida" já diz que saiu; "nem carteira eu tinha" responde a carteira', async () => {
  const c = await conversar(['Bom dia dra', 'Meu patrão min demitiu comigo gravida', 'Nem carteira eu tinha', 'foi em março do ano passado']);
  assert.match(c.msg(0), /^Bom dia, Maria! Aqui é Patrícia, do atendimento do Escritório Exemplo\./);
  // 2ª: reconhece a demissão na gravidez e NÃO pergunta se ainda trabalha lá
  assert.match(c.msg(1), /grávida|gravidez/i);
  assert.doesNotMatch(c.msg(1), /ainda trabalha/i);
  assert.match(c.msg(1), /Quando foi a demissão\?/);
  assert.equal(c.saidas[1].estado.respostas['trabalhista.situacao'].codigo, 'saiu');
  assert.deepEqual(c.saidas[1].estado.fatos.sort(), ['demissao', 'gravidez']);
  // 3ª: entende a falta de carteira, não pergunta de novo, e retoma a pergunta que ficou sem resposta
  assert.match(c.msg(2), /sem carteira assinada/i);
  assert.doesNotMatch(c.msg(2), /carteira assinada\?/i);
  assert.match(c.msg(2), /E quando foi a demissão\?/);
  assert.equal(c.saidas[2].estado.respostas['trabalhista.carteira'].codigo, 'nao');
  // 4ª: tudo respondido → documentos, com o que o relato pede (exame da gravidez, prova do vínculo)
  assert.equal(c.estado.etapa, 'documentos');
  assert.match(c.msg(3), /gravidez, com a data/);
  assert.match(c.msg(3), /trabalhava lá/);
  // nunca perguntou a mesma coisa duas vezes depois de respondida
  const perguntas = c.saidas.flatMap((s) => s.mensagens.join(' ').split(/(?<=[.!?])\s+/).filter((x) => x.endsWith('?')));
  assert.equal(perguntas.filter((p) => /carteira/.test(p)).length, 0);
});

test('uma mensagem com a história inteira pula todas as perguntas já respondidas', async () => {
  const c = await conversar(['fui mandada embora grávida em agosto, trabalhava sem registro e não me pagaram a rescisão']);
  const e = c.estado;
  assert.equal(e.area, 'trabalhista');
  assert.ok(['situacao', 'quando', 'carteira', 'relato'].every((p) => e.respostas[`trabalhista.${p}`]), 'tudo respondido pelo relato');
  assert.equal(e.etapa, 'documentos');
  assert.ok(e.fatos.includes('sem_pagamento'));
});

test('nome: perfil sem nome de gente faz perguntar; nome do perfil de verdade é usado; frase comum não vira nome', async () => {
  assert.equal(nomeDoPerfil('Fé em cristo'), '');
  assert.equal(nomeDoPerfil('🌸🌸'), '');
  assert.equal(nomeDoPerfil('Loja do Zé'), '');
  assert.equal(nomeDoPerfil('Maria 🌸'), 'Maria');
  assert.equal(extrairNome('Sou a Joana'), 'Joana');
  assert.equal(extrairNome('me chamo Carla Mendes'), 'Carla');
  assert.equal(extrairNome('Saí mês passado'), '');
  const c = await conversar(['oi', 'Sou a Joana', 'fui demitida semana passada'], { nomeContato: 'Fé em cristo' });
  assert.match(c.msg(0), /^Oi! Aqui é Patrícia.*Com quem eu falo\?$/);
  assert.match(c.msg(1), /^Muito prazer, Joana!|^Prazer, Joana!/);
  assert.equal(c.estado.nome, 'Joana');
  assert.equal(c.estado.relatos.length, 1, 'o nome não entra como relato');
  // história contada antes do nome: acolhe e pergunta o nome antes de seguir
  const d = await conversar(['Boa tarde, meu chefe me humilhava todo dia e agora me mandaram embora', 'Carla'], { nomeContato: '🌸' });
  assert.match(d.msg(0), /humilhação.*perder o emprego/);
  assert.match(d.msg(0), /Antes de seguir: como posso te chamar\?|Antes de seguir: com quem eu falo\?/);
  assert.match(d.msg(1), /Carla!.*Quando foi a demissão\?/);
});

test('agressão e urgência: acolhe, marca urgente para a equipe e não manda ligar para número nenhum', async () => {
  const c = await conversar(['meu ex marido me bateu ontem e disse que vai me matar'], { nomeContato: 'Ana' });
  const r = c.saidas[0];
  assert.deepEqual(r.acoes.equipe, { motivo: 'agressão ou ameaça relatada', urgente: true });
  assert.equal(r.estado.etapa, 'equipe');
  assert.match(c.msg(0), /Sinto muito.*urgente/);
  assert.doesNotMatch(c.msg(0), /190|ligue|disque/i);
  assert.equal((c.msg(0).match(/Ana/g) || []).length, 1, 'o nome aparece uma vez');
  const u = await conversar(['oi', 'tenho audiência amanhã e não tenho advogado']);
  assert.equal(u.saidas[1].acoes.equipe.urgente, true);
  assert.doesNotMatch(u.msg(1), /190|ligue/i);
});

test('preço, opinião e informação: responde sem preço nem opinião e volta para a pergunta que estava pendente', async () => {
  const c = await conversar(['comprei uma geladeira que veio quebrada e a loja não troca', 'tenho direito a outra?', 'quanto custa a consulta?', 'onde fica o escritório?', 'foi semana passada']);
  assert.match(c.msg(0), /sinto muito|chato|chata/i);
  assert.doesNotMatch(c.msg(0), /^.*Perfeito\./);
  assert.match(c.msg(1), /advogado/);
  assert.doesNotMatch(c.msg(1), /tem direito|sim,|não tem/i);
  assert.match(c.msg(1), /empresa ou a pessoa/);
  assert.match(c.msg(2), /não (consigo falar de|passo) preço/);
  assert.doesNotMatch(c.msg(2), /R\$|\d/);
  assert.match(c.msg(3), /Rua das Flores, 100/);
  // "semana passada" responde "quando", não "qual a empresa" (que continua pendente)
  assert.equal(c.estado.respostas['consumidor.quando'].valor, 'foi semana passada');
  assert.ok(!c.estado.respostas['consumidor.empresa']);
  assert.match(c.msg(4), /E qual é a empresa/);
});

test('abertura sem o caso ("vi o anúncio") acolhe e pede a história; assunto que não dá para saber pergunta em prosa', async () => {
  const c = await conversar(['Oi, vi o anúncio de vocês e queria uma ajuda']);
  assert.match(c.msg(0), /anúncio.*Me conta/);
  assert.doesNotMatch(c.msg(0), /\n\d|digite|responda com/i);
  const d = await conversar(['oi', 'aconteceu uma coisa muito estranha comigo ontem e queria entender']);
  assert.match(d.msg(1), /trabalhista, consumidor e cível, família ou previdenciário\?/);
});

test('IA (fictícia) que entende: vale só o que cita o trecho exato; resposta inventada é descartada', async () => {
  const e = estadoInicial({ area: 'trabalhista', historico: [{ de: 'contato', texto: 'trabalhei 3 anos na padaria' }] });
  const bruto = JSON.stringify({
    area: 'consumidor', // a área já está definida: não muda
    respostas: {
      'trabalhista.situacao': { valor: 'Já saiu', trecho: 'o dono me mandou embora' },
      'trabalhista.carteira': { valor: 'Tinha carteira', trecho: 'carteira assinada direitinho' }, // não está na conversa
      'trabalhista.inventada': { valor: 'x', trecho: 'padaria' },
    },
    fatos: [{ fato: 'trabalhou 3 anos na padaria', trecho: 'trabalhei 3 anos na padaria' }, { fato: 'vai ganhar a causa', trecho: 'padaria' }],
    intencao: 'relato', urgente: false,
  });
  const v = validarLeituraIa(`Claro! Aqui está: ${bruto}`, 'O dono me mandou embora sem pagar nada', e, cfg);
  assert.equal(v.area, null);
  assert.deepEqual(Object.keys(v.respostas), ['trabalhista.situacao']);
  assert.deepEqual(v.fatos.map((f) => f.fato), ['trabalhou 3 anos na padaria']);
  assert.equal(validarLeituraIa('não sei', 'oi', e, cfg), null);

  // no motor: a IA reconhece uma resposta que as regras não pegam
  const cfgIa = mesclarConfig({ ativo: true, nome: 'Patrícia', usar_ia: true, ia_escreve: false });
  const ia = async ({ sistema }) => (/anota, com cuidado/.test(sistema)
    ? JSON.stringify({ area: 'trabalhista', respostas: { 'trabalhista.situacao': { valor: 'Já saiu', trecho: 'o dono fechou as portas' } }, fatos: [], intencao: 'relato', urgente: false })
    : null);
  const r = await passo({}, 'o dono fechou as portas e sumiu com o meu acerto da padaria onde eu trabalhava', { ...ctx(), cfg: cfgIa, ia });
  assert.equal(r.estado.respostas['trabalhista.situacao'].origem, 'ia');
  assert.doesNotMatch(r.mensagens[0], /ainda trabalha/);
});

test('IA (fictícia) que escreve: sai do jeito dela quando passa na conferência; senão vai o roteiro', async () => {
  const cfgIa = mesclarConfig({ ativo: true, nome: 'Patrícia', usar_ia: true });
  const escreve = (texto) => async ({ sistema }) => (/anota, com cuidado/.test(sistema) ? '{}' : texto);
  const boa = 'Sinto muito, Maria, ser demitida grávida é muito sério. Me conta: quando foi a demissão?';
  let r = await passo({ etapa: 'conversa' }, 'Meu patrão me demitiu comigo grávida', { ...ctx(), cfg: cfgIa, ia: escreve(boa) });
  assert.equal(r.mensagens[0], boa);
  assert.equal(r.escritaPor, 'ia');
  // ruins: pergunta o que já foi respondido, preço, número inventado, mandar ligar, sem a pergunta, emoji
  for (const ruim of [
    'Sinto muito, Maria. Você ainda trabalha lá ou já saiu?',
    'Sinto muito. A consulta custa R$ 200. Quando foi a demissão?',
    'Sinto muito. Você tem 5 anos de estabilidade. Quando foi a demissão?',
    'Sinto muito. Se precisar, ligue 180. Quando foi a demissão?',
    'Sinto muito, isso é muito sério.',
    'Sinto muito 😢 quando foi a demissão?',
    'Sinto muito, você tem direito à estabilidade. Quando foi a demissão?',
  ]) {
    r = await passo({ etapa: 'conversa' }, 'Meu patrão me demitiu comigo grávida', { ...ctx(), cfg: cfgIa, ia: escreve(ruim) });
    assert.notEqual(r.mensagens[0], ruim, ruim);
    assert.match(r.mensagens[0], /quando foi a demissão\?/i);
  }
  // conferência direta
  const e = estadoInicial({ area: 'trabalhista', respostas: { 'trabalhista.situacao': { valor: 'Já saiu' } } });
  const area = cfg.areas[0];
  assert.equal(conferirEscrita('Entendi. Você ainda trabalha lá?', { roteiro: 'Quando foi a demissão?', pergunta: 'Quando foi a demissão?', texto: '', e, area, cfg }), null);
});

test('documentos, horário em linguagem livre e reunião marcada', async () => {
  const c = await conversar(['fui mandada embora grávida em agosto, trabalhava sem registro', 'pronto', 'pode ser terça']);
  assert.equal(c.saidas[1].estado.etapa, 'agendar');
  assert.match(c.msg(1), /segunda \(11\/01\) às 10h ou terça \(12\/01\) às 14h/);
  assert.equal(c.saidas[2].acoes.reuniao.inicio, HORARIOS[1]);
  assert.equal(c.estado.etapa, 'concluida');
  assert.match(c.msg(2), /^Prontinho, Maria! Ficou marcada/);
  assert.match(c.saidas[2].acoes.resumo, /Pontos importantes: Foi demitido\(a\); Gravidez; Sem carteira assinada/);
  // depois de marcada, o assistente fica quieto (a equipe responde)
  const depois = await passo(c.estado, 'obrigada!', ctx());
  assert.deepEqual(depois.mensagens, []);
  assert.equal(horarioEscolhido('nenhum desses', HORARIOS), 'nenhum');
  assert.equal(horarioEscolhido('o segundo', HORARIOS), HORARIOS[1]);
  assert.equal(horarioEscolhido('de manhã', HORARIOS), HORARIOS[0]);
});

test('temperatura: quente, morno e frio pelos sinais da conversa, com o motivo', async () => {
  const quente = await conversar(['fui mandada embora grávida em agosto, trabalhava sem registro e tenho as conversas', 'pronto', 'o primeiro']);
  const tq = temperatura(quente.estado, cfg);
  assert.equal(tq.temperatura, 'quente');
  assert.ok(tq.motivos.some((m) => m.motivo === 'Reunião marcada'));
  assert.ok(tq.motivos.some((m) => /gravidez/.test(m.motivo)));
  const frio = await conversar(['oi', 'só queria tirar uma dúvida sobre férias, faz 10 anos, não tenho nenhuma prova']);
  assert.equal(temperatura(frio.estado, cfg).temperatura, 'frio');
});

test('leitura por regras: fatos, intenção e área', () => {
  const e = estadoInicial({});
  let l = lerMensagem('quero falar com a advogada', e, cfg);
  assert.equal(l.intencao, 'humano');
  l = lerMensagem('O INSS cortou meu auxílio doença', e, cfg);
  assert.equal(l.area, 'previdenciario');
  assert.ok(l.fatos.includes('negado'));
  assert.equal(l.respostas['previdenciario.pedido'].codigo, 'negado');
  assert.equal(l.respostas['previdenciario.beneficio'].valor, 'Auxílio por incapacidade');
  l = lerMensagem('Meu ex não paga a pensão das crianças', e, cfg);
  assert.equal(l.area, 'familia');
  assert.equal(l.respostas['familia.assunto'].valor, 'Pensão');
});

test('horários livres respeitam dias, janela, antecedência e compromissos marcados', () => {
  const agora = new Date('2027-01-08T12:00:00.000Z'); // sexta, 9h em Brasília
  const h = proximosHorarios(cfg, [{ inicio: '2027-01-11T12:00:00.000Z' }], agora);
  assert.equal(h.length, 3);
  assert.ok(h.every((x) => ![0, 6].includes(new Date(x).getUTCDay())), 'só dias úteis');
  assert.ok(!h.includes('2027-01-11T12:00:00.000Z'), 'não bate com compromisso');
});

test('horário do jeito que a pessoa fala: "quinta às 9", "quinta" (dois horários) pergunta só entre eles, hoje/amanhã, fora das opções', async () => {
  // quinta 10/12/2026, 7h em Brasília: opções hoje 9h e 11h e amanhã (sexta) 9h
  const agora = new Date('2026-12-10T10:00:00.000Z');
  const OP = ['2026-12-10T12:00:00.000Z', '2026-12-10T14:00:00.000Z', '2026-12-11T12:00:00.000Z'];
  const base = { etapa: 'agendar', area: 'trabalhista', opcoes: OP };
  const c = (extra = {}) => ctx({ agora, horarios: async () => OP, ...extra });
  // o print: "Quinta as 9" marca direto
  let r = await passo(base, 'Quinta as 9', c());
  assert.equal(r.acoes.reuniao?.inicio, OP[0]);
  assert.match(r.mensagens[0], /para hoje, quinta, 10\/12, às 09:00/);
  // "Quinta": dois horários no dia → pergunta só entre eles; "às 11" fecha
  r = await passo(base, 'Quinta', c());
  assert.match(r.mensagens[0], /^Hoje eu tenho às 9h e às 11h\. Qual fica melhor\?$/);
  assert.doesNotMatch(r.mensagens[0], /não entendi/);
  r = await passo(r.estado, 'às 11', c());
  assert.equal(r.acoes.reuniao?.inicio, OP[1]);
  // "às 9" sozinho: hoje e amanhã têm 9h → pergunta entre os dois
  r = await passo(base, 'pode ser às 9', c());
  assert.match(r.mensagens[0], /hoje \(10\/12\) às 9h ou amanhã \(11\/12\) às 9h/);
  r = await passo(r.estado, 'amanhã', c());
  assert.equal(r.acoes.reuniao?.inicio, OP[2]);
  // amanhã, sexta, 11/12, "9h", "o segundo", "2"
  for (const [fala, esperado] of [['amanhã', OP[2]], ['sexta', OP[2]], ['dia 11', OP[2]], ['hoje às 11h', OP[1]], ['o segundo', OP[1]], ['2', OP[1]], ['quinta 9:00', OP[0]], ['11/12 às 9 horas', OP[2]]]) {
    assert.equal((await passo(base, fala, c())).acoes.reuniao?.inicio, esperado, fala);
  }
  // dia que não tem: diz que não tem e mostra as opções (não "não entendi")
  r = await passo(base, 'sábado às 10', c());
  assert.match(r.mensagens[0], /Nesse horário eu não tenho livre\. Tenho hoje \(10\/12\) às 9h, hoje \(10\/12\) às 11h ou amanhã \(11\/12\) às 9h/);
  // na oferta, hoje e amanhã aparecem assim
  const oferta = await passo({ etapa: 'documentos', area: 'trabalhista', pedidos: ['x'] }, 'pronto', c());
  assert.match(oferta.mensagens[0], /hoje \(10\/12\) às 9h, hoje \(10\/12\) às 11h ou amanhã \(11\/12\) às 9h/);
});

test('quem já é cliente e quer notícia do processo vai para a equipe, sem triagem nem "sinto muito"', async () => {
  for (const fala of ['Oi, tudo bem? Queria saber do meu processo', 'já sou cliente de vocês, como está meu processo?', 'bom dia, tem novidade do meu processo?']) {
    const c = await conversar([fala], { nomeContato: 'Carlos Dias' });
    assert.equal(c.saidas[0].acoes.equipe?.motivo, 'disse que já é cliente (quer notícia do processo)', fala);
    assert.match(c.msg(0), /equipe .*processo/);
    assert.doesNotMatch(c.msg(0), /sinto muito|trabalhista/i);
  }
  // "já tem processo" como resposta da área família continua na triagem
  const d = await conversar(['meu ex não paga a pensão', 'já tem processo sim']);
  assert.equal(d.estado.respostas['familia.processo'].codigo, 'sim');
});

// Assistente de atendimento de novos contatos (quem ainda não é cliente) no WhatsApp. Ligado por padrão: todo contato
// novo é atendido e triado sozinho (sem IA configurada, entende pelas regras). O escritório pode desligar em
// Assistente › Configurar; desligado, vale a regra de sempre (src/atendimento.js): lead no Radar e uma mensagem fixa.
//
// Ligado, ele conversa como uma pessoa da recepção: acolhe, entende o caso, pede documentos, classifica o contato
// (quente, morno ou frio, só para a equipe) e marca a reunião inicial na agenda.
//
// Como cada mensagem é tratada (a ordem importa):
//   1. LER: a mensagem inteira, junto com a conversa até ali (lerMensagem: regras; iaEntender: IA, opcional).
//   2. ENTENDER: o que ela traz de fato (demissão, gravidez, sem carteira, agressão...), quais perguntas da triagem ela
//      já responde, mesmo sem dizer com todas as letras ("me demitiu" = já saiu da empresa), a intenção (contar o
//      caso, tirar dúvida, pedir preço, falar com alguém, marcar) e a gravidade.
//   3. DECIDIR: acolher, responder a dúvida, perguntar SÓ o que ainda falta, pedir documentos, oferecer horário ou
//      passar para a equipe.
//   4. ESCREVER: uma mensagem curta que mostra que entendeu (retoma o fato com as palavras da pessoa) e faz no máximo
//      uma pergunta. Com a IA ligada, ela escreve a partir do que foi entendido; a resposta é conferida e, se não
//      passar, vai a do roteiro.
//   Nunca pergunta o que a pessoa já disse.
//
// Limites que não dependem de configuração (Código de Ética da OAB, Provimento 205/2021 e LGPD):
//   • nunca fala de preço, honorários, valores ou formas de pagamento: isso é com o advogado, na reunião;
//   • nunca opina sobre o caso, não diz se a pessoa tem direito, não fala de chances nem promete resultado;
//   • urgência (agressão, ameaça, prisão, audiência ou prazo em cima): acolhe e passa na hora para a equipe, marcada
//     como urgente. Não orienta a ligar para nenhum número: a equipe decide o que fazer;
//   • só atende quem procurou o escritório e para assim que a equipe assume;
//   • o que a IA lê vai sem dados pessoais quando o provedor é na nuvem (src/sigilo.js); o que ela extrai precisa
//     citar o trecho exato da mensagem; o que ela escreve passa por conferência (sem valor, sem número que não
//     estava na conversa, sem opinião, sem repetir pergunta já respondida).
//
// O motor (passo) é puro: recebe o estado e a mensagem e devolve a resposta e as ações. Quem grava e envia é
// atenderNovoContato (WhatsApp); a tela "Testar conversa" usa o motor sem gravar nada.
import { linha, linhas, query, transacao } from './db.js';
import { falha } from './http.js';
import { ocultar, revelar, novoMapa, AVISO_MARCADORES } from './sigilo.js';

// ================================================================ texto
const semAcento = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
// forma de comparar trechos: sem acento, sem pontuação, espaços simples
const plano = (s) => semAcento(s).replace(/[^a-z0-9]+/g, ' ').trim();
const escolher = (lista, semente) => lista[Math.abs(semente) % lista.length];
const hashTexto = (s) => [...String(s || '')].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7);
const palavrasDe = (s, min = 5) => plano(s).split(' ').filter((p) => p.length >= min);
const minuscula = (s) => (s ? s.charAt(0).toLowerCase() + s.slice(1) : s);
const maiuscula = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
const listaEmProsa = (itens) => (itens.length > 1 ? `${itens.slice(0, -1).join(', ')} ou ${itens.at(-1)}` : itens[0] || '');

// ================================================================ o que a mensagem traz (regras)
// Tudo aqui roda sobre o texto sem acento e em minúsculas.
const SAIU = /(demiti|demitid|mandaram (ela |ele |a gente )?embora|me mandaram|mandad[ao] embora|dispensad|me dispensaram|desligad|pedi (as contas|demissao|pra sair|para sair)|sai d[ao] (empresa|emprego|servico|trabalho|firma)|sai de la|fui embora de la|nao trabalho mais|parei de trabalhar|rescisao|justa causa|(fechou|faliu) a (empresa|firma)|a (empresa|firma) (fechou|faliu))/;
const TRABALHANDO = /(ainda trabalho|continuo (trabalhando|la)|trabalho la ainda|ainda (estou|to|tou) (trabalhando|la)|(estou|to|tou) trabalhando la)/;
const SEM_CARTEIRA = /(sem (carteira|registro)|nem carteira|nao (tinha|tenho|tive|era|fui|sou|estava|to|estou|era de) (de )?(carteira|registrad|fichad)|nunca (me )?(registraram|assinaram|ficharam)|nao (me )?(registraram|assinaram|ficharam)|carteira nao|(trabalhava|trabalho|era) (por fora|informal|sem)|informal|na informalidade|sem assinar)/;
const COM_CARTEIRA = /(com carteira|carteira assinada|era registrad|fui registrad|sou registrad|era fichad|tinha (sim )?carteira|tinha registro|registrad[oa] sim)/;
const GRAVIDEZ = /(gravida|gestante|gravidez|gestacao|esperando (um |uma )?(bebe|filho|filha|nenem)|licenca.maternidade)/;
const DATA = /(ontem|anteontem|hoje|semana passada|mes passado|ano passado|(esse|este|nesse|neste) (mes|ano)|ha (uns |umas |mais de |quase |uns )?(\d{1,2}|um|uma|dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez|onze|doze|poucos|poucas|alguns|algumas) (dia|dias|semana|semanas|mes|meses|ano|anos)|faz (uns |umas |mais de |quase )?(\d{1,2}|um|uma|dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez|poucos|alguns) (dia|dias|semana|semanas|mes|meses|ano|anos)|\b(janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)\b|\b\d{1,2}\/\d{2,4}\b|\b(19|20)\d{2}\b)/;
const TEM_PROVA = /(tenho (as |os |uns |umas |a |o |sim )?(prova|print|foto|documento|testemunh|contrato|recibo|nota|laudo|holerite|comprovante|conversa|e-?mail|audio|mensage|protocolo)|guardei (as |os )?(print|conversa|mensage|comprovante|nota)|tenho tudo)/;
const SEM_PROVA = /(nao tenho (nenhum[a]? )?(prova|documento|nada|papel|comprovante|print)|nao guardei)/;
const SIM = /^(sim|s|tinha|tenho|tem|claro|isso|com certeza|uhum|aham|era|fui|sou|ja|pedi|existe|sim senhora?)\b/;
const NAO = /^(nao|n|nunca|nem|negativo|ainda nao)\b/;
const SO_CONCORDA = /^(ok+|okay|ta|ta bom|blz|beleza|certo|entendi|hum+|uhum|aham|sim|nao|isso|pode ser|tudo bem|obrigad[oa]|valeu)[\s!.]*$/;

// Fatos que importam para o caso. `quente`: pesa na temperatura. O roteiro acolhe cada fato novo com uma frase própria.
const FATOS = [
  { id: 'violencia', rotulo: 'Agressão ou ameaça', re: /(me bateu|bateu em mim|me agrediu|agressao|agredid|espancou|me espancaram|amea[cç]|me ameacou|ameaca de morte|violencia|abuso|estupr|assedio sexual)/ },
  { id: 'demissao', rotulo: 'Foi demitido(a)', area: 'trabalhista', re: /(demiti|demitid|mandaram (ela |ele )?embora|me mandaram embora|mandad[ao] embora|dispensad|me dispensaram|desligad|justa causa)/ },
  { id: 'gravidez', rotulo: 'Gravidez', quente: true, re: GRAVIDEZ },
  { id: 'sem_carteira', rotulo: 'Sem carteira assinada', quente: true, area: 'trabalhista', re: SEM_CARTEIRA },
  { id: 'sem_pagamento', rotulo: 'Não recebeu o que devia', quente: true, re: /(nao (me )?(pagaram|pagou|paga|pagam)|nao recebi|sem receber|salarios? atrasad|atrasaram (o|meu)|nao acertaram)/ },
  { id: 'acidente', rotulo: 'Acidente', quente: true, re: /acidente/ },
  { id: 'assedio', rotulo: 'Assédio ou humilhação', quente: true, re: /(assedio|humilha|me xinga|xingava|gritava comigo|me tratava mal)/ },
  { id: 'doenca', rotulo: 'Doença ou afastamento', re: /(doenca|doente|afastad|encostad|cirurgia|depressao|cancer|tratamento medico|atestado|internad)/ },
  { id: 'negado', rotulo: 'Pedido negado', quente: true, re: /(negad|negaram|negou|indeferid|cortaram|cortou|cortad|cessad)/ },
  { id: 'negativado', rotulo: 'Nome negativado', quente: true, re: /(nome sujo|negativad|negativaram|serasa|spc)/ },
  { id: 'golpe', rotulo: 'Golpe ou fraude', quente: true, re: /(golpe|fraude|clonaram|me roubaram)/ },
  { id: 'falecimento', rotulo: 'Falecimento na família', re: /(faleceu|falecimento|morreu|obito|perdi (meu|minha) (pai|mae|marido|esposa|filho|filha|irmao|irma))/ },
  { id: 'filhos', rotulo: 'Filhos envolvidos', re: /(meu filho|minha filha|meus filhos|minhas filhas|das criancas|dos meus filhos|nossos filhos)/ },
];
const fatoPorId = (id) => FATOS.find((f) => f.id === id);

// Perguntas da triagem. As padrão têm um detector: entendem a resposta em qualquer mensagem, inclusive implícita.
// Pergunta criada pelo escritório não tem detector: vale a resposta direta (ou o que a IA entender).
const data = (n, t) => (DATA.test(n) ? { valor: String(t).trim().slice(0, 200) } : null);
const DETECTORES = {
  'trabalhista.situacao': {
    detectar: (n) => (SAIU.test(n) ? { codigo: 'saiu', valor: 'Já saiu da empresa' } : TRABALHANDO.test(n) ? { codigo: 'trabalhando', valor: 'Ainda trabalha lá' } : null),
  },
  'trabalhista.quando': {
    se: (e) => e.respostas['trabalhista.situacao']?.codigo !== 'trabalhando',
    detectar: data,
    texto: (e) => (e.fatos.includes('demissao') ? 'Quando foi a demissão? Pode ser só o mês e o ano.' : null),
  },
  'trabalhista.carteira': {
    detectar: (n) => (SEM_CARTEIRA.test(n) ? { codigo: 'nao', valor: 'Não tinha carteira assinada' } : COM_CARTEIRA.test(n) ? { codigo: 'sim', valor: 'Tinha carteira assinada' } : null),
    simNao: ['Tinha carteira assinada', 'Não tinha carteira assinada'],
  },
  'consumidor.quando': { detectar: data },
  'consumidor.provas': {
    detectar: (n) => (SEM_PROVA.test(n) ? { codigo: 'nao', valor: 'Não tem comprovantes' } : TEM_PROVA.test(n) ? { codigo: 'sim', valor: 'Tem comprovantes' } : null),
    simNao: ['Tem comprovantes', 'Não tem comprovantes'],
  },
  'familia.assunto': {
    detectar: (n) => {
      const achados = [[/divorci|separa/, 'Divórcio ou separação'], [/pensao/, 'Pensão'], [/guarda|visita/, 'Guarda ou visitas'], [/inventari|heranca|partilha/, 'Inventário ou herança'], [/uniao estavel/, 'União estável'], [/paternidade|dna/, 'Paternidade']]
        .filter(([re]) => re.test(n)).map(([, v]) => v);
      return achados.length ? { valor: achados.join(', ') } : null;
    },
  },
  'familia.processo': {
    detectar: (n) => (/(nao (tem|existe|tenho|entrei com) (nenhum )?processo|ainda nao entr|nunca entr)/.test(n) ? { codigo: 'nao', valor: 'Ainda não existe processo' }
      : /(ja (tem|existe|entrei|entramos|corre)|tem (um )?processo|processo (correndo|em andamento|aberto)|ja e processo)/.test(n) ? { codigo: 'sim', valor: 'Já existe processo' } : null),
    simNao: ['Já existe processo', 'Ainda não existe processo'],
  },
  'previdenciario.beneficio': {
    detectar: (n) => {
      const achados = [[/aposentad|aposentar/, 'Aposentadoria'], [/auxilio.doenca|auxilio por incapacidade|afastad|encostad/, 'Auxílio por incapacidade'], [/\bbpc\b|\bloas\b/, 'BPC/LOAS'],
        [/pensao por morte/, 'Pensão por morte'], [/salario.maternidade|auxilio.maternidade/, 'Salário-maternidade'], [/auxilio.acidente/, 'Auxílio-acidente']]
        .filter(([re]) => re.test(n)).map(([, v]) => v);
      return achados.length ? { valor: achados.join(', ') } : null;
    },
  },
  'previdenciario.pedido': {
    detectar: (n) => (/(negad|negaram|negou|indeferid|cortaram|cortou|cortad|cessad)/.test(n) ? { codigo: 'negado', valor: 'Pediu e foi negado (ou cortado)' }
      : /(ainda nao pedi|nao pedi|nunca pedi|nao dei entrada)/.test(n) ? { codigo: 'nao', valor: 'Ainda não pediu' }
        : /(em analise|esperando (a )?(resposta|pericia)|dei entrada|ja pedi)/.test(n) ? { codigo: 'analise', valor: 'Pediu, está em análise' } : null),
  },
};
// "Me conta mais": respondida quando o relato já tem corpo
const ehPerguntaRelato = (p) => p.id === 'relato' || /(conte|conta|descreva|explique|relate).{0,40}(aconteceu|situa[cç][aã]o|caso)/i.test(p.texto);

// ================================================================ configuração
export const AREAS_PADRAO = [
  { id: 'trabalhista', nome: 'Trabalhista', palavras: ['demiss', 'demiti', 'demitid', 'rescis', 'fgts', 'hora extra', 'horas extras', 'carteira assinada', 'sem carteira', 'clt', 'patrão', 'patrao', 'patroa', 'empresa onde trabalh', 'justa causa', 'assédio', 'assedio', 'mandaram embora', 'mandado embora', 'mandada embora', 'trabalhava', 'trabalho na', 'meu emprego', 'meu chefe', 'minha chefe', 'salário', 'salario', 'férias', 'ferias', '13º', 'décimo terceiro', 'decimo terceiro', 'aviso prévio', 'aviso previo', 'acidente de trabalho', 'registrada', 'registrado'],
    perguntas: [
      { id: 'situacao', texto: 'Você ainda trabalha lá ou já saiu?' },
      { id: 'quando', texto: 'Quando foi que você saiu de lá? Pode ser só o mês e o ano.' },
      { id: 'carteira', texto: 'Você tinha carteira assinada?' },
      { id: 'relato', texto: 'Me conta um pouco mais do que aconteceu? Pode ser do seu jeito.' },
    ],
    documentos: ['Carteira de trabalho (páginas da foto, do contrato e da saída)', 'Termo de rescisão (TRCT), se tiver', 'Últimos holerites', 'Extrato do FGTS', 'Conversas, e-mails ou fotos que mostrem o que aconteceu'],
    quentes: ['não pagaram', 'sem receber', 'testemunha', 'hora extra', 'horas extras', 'assédio', 'acidente'] },
  { id: 'consumidor', nome: 'Consumidor e cível', palavras: ['compra', 'comprei', 'produto', 'loja', 'banco', 'cobrança', 'cobranca', 'cobraram', 'nome sujo', 'negativ', 'serasa', 'spc', 'voo', 'companhia aérea', 'plano de saúde', 'plano de saude', 'contrato', 'indeniza', 'dano', 'fatura', 'cartão', 'cartao', 'empréstimo', 'emprestimo', 'golpe', 'pix', 'operadora', 'internet', 'conta de luz', 'aluguel', 'vizinho', 'batida', 'acidente de carro', 'seguro'],
    perguntas: [
      { id: 'empresa', texto: 'Qual é a empresa ou a pessoa envolvida?' },
      { id: 'quando', texto: 'Quando isso aconteceu?' },
      { id: 'provas', texto: 'Você tem algum comprovante, como nota, contrato, prints ou número de protocolo?' },
      { id: 'relato', texto: 'Me conta um pouco mais do que aconteceu? Pode ser do seu jeito.' },
    ],
    documentos: ['Nota fiscal, contrato ou comprovante da compra', 'Prints de conversas, e-mails ou protocolos de atendimento', 'Faturas ou cobranças', 'Comprovante da negativação (Serasa ou SPC), se for o caso', 'Fotos do produto ou do problema'],
    quentes: ['protocolo', 'nota fiscal', 'print', 'cobrança indevida', 'cobranca indevida', 'voo cancelado'] },
  { id: 'familia', nome: 'Família', palavras: ['divórcio', 'divorcio', 'separação', 'separacao', 'separar', 'pensão', 'pensao', 'guarda', 'visita', 'inventário', 'inventario', 'herança', 'heranca', 'união estável', 'uniao estavel', 'meu ex', 'minha ex', 'ex-marido', 'ex marido', 'ex-mulher', 'pai do meu filho', 'pai da minha filha', 'mãe do meu filho', 'mae do meu filho', 'faleceu', 'falecimento', 'casamento', 'adoção', 'adocao', 'paternidade'],
    perguntas: [
      { id: 'assunto', texto: 'É sobre divórcio, pensão, guarda, inventário ou outra coisa?' },
      { id: 'processo', texto: 'Já existe algum processo sobre isso?' },
      { id: 'relato', texto: 'Me conta um pouco mais da situação? Pode ser do seu jeito.' },
    ],
    documentos: ['Certidão de casamento ou de nascimento dos filhos', 'Documentos de bens (imóvel, veículo), se houver', 'Comprovantes de renda e de despesas dos filhos', 'Decisão ou acordo anterior, se já houver processo'],
    quentes: ['pensão atrasada', 'pensao atrasada', 'não paga', 'nao paga', 'acordo'] },
  { id: 'previdenciario', nome: 'Previdenciário (INSS)', palavras: ['inss', 'aposentadoria', 'aposentar', 'aposentad', 'auxílio', 'auxilio', 'benefício', 'beneficio', 'bpc', 'loas', 'perícia', 'pericia', 'afastad', 'encostad', 'pensão por morte', 'pensao por morte', 'salário-maternidade', 'salario maternidade', 'tempo de contribuição', 'tempo de contribuicao'],
    perguntas: [
      { id: 'beneficio', texto: 'Qual benefício você quer pedir ou revisar?' },
      { id: 'pedido', texto: 'Você já fez o pedido no INSS? Se fez, foi negado?' },
      { id: 'relato', texto: 'Me conta um pouco mais da sua situação? Pode ser do seu jeito.' },
    ],
    documentos: ['Carta de indeferimento do INSS, se tiver', 'Extrato do CNIS (Meu INSS)', 'Laudos e exames médicos, se for por doença', 'Carteiras de trabalho'],
    quentes: ['laudo', 'cnis', 'contribuí', 'contribui'] },
];
// documento a mais conforme o que a pessoa contou (vem antes da lista da área)
const DOCS_DO_FATO = {
  gravidez: 'Exame ou atestado que mostre a gravidez, com a data',
  sem_carteira: 'O que mostre que você trabalhava lá: conversas, fotos, comprovantes de pagamento ou nomes de colegas',
  acidente: 'CAT, atestados ou laudos do acidente',
  assedio: 'Prints, áudios ou nomes de quem viu o que aconteceu',
  negado: 'A carta do INSS com a negativa',
  negativado: 'Comprovante da negativação (Serasa ou SPC)',
};

// sinais que esfriam o contato (só para a equipe priorizar; nada disso vai para o contato)
const FRIOS = [
  [/(so (uma|pra tirar uma|para tirar uma) duvida|tirar uma duvida|so (queria|quero) saber|curiosidade|so informacao)/, 'Disse que é só uma dúvida', -2],
  [SEM_PROVA, 'Disse que não tem provas', -2],
  [/((faz|ha) (mais de )?(\d{1,2}|dez|seis|sete|oito|nove|cinco) anos)/, 'Fatos de muitos anos atrás', -2],
  [/(sem pressa|nao (tenho|estou com|to com) pressa|mais (pra|para) frente)/, 'Sem pressa', -1],
];

export const URGENCIA_PADRAO = ['me bateu', 'bateu em mim', 'me agrediu', 'agressão', 'agressao', 'espancou', 'ameaça de morte', 'ameaçou de morte', 'ameacou de morte', 'me ameaçou', 'me ameacou', 'violência doméstica', 'violencia domestica', 'audiência amanhã', 'audiencia amanha', 'audiência hoje', 'audiencia hoje', 'preso', 'presa', 'prisão', 'prisao', 'flagrante', 'despejo', 'mandado', 'prazo vence', 'prazo acaba', 'liminar', 'violência', 'violencia', 'medida protetiva'];

export const CONFIG_PADRAO = {
  ativo: false, // desligado por padrão: o escritório liga no botão "Ligar assistente" (WhatsApp ou Assistente)
  nome: 'Assistente',
  apresentacao: 'Oi! Aqui é {nome}, do atendimento do {escritorio}.',
  tom: 'acolhedor', // acolhedor | formal
  usar_ia: true, // usa a IA do escritório (Configurações › WhatsApp › IA) para entender e escrever
  ia_escreve: true, // com a IA ligada, ela escreve a mensagem a partir do que entendeu (conferida); senão vai o roteiro
  info: { endereco: '', horario: '', areas: '', documentos: '', site: '', outras: [] },
  areas: AREAS_PADRAO.map((a) => ({ ...a, responsavel_id: null })),
  urgencia: URGENCIA_PADRAO,
  agenda: { dias: [1, 2, 3, 4, 5], inicio: '09:00', fim: '18:00', duracao_min: 30, antecedencia_horas: 4, opcoes: 3, modalidade: 'online', local: '' },
};

const txt = (v, max) => String(v ?? '').replace(/\r/g, '').trim().slice(0, max);
const lista = (v, maxItens, maxTam) => (Array.isArray(v) ? v : []).map((x) => txt(x, maxTam)).filter(Boolean).slice(0, maxItens);
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
const idDe = (s) => semAcento(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);

// pergunta salva como texto (versão antiga) ou como {id, texto}; a padrão com o mesmo texto ou id guarda o id
function normalizarPerguntas(perguntas, padrao) {
  const ids = new Set();
  return (Array.isArray(perguntas) ? perguntas : []).map((p, k) => {
    const texto = txt(typeof p === 'string' ? p : p?.texto, 300);
    if (!texto) return null;
    let id = txt(typeof p === 'object' ? p?.id : '', 40).toLowerCase().replace(/[^a-z0-9_-]/g, '')
      || padrao?.perguntas.find((x) => x.texto === texto)?.id || idDe(texto) || `p${k + 1}`;
    while (ids.has(id)) id = `${id}-${k}`;
    ids.add(id);
    return { id, texto };
  }).filter(Boolean);
}

export function mesclarConfig(salvo = {}) {
  const c = structuredClone(CONFIG_PADRAO);
  const s = salvo || {};
  for (const k of ['ativo', 'usar_ia', 'ia_escreve']) if (typeof s[k] === 'boolean') c[k] = s[k];
  if (['acolhedor', 'formal'].includes(s.tom)) c.tom = s.tom;
  if (s.nome) c.nome = s.nome;
  if (s.apresentacao) c.apresentacao = s.apresentacao;
  if (s.info) c.info = { ...c.info, ...s.info, outras: Array.isArray(s.info.outras) ? s.info.outras : [] };
  if (Array.isArray(s.areas) && s.areas.length) {
    c.areas = s.areas.map((a) => {
      const p = AREAS_PADRAO.find((x) => x.id === a.id);
      // palavras da área padrão somam às do escritório (reconhecer a área sozinho pelo relato)
      const palavras = [...new Set([...(a.palavras || []), ...(p?.palavras || [])])];
      return { documentos: p?.documentos || [], quentes: p?.quentes || [], ...a, palavras, perguntas: normalizarPerguntas(a.perguntas, p) };
    });
  }
  // a lista do escritório soma à padrão: agressão, ameaça e prisão nunca deixam de ir para a equipe
  if (Array.isArray(s.urgencia)) c.urgencia = [...new Set([...s.urgencia, ...URGENCIA_PADRAO])];
  if (s.agenda) c.agenda = { ...c.agenda, ...s.agenda };
  return c;
}

export function validarConfig(corpo, atual) {
  const n = structuredClone(atual);
  for (const k of ['ativo', 'usar_ia', 'ia_escreve']) if (corpo[k] !== undefined) n[k] = corpo[k] === true;
  if (corpo.tom !== undefined) { if (!['acolhedor', 'formal'].includes(corpo.tom)) falha(400, 'Tom: acolhedor ou formal.'); n.tom = corpo.tom; }
  if (corpo.nome !== undefined) { n.nome = txt(corpo.nome, 40); if (!n.nome) falha(400, 'Dê um nome ao assistente.'); }
  if (corpo.apresentacao !== undefined) { n.apresentacao = txt(corpo.apresentacao, 600); if (!n.apresentacao) falha(400, 'Escreva a apresentação.'); }
  if (corpo.info !== undefined) {
    const i = corpo.info || {};
    n.info = {
      endereco: txt(i.endereco, 300), horario: txt(i.horario, 300), areas: txt(i.areas, 600), documentos: txt(i.documentos, 600), site: txt(i.site, 200),
      outras: (Array.isArray(i.outras) ? i.outras : []).slice(0, 20).map((o) => ({ pergunta: txt(o?.pergunta, 200), resposta: txt(o?.resposta, 600) })).filter((o) => o.pergunta && o.resposta),
    };
    const tudo = [n.info.endereco, n.info.horario, n.info.areas, n.info.documentos, n.info.site, ...n.info.outras.map((o) => o.resposta)].join(' ');
    if (PRECO.test(tudo) || VALOR_NO_CADASTRO.test(tudo)) falha(400, 'As informações básicas não podem falar de preço, honorários ou valores: isso fica para a reunião com o advogado.');
  }
  if (corpo.areas !== undefined) {
    if (!Array.isArray(corpo.areas) || !corpo.areas.length) falha(400, 'Cadastre pelo menos uma área.');
    const ids = new Set();
    n.areas = corpo.areas.slice(0, 12).map((a, k) => {
      const nome = txt(a?.nome, 60);
      if (!nome) falha(400, `Dê um nome à área ${k + 1}.`);
      let id = txt(a?.id, 40).toLowerCase().replace(/[^a-z0-9_-]/g, '') || idDe(nome);
      while (ids.has(id)) id = `${id}-${k}`;
      ids.add(id);
      const perguntas = normalizarPerguntas((Array.isArray(a?.perguntas) ? a.perguntas : []).slice(0, 8), AREAS_PADRAO.find((x) => x.id === id));
      if (!perguntas.length) falha(400, `Cadastre pelo menos uma pergunta para "${nome}".`);
      return { id, nome, palavras: lista(a?.palavras, 60, 40).map((p) => p.toLowerCase()), perguntas,
        documentos: lista(a?.documentos, 10, 160), quentes: lista(a?.quentes, 30, 40).map((p) => p.toLowerCase()),
        responsavel_id: Number.isInteger(a?.responsavel_id) ? a.responsavel_id : null };
    });
  }
  if (corpo.urgencia !== undefined) n.urgencia = lista(corpo.urgencia, 60, 60).map((p) => p.toLowerCase());
  if (corpo.agenda !== undefined) {
    const g = { ...n.agenda, ...(corpo.agenda || {}) };
    const dias = (Array.isArray(g.dias) ? g.dias : []).map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6);
    if (!dias.length) falha(400, 'Escolha pelo menos um dia da semana para as reuniões.');
    if (!HORA.test(g.inicio) || !HORA.test(g.fim) || g.inicio >= g.fim) falha(400, 'Horário das reuniões inválido (ex.: 09:00 às 18:00).');
    const dur = Number(g.duracao_min), ant = Number(g.antecedencia_horas), op = Number(g.opcoes);
    if (![15, 20, 30, 45, 60, 90].includes(dur)) falha(400, 'Duração da reunião: 15, 20, 30, 45, 60 ou 90 minutos.');
    if (!Number.isInteger(ant) || ant < 1 || ant > 168) falha(400, 'Antecedência mínima: de 1 a 168 horas.');
    if (!Number.isInteger(op) || op < 1 || op > 5) falha(400, 'Opções de horário: de 1 a 5.');
    if (!['presencial', 'online', 'telefone'].includes(g.modalidade)) falha(400, 'Modalidade: presencial, online ou telefone.');
    n.agenda = { dias: [...new Set(dias)].sort(), inicio: g.inicio, fim: g.fim, duracao_min: dur, antecedencia_horas: ant, opcoes: op, modalidade: g.modalidade, local: txt(g.local, 300) };
  }
  return n;
}

export async function lerConfigTriagem() {
  return mesclarConfig((await linha('SELECT dados FROM triagem_config'))?.dados);
}

// ================================================================ intenção
const PRECO = /(pre[cç]o|quanto (custa|cobra|fica|sai|[eé] a consulta)|valor (da|do|de) (consulta|honor|servi|processo|a[cç][aã]o)|honor[aá]rio|cobram|cobra quanto|forma de pagamento|parcel|tabela de pre|or[cç]amento|consulta (é|e) paga|consulta gratuita|de gra[cç]a|gratuit)/i;
const VALOR_NO_CADASTRO = /R\$|\bcust(a|o|am)\b|pre[cç]o|\bvalor(es)?\b|\breais\b/i;
const OPINIAO = /(tenho direito|tem direito|vou ganhar|vou perder|vai ganhar|vai perder|ganhar a causa|ganha a causa|d[aá] (pra|para) ganhar|chance|quanto (eu )?(vou|posso|consigo) receber|vale a pena (entrar|processar)|posso processar|d[aá] (pra|para) processar|o que (eu )?fa[cç]o|o que devo fazer|[eé] crime\b|est[aá] certo isso|isso [eé] legal|isso pode\?)/i;
const HUMANO = /^(atendente|humano|uma pessoa|advogad[oa])[\s!.?]*$|\b(quero|prefiro|preciso|posso|gostaria de) falar com (algu[eé]m|uma pessoa|o advogado|a advogada|um advogado|uma advogada|a doutora|o doutor|a dra|o dr|a equipe|um atendente|uma atendente|atendente|humano)\b/i;
// quem já é cliente e quer notícia do processo (o número ainda não está no cadastro): vai para a equipe, sem triagem
const JA_CLIENTE = /(saber (do|sobre o|como (esta|anda) o) meu processo|andamento do meu processo|como (esta|anda|ta) (o )?meu processo|meu processo (ai|com voces|no escritorio)|novidade(s)? do meu processo|ja sou cliente|sou cliente (de|do|da|dos|das) (voces|escritorio|dra|dr)|minha (advogada|audiencia) (ai|com voces))/;
const PARAR = /^(sair|parar|pare|cancelar|n[aã]o quero mais|desisto|para de me mandar mensagem)[\s!.]*$/i;
const SAUDACAO_SO = /^(oi+|ol[aá]+|opa|e a[ií]|eai|bom dia|boa tarde|boa noite|tudo bem\??|oi,? tudo bem\??|ol[aá],? tudo bem\??|al[oô]|hello|hi)(,? (dra|dr|doutora|doutor|pessoal|gente|tudo bem))?[\s!.,?]*$/i;
const GENERICO = /(problema|ajuda|d[uú]vida|informa[cç]|an[uú]ncio|propaganda|vi voc[eê]s|vi vcs|indica[cç]|advogad|gostaria de (falar|saber)|quero saber|orienta[cç]|consulta|atendimento|preciso de voc)/i;
const TRISTE = /(desesper|preocupad|ansios|chorand|n[aã]o sei o que fazer|perdid[oa]|triste|sofrend|dif[ií]cil)/i;

const INFO_CHAVES = [
  ['endereco', /(endere[cç]o|onde fica|onde voc[eê]s ficam|localiza[cç][aã]o|como chego)/i],
  ['horario', /(hor[aá]rio de atendimento|que horas (voc[eê]s|abre|fecha)|funcionam|abre|fecha|atende(m)? (no|aos|de) (s[aá]bado|domingo|feriado))/i],
  ['areas', /(quais [aá]reas|que [aá]reas|trabalham com|atuam (em|com)|[aá]rea de atua|especialidade)/i],
  ['documentos', /(o que (eu )?(levo|preciso levar)|o que levar|precisa levar|quais documentos)/i],
  ['site', /(site|instagram|redes sociais)/i],
];
export function perguntaDeInfo(texto, cfg) {
  for (const [k, re] of INFO_CHAVES) if (re.test(texto) && cfg.info[k]) return { chave: k, resposta: cfg.info[k] };
  const t = new Set(plano(texto).match(/[a-z0-9]{4,}/g) || []);
  let melhor = null;
  for (const o of cfg.info.outras || []) {
    const p = plano(o.pergunta).match(/[a-z0-9]{4,}/g) || [];
    const acertos = p.filter((x) => t.has(x)).length;
    if (p.length && acertos / p.length >= 0.6 && (!melhor || acertos > melhor.acertos)) melhor = { acertos, chave: 'outra', resposta: o.resposta };
  }
  return melhor;
}

export function areaPorTexto(texto, cfg) {
  const t = semAcento(texto);
  let melhor = null;
  for (const a of cfg.areas) {
    const pontos = (a.palavras || []).filter((p) => t.includes(semAcento(p))).length + (t.includes(semAcento(a.nome)) ? 2 : 0);
    if (pontos && (!melhor || pontos > melhor.pontos)) melhor = { area: a, pontos };
  }
  if (melhor) return melhor.area;
  // fato que aponta a área (demissão, sem carteira → trabalhista)
  const n = semAcento(texto);
  const pelaPista = FATOS.find((f) => f.area && f.re.test(n) && cfg.areas.some((a) => a.id === f.area));
  return pelaPista ? cfg.areas.find((a) => a.id === pelaPista.area) : null;
}
export const ehUrgente = (texto, cfg) => (cfg.urgencia || []).some((p) => semAcento(texto).includes(semAcento(p)));

// ================================================================ nome
// Nome do perfil do WhatsApp: só vale se parece nome de gente. "Fé em Cristo", "Deus é fiel", "🌸🌸", "Loja do Zé",
// "Cliente", número ou nada: não usa (o assistente pergunta com quem está falando).
const NAO_NOME = new Set(['cliente', 'contato', 'teste', 'whatsapp', 'usuario', 'usuaria', 'fe', 'deus', 'jesus', 'cristo', 'senhor', 'senhora', 'amor', 'paz',
  'gratidao', 'vida', 'familia', 'abencoado', 'abencoada', 'gloria', 'aleluia', 'amem', 'fiel', 'eu', 'sem', 'nome', 'nenhum', 'loja', 'empresa', 'vendas',
  'atendimento', 'oficial', 'mae', 'pai', 'vovo', 'tia', 'tio', 'bb', 'bebe', 'princesa', 'rainha', 'rei', 'lindo', 'linda', 'gata', 'gato', 'boss',
  'info', 'adm', 'admin', 'suporte', 'comercial', 'oi', 'ola', 'bom', 'boa', 'dia', 'tarde', 'noite', 'sim', 'nao', 'ok', 'obrigado', 'obrigada', 'dra', 'dr', 'doutora', 'doutor']);
export function nomeDoPerfil(n) {
  const bruto = String(n || '').normalize('NFC').trim();
  if (!bruto || bruto.length > 40 || /\d|@|https?:/i.test(bruto)) return '';
  const limpo = bruto.replace(/[\p{Extended_Pictographic}️‍]/gu, ' ').replace(/[^\p{L}\s'-]/gu, ' ').replace(/\s+/g, ' ').trim();
  const palavras = limpo.split(' ').filter(Boolean);
  if (!palavras.length || palavras.length > 4) return '';
  if (palavras.some((p) => NAO_NOME.has(semAcento(p).replace(/[^a-z]/g, '')))) return '';
  const p = palavras[0];
  if (!/^[\p{L}][\p{L}'-]{1,20}$/u.test(p)) return '';
  return p[0].toUpperCase() + p.slice(1).toLowerCase();
}
const COMUNS = new Set(('sai sim nao fui foi sou estou tenho tinha quero queria preciso meu minha meus minhas mes ano dia semana passado passada '
  + 'ontem hoje agora ainda ja la aqui ele ela eles elas eu voce vc vcs com sem para pra por que qual quando como onde trabalho empresa '
  + 'demitido demitida mandaram embora carteira assinada problema ajuda duvida oi ola bom boa tarde noite obrigado obrigada ok certo isso '
  + 'claro beleza depois pronto nada nenhum tudo muito pouco mais menos uma um uns umas o a os as de do da dos das no na nos nas em e nem gravida patrao').split(' '));
// "meu nome é Joana", "sou a Joana", "Joana Silva", "pode me chamar de Jô"
export function extrairNome(t) {
  const s = String(t || '').trim();
  const m = s.match(/(?:meu nome [eé]|me chamo|pode me chamar de|aqui [eé] (?:o |a )?|sou (?:o |a ))\s*([\p{L}][\p{L}'-]+(?:\s+[\p{L}][\p{L}'-]+)?)/iu);
  if (m && !COMUNS.has(semAcento(m[1].split(/\s+/)[0]))) return nomeDoPerfil(m[1]);
  const palavras = s.replace(/[.!]+$/, '').split(/\s+/);
  if (palavras.length > 3 || /[?,]/.test(s) || palavras.some((p) => COMUNS.has(semAcento(p).replace(/[^a-z]/g, '')))) return '';
  return nomeDoPerfil(s.replace(/[.!]+$/, ''));
}

// ================================================================ 1-2. ler e entender
/**
 * Leitura de uma mensagem só com regras: fatos, respostas às perguntas (em qualquer ordem, inclusive implícitas),
 * área, intenção e gravidade. Não muda o estado.
 */
export function lerMensagem(texto, e, cfg) {
  const t = String(texto || '').trim();
  const n = semAcento(t);
  const leitura = { fatos: [], respostas: {}, area: null, intencao: 'relato', urgente: false, grave: false, temProva: TEM_PROVA.test(n), frios: [], quentes: [] };
  if (!t) { leitura.intencao = 'vazio'; return leitura; }
  for (const f of FATOS) if (f.re.test(n)) leitura.fatos.push(f.id);
  leitura.grave = leitura.fatos.includes('violencia');
  leitura.urgente = leitura.grave || ehUrgente(t, cfg);
  // área: a que já está na conversa, ou a do relato
  const area = cfg.areas.find((a) => a.id === e.area) || areaPorTexto(t, cfg);
  if (area && !e.area) leitura.area = area.id;
  for (const p of area?.perguntas || []) {
    const chave = `${area.id}.${p.id}`;
    const d = DETECTORES[chave];
    const achou = d?.detectar(n, t);
    if (achou) leitura.respostas[chave] = { ...achou, origem: 'regra' };
  }
  for (const [re, rotulo] of FRIOS) if (re.test(n)) leitura.frios.push(rotulo);
  for (const q of area?.quentes || []) if (n.includes(semAcento(q))) leitura.quentes.push(q);
  if (PARAR.test(t)) leitura.intencao = 'parar';
  else if (HUMANO.test(t)) leitura.intencao = 'humano';
  else if (JA_CLIENTE.test(n)) leitura.intencao = 'cliente';
  else if (PRECO.test(t)) leitura.intencao = 'preco';
  else if (OPINIAO.test(t)) leitura.intencao = 'opiniao';
  else if (SAUDACAO_SO.test(t)) leitura.intencao = 'cumprimento';
  else if (perguntaDeInfo(t, cfg)) leitura.intencao = 'duvida';
  else if (!leitura.fatos.length && !Object.keys(leitura.respostas).length && !area && GENERICO.test(t) && t.split(/\s+/).length < 18) leitura.intencao = 'abertura';
  return leitura;
}

// A IA lê a mensagem com a conversa e devolve o que entendeu, em JSON. Só vale o que cita o trecho exato da
// conversa (não inventa resposta nem fato); área só das cadastradas; urgência só soma (nunca tira).
const INTENCOES_IA = ['relato', 'resposta', 'duvida', 'preco', 'opiniao', 'humano', 'agendar', 'documento', 'parar', 'cumprimento', 'outro'];
export async function iaEntender(texto, e, cfg, ia) {
  if (!ia || String(texto || '').trim().length < 4 || SAUDACAO_SO.test(texto)) return null;
  const area = cfg.areas.find((a) => a.id === e.area);
  const areas = area ? [area] : cfg.areas;
  const perguntas = areas.flatMap((a) => a.perguntas.filter((p) => !e.respostas[`${a.id}.${p.id}`]).map((p) => `${a.id}.${p.id}: ${p.texto}`));
  const historico = (e.historico || []).slice(-8).map((h) => `${h.de === 'contato' ? 'Pessoa' : 'Atendimento'}: ${h.texto}`).join('\n');
  const r = await ia({
    sistema: 'Você lê mensagens de WhatsApp de quem procurou um escritório de advocacia e anota, com cuidado, o que a pessoa disse. '
      + 'Responda SOMENTE com um JSON válido, sem nada antes ou depois, neste formato:\n'
      + '{"area": "id da área ou null", "respostas": {"id da pergunta": {"valor": "resposta curta", "trecho": "palavras exatas da pessoa"}}, '
      + '"fatos": [{"fato": "fato importante em poucas palavras", "trecho": "palavras exatas da pessoa"}], '
      + `"intencao": "${INTENCOES_IA.join('|')}", "urgente": false, "emocao": "neutra|triste|preocupada|irritada|com medo"}\n`
      + 'Regras: use só o que a pessoa escreveu. Uma pergunta conta como respondida também quando a resposta está implícita '
      + '(ex.: "me demitiu" responde que a pessoa já saiu da empresa; "nem carteira eu tinha" responde que não tinha carteira assinada), '
      + 'mas o "trecho" precisa ser copiado exatamente da fala da pessoa. Não invente nada. Fatos: o que importa para o caso (gravidez, doença, '
      + 'falta de pagamento, agressão, datas, provas que a pessoa tem). urgente = violência, ameaça, prisão, ou audiência ou prazo nos próximos dias.',
    usuario: `Áreas do escritório:\n${cfg.areas.map((a) => `${a.id}: ${a.nome}`).join('\n')}\n\nPerguntas ainda sem resposta:\n${perguntas.join('\n') || '(nenhuma)'}\n\n`
      + `${historico ? `Conversa até aqui:\n${historico}\n\n` : ''}Mensagem nova da pessoa:\n${texto}`,
  });
  return validarLeituraIa(r, texto, e, cfg);
}

export function validarLeituraIa(bruto, texto, e, cfg) {
  const s = String(bruto || '');
  const ini = s.indexOf('{');
  const fim = s.lastIndexOf('}');
  if (ini < 0 || fim <= ini) return null;
  let j;
  try { j = JSON.parse(s.slice(ini, fim + 1)); } catch { return null; }
  if (!j || typeof j !== 'object') return null;
  // o trecho tem que estar na fala da pessoa (mensagem nova ou anteriores)
  const fala = ` ${plano([texto, ...(e.historico || []).filter((h) => h.de === 'contato').map((h) => h.texto)].join(' \n '))} `;
  const citado = (tr) => { const p = plano(tr); return p.length >= 2 && fala.includes(` ${p} `); };
  const out = { area: null, respostas: {}, fatos: [], intencao: null, urgente: false, emocao: null };
  const areaJa = cfg.areas.find((a) => a.id === e.area);
  if (!areaJa && typeof j.area === 'string') out.area = cfg.areas.find((a) => a.id === j.area.trim().toLowerCase())?.id || null;
  const area = areaJa || cfg.areas.find((a) => a.id === out.area);
  if (area && j.respostas && typeof j.respostas === 'object') {
    for (const [k, v] of Object.entries(j.respostas)) {
      const id = k.includes('.') ? k.split('.').slice(1).join('.') : k;
      if (!area.perguntas.some((p) => p.id === id)) continue;
      const valor = txt(v?.valor, 200);
      if (!valor || !citado(v?.trecho) || PRECO.test(valor)) continue;
      out.respostas[`${area.id}.${id}`] = { valor, trecho: txt(v.trecho, 200), origem: 'ia' };
    }
  }
  for (const f of Array.isArray(j.fatos) ? j.fatos.slice(0, 6) : []) {
    const fato = txt(f?.fato, 120);
    // o fato precisa ser do que a pessoa falou: as palavras dele aparecem na conversa (não vale citar uma palavra solta e escrever outra coisa)
    const doFato = palavrasDe(fato, 4);
    const ecoa = doFato.length && doFato.filter((w) => fala.includes(w.slice(0, 5))).length / doFato.length >= 0.5;
    if (fato && ecoa && citado(f?.trecho) && !PRECO.test(fato) && !OPINIAO.test(fato)) out.fatos.push({ fato, trecho: txt(f.trecho, 200) });
  }
  if (INTENCOES_IA.includes(j.intencao)) out.intencao = j.intencao;
  out.urgente = j.urgente === true;
  if (typeof j.emocao === 'string') out.emocao = txt(j.emocao, 30);
  return out;
}

// ================================================================ 4. escrever (roteiro)
const FALAS = {
  acolhedor: {
    curto: ['Certo, anotei.', 'Anotado.', 'Entendi.', 'Perfeito.', 'Tá certo, anotei aqui.'],
    longo: ['Entendi, obrigado por me contar.', 'Obrigado por explicar direitinho.', 'Certo, isso ajuda bastante.'],
    primeiroRelato: ['Poxa, que situação chata. Obrigado por me contar.', 'Entendi, sinto muito pela dor de cabeça.', 'Que chato isso, sinto muito.'],
    triste: ['Imagino que não esteja sendo fácil.', 'Sinto muito que você esteja passando por isso.'],
    abertura: ['Que bom que você procurou a gente! Me conta o que está acontecendo? Pode escrever do seu jeito, sem pressa.',
      'Claro, vou te ajudar. Me conta o que está acontecendo?'],
    anuncio: ['Que bom que o nosso anúncio chegou até você! Me conta o que está acontecendo?'],
    abrir: ['Me conta o que aconteceu? Pode escrever do seu jeito.', 'Como posso te ajudar? Me conta o que está acontecendo.'],
    pedirNome: ['Com quem eu falo?', 'Como posso te chamar?'],
    prazer: ['Prazer, {n}!', 'Muito prazer, {n}!'],
    juntar: ['', '', 'E ', 'Me conta: '],
    fimPerguntas: ['Obrigado, com isso a equipe já entende bem o seu caso.', 'Perfeito, já tenho o principal.'],
  },
  formal: {
    curto: ['Certo.', 'Compreendo.', 'Anotado.'],
    longo: ['Compreendo, obrigado pelo relato.', 'Entendido, obrigado pelas informações.'],
    primeiroRelato: ['Compreendo, lamento pelo transtorno.', 'Entendo, obrigado por relatar.'],
    triste: ['Compreendo, lamento pela situação.'],
    abertura: ['Será um prazer ajudar. Poderia me contar o que aconteceu?'],
    anuncio: ['Que bom que conheceu o escritório pelo nosso anúncio. Poderia me contar o que aconteceu?'],
    abrir: ['Poderia me contar o que aconteceu?', 'Em que posso ajudar? Pode me relatar a situação.'],
    pedirNome: ['Com quem tenho o prazer de falar?', 'Poderia me dizer o seu nome?'],
    prazer: ['Muito prazer, {n}.'],
    juntar: ['', 'Além disso: '],
    fimPerguntas: ['Agradeço pelas informações; com isso a equipe terá uma boa visão do caso.'],
  },
};
// fato novo → frase de acolhimento (a mais importante primeiro; combinações valem mais que fatos soltos)
const COMBOS = [
  { fatos: ['demissao', 'gravidez'], acolhedor: ['Sinto muito. Ser demitida durante a gravidez é muito sério, e foi muito bom você ter procurado a gente.', 'Poxa, sinto muito. Ser mandada embora grávida é muito sério, e você fez bem em procurar a gente.'],
    formal: ['Lamento muito. A dispensa durante a gestação é uma situação séria, e fez bem em nos procurar.'] },
  { fatos: ['demissao', 'assedio'], acolhedor: ['Sinto muito por tudo isso. Passar por humilhação no trabalho e ainda perder o emprego é muito pesado.'], formal: ['Lamento muito. Sofrer humilhações no trabalho e ainda perder o emprego é muito difícil.'] },
  { fatos: ['demissao', 'sem_carteira'], acolhedor: ['Sinto muito pela demissão. E entendi que você trabalhava sem carteira assinada, já anotei.'], formal: ['Lamento pela demissão. Anotei que não havia registro em carteira.'] },
];
const ACOLHER = {
  demissao: { acolhedor: ['Sinto muito pela demissão.', 'Poxa, sinto muito que tenham te mandado embora.'], formal: ['Lamento pela demissão.'] },
  gravidez: { acolhedor: ['Anotei aqui sobre a gravidez, isso é importante.'], formal: ['Anotei a informação sobre a gestação.'] },
  sem_carteira: { acolhedor: ['Entendi, então você trabalhava sem carteira assinada. Já anotei aqui.', 'Certo, sem carteira assinada. Deixei anotado.'], formal: ['Compreendo, sem registro em carteira. Anotado.'] },
  sem_pagamento: { acolhedor: ['Ficar sem receber o que é seu é muito difícil, sinto muito.'], formal: ['Compreendo, a falta de pagamento é uma situação difícil.'] },
  acidente: { acolhedor: ['Sinto muito pelo acidente, espero que você esteja se recuperando bem.'], formal: ['Lamento pelo acidente.'] },
  assedio: { acolhedor: ['Sinto muito que você tenha passado por isso. Ninguém merece ser tratado assim.'], formal: ['Lamento que tenha passado por essa situação.'] },
  doenca: { acolhedor: ['Sinto muito pela sua saúde, espero que você esteja se cuidando.'], formal: ['Lamento pela questão de saúde.'] },
  negado: { acolhedor: ['Imagino a frustração de ter o pedido negado.'], formal: ['Compreendo a frustração com a negativa.'] },
  negativado: { acolhedor: ['Ter o nome negativado é muito desgastante, sinto muito.'], formal: ['Compreendo, a negativação é desgastante.'] },
  golpe: { acolhedor: ['Sinto muito, cair num golpe é muito ruim.'], formal: ['Lamento pelo ocorrido.'] },
  falecimento: { acolhedor: ['Meus sentimentos pela sua perda.'], formal: ['Meus sentimentos.'] },
};
function acolher(novos, cfg, semente) {
  const tom = cfg.tom === 'formal' ? 'formal' : 'acolhedor';
  const resto = new Set(novos);
  const frases = [];
  for (const c of COMBOS) if (c.fatos.every((f) => resto.has(f))) { frases.push(escolher(c[tom], semente)); c.fatos.forEach((f) => resto.delete(f)); }
  const inicio = (x) => plano(x).split(' ').slice(0, 2).join(' ');
  for (const f of FATOS) {
    if (!resto.has(f.id) || !ACOLHER[f.id] || frases.length >= 2) continue;
    const frase = escolher(ACOLHER[f.id][tom], semente);
    // duas frases de pesar seguidas soam falsas: a segunda só entra se não começar igual nem for outro pesar
    if (frases.length && (inicio(frase) === inicio(frases[0]) || /^(sinto|poxa|lamento|meus sentimentos)/i.test(frase))) continue;
    frases.push(frase);
  }
  return frases.join(' ');
}

const T = {
  preco: ['Sobre valores, quem conversa com você é o advogado, na reunião. Por aqui eu não consigo falar de preço, tá?', 'Os valores são combinados direto com o advogado, na conversa com a equipe. Por aqui eu não passo preço.'],
  opiniao: ['Quem consegue avaliar o seu caso e dizer o que dá pra fazer é o advogado, na conversa com a equipe. Eu deixo tudo anotado pra ele chegar já por dentro.', 'Essa avaliação quem faz é o advogado, com calma, na reunião. Eu organizo tudo pra ele.'],
  humano: ['Claro! Já avisei a equipe, e alguém continua a conversa com você por aqui assim que possível.', 'Pode deixar, já chamei alguém da equipe pra falar com você por aqui.'],
  // sem orientar a ligar para nenhum número: a equipe decide (decisão do escritório)
  grave: ['Sinto muito que você tenha passado por isso{, n}. Já avisei a equipe agora mesmo e deixei marcado como urgente. Alguém vai falar com você por aqui o quanto antes, tá?'],
  urgente: ['Entendi que é urgente{, n}. Já avisei a equipe agora mesmo e deixei marcado como prioridade. Alguém fala com você por aqui o quanto antes.'],
  cliente: ['Claro! Vou chamar a equipe que acompanha o seu processo pra te dar notícia por aqui, tá?', 'Pode deixar, já avisei a equipe que cuida do seu processo. Alguém te responde por aqui.'],
  parar: 'Tudo bem, paro por aqui. Se quiser retomar, é só mandar uma mensagem.',
  semHorario: 'No momento não achei um horário livre na agenda, mas já avisei a equipe, que vai combinar o melhor horário com você por aqui.',
  foraDasAreas: 'Certo! Passei a sua mensagem pra equipe, que continua a conversa com você por aqui.',
};
const MODALIDADE = { online: 'por vídeo (o link chega por aqui antes da reunião)', presencial: 'no escritório', telefone: 'por telefone, neste número' };
const comNome = (s, nome) => s.replace('{, n}', nome ? `, ${nome}` : '');

// ================================================================ horários
const fusoMin = -180; // horário de Brasília
const local = (d) => new Date(d.getTime() + fusoMin * 60000);
const doLocal = (ano, mes, dia, h, m) => new Date(Date.UTC(ano, mes, dia, h, m) - fusoMin * 60000);
const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const p2 = (n) => String(n).padStart(2, '0');
export const descreverHorario = (iso, agora = new Date()) => {
  const l = local(new Date(iso));
  const h = local(agora);
  const rel = Math.round((Date.UTC(l.getUTCFullYear(), l.getUTCMonth(), l.getUTCDate()) - Date.UTC(h.getUTCFullYear(), h.getUTCMonth(), h.getUTCDate())) / 86400000);
  return `${rel === 0 ? "hoje, " : rel === 1 ? "amanhã, " : ""}${DIAS[l.getUTCDay()]}, ${p2(l.getUTCDate())}/${p2(l.getUTCMonth() + 1)}, às ${p2(l.getUTCHours())}:${p2(l.getUTCMinutes())}`;
};
// 'hoje (10/12) às 9h', 'amanhã (11/12) às 14h', 'segunda (14/12) às 10h'
const horarioCurto = (iso, agora = new Date()) => {
  const l = local(new Date(iso));
  const h = local(agora);
  const rel = Math.round((Date.UTC(l.getUTCFullYear(), l.getUTCMonth(), l.getUTCDate()) - Date.UTC(h.getUTCFullYear(), h.getUTCMonth(), h.getUTCDate())) / 86400000);
  const m = l.getUTCMinutes();
  const dia = rel === 0 ? 'hoje' : rel === 1 ? 'amanhã' : DIAS[l.getUTCDay()];
  return `${dia} (${p2(l.getUTCDate())}/${p2(l.getUTCMonth() + 1)}) às ${l.getUTCHours()}h${m ? p2(m) : ''}`;
};
const soHora = (iso) => { const l = local(new Date(iso)); const m = l.getUTCMinutes(); return `${l.getUTCHours()}h${m ? p2(m) : ''}`; };

/** Próximos horários livres: dias e janela da configuração, sem bater com compromisso já marcado (ocupados). */
export function proximosHorarios(cfg, ocupados, agora = new Date(), quantos = cfg.agenda.opcoes) {
  const g = cfg.agenda;
  const [hi, mi] = g.inicio.split(':').map(Number);
  const [hf, mf] = g.fim.split(':').map(Number);
  const dur = g.duracao_min * 60000;
  const minimo = agora.getTime() + g.antecedencia_horas * 3600000;
  const ocup = ocupados.map((o) => [new Date(o.inicio).getTime(), new Date(o.inicio).getTime() + (o.duracao_min || g.duracao_min) * 60000]);
  const out = [];
  const hoje = local(agora);
  for (let d = 0; d < 21 && out.length < quantos; d++) {
    const dia = new Date(Date.UTC(hoje.getUTCFullYear(), hoje.getUTCMonth(), hoje.getUTCDate() + d));
    if (!g.dias.includes(dia.getUTCDay())) continue;
    let doDia = 0; // no máximo 2 opções por dia: espalha pela semana
    for (let t = doLocal(dia.getUTCFullYear(), dia.getUTCMonth(), dia.getUTCDate(), hi, mi).getTime(),
      fim = doLocal(dia.getUTCFullYear(), dia.getUTCMonth(), dia.getUTCDate(), hf, mf).getTime(); t + dur <= fim && out.length < quantos && doDia < 2; t += dur) {
      if (t < minimo) continue;
      if (ocup.some(([a, b]) => t < b && t + dur > a)) continue;
      out.push(new Date(t).toISOString());
      doDia++;
      t += dur * 3; // a segunda opção do dia fica umas horas depois
    }
  }
  return out;
}
function oferecerHorarios(opcoes, cfg, semente, agora) {
  const l = listaEmProsa(opcoes.map((x) => horarioCurto(x, agora)));
  return cfg.tom === 'formal'
    ? `Posso agendar uma conversa com a equipe. Tenho disponível ${l}. Qual horário fica melhor para você?`
    : escolher([`Posso já deixar marcada uma conversa com a equipe. Tenho ${l}. Qual fica melhor pra você?`, `Vamos marcar uma conversa com a equipe? Tenho ${l}. Algum desses funciona?`], semente);
}
// "quinta às 9", "hoje", "amanhã de manhã", "dia 11", "às 14h", "2 da tarde", "o primeiro", "2": o que a pessoa pediu.
// Devolve { escolha } (o horário), { nenhum } (nenhum serve), { candidatos } (mais de um combina: "quinta" com dois
// horários na quinta), { fora } (pediu um dia/hora que não está nas opções) ou {} (não deu para saber).
export function lerPedidoDeHorario(t, opcoes, agora = new Date()) {
  const s = semAcento(t).trim().replace(/\s+/g, ' ');
  if (!s || !opcoes.length) return {};
  const n = s.match(/^(\d)$/);
  if (n && Number(n[1]) === 0) return { nenhum: true };
  if (n && Number(n[1]) <= opcoes.length) return { escolha: opcoes[Number(n[1]) - 1] };
  if (/(nenhum|nao (posso|da|consigo|vai dar)|outro (dia|horario)|nao serve|nao funciona)/.test(s)) return { nenhum: true };
  if (/(qualquer (um|uma|horario|dia)|tanto faz|o que (tiver|for) melhor|pode escolher|o mais cedo|o primeiro que tiver)/.test(s)) return { escolha: opcoes[0] };
  const hojeL = local(agora);
  const diaRel = (l) => Math.round((Date.UTC(l.getUTCFullYear(), l.getUTCMonth(), l.getUTCDate()) - Date.UTC(hojeL.getUTCFullYear(), hojeL.getUTCMonth(), hojeL.getUTCDate())) / 86400000);
  const info = opcoes.map((o) => {
    const l = local(new Date(o));
    return { o, dia: semAcento(DIAS[l.getUTCDay()]), d: l.getUTCDate(), m: l.getUTCMonth() + 1, h: l.getUTCHours(), min: l.getUTCMinutes(), rel: diaRel(l) };
  });
  // dia pedido
  const falaDia = (x) => new RegExp(`\\b${x.dia}\\b`).test(s) || new RegExp(`\\bdia 0?${x.d}\\b|\\b0?${x.d}/0?${x.m}\\b`).test(s)
    || (x.rel === 0 && /\bhoje\b/.test(s)) || (x.rel === 1 && /\bamanha\b/.test(s) && !/depois de amanha/.test(s)) || (x.rel === 2 && /depois de amanha/.test(s));
  const pediuDia = /\b(hoje|amanha|domingo|segunda|terca|quarta|quinta|sexta|sabado|dia \d{1,2})\b|\b\d{1,2}\/\d{1,2}\b/.test(s);
  // hora pedida: "às 9", "9h", "9:30", "9 horas", "2 da tarde", "meio-dia" (não confunde com "dia 10" nem "10/12")
  const horas = [];
  if (/meio.dia/.test(s)) horas.push(12);
  for (const m of s.matchAll(/(?<!dia )(?<![\d/])(\d{1,2})(?::(\d{2}))?\s*(h|hs|hrs|horas)?(?![\d/])/g)) {
    let h = Number(m[1]);
    if (h > 23) continue;
    if (!m[2] && !m[3] && !new RegExp(`\\b(as|a|pelas|umas)\\s+${m[1]}\\b`).test(s)) continue; // número solto não é hora
    if (h < 12 && /(da tarde|de tarde|da noite)/.test(s) && h + 12 <= 23) h += 12;
    horas.push(h);
  }
  const periodo = /\bmanha\b/.test(s) ? 'manha' : /\btarde\b/.test(s) && !horas.length ? 'tarde' : null;
  if (!pediuDia && !horas.length && !periodo) {
    // "o primeiro", "a segunda opção", "o último"
    const k = ['primeir', 'segund', 'terceir', 'quart', 'quint'].findIndex((o) => new RegExp(`\\b${o}[oa]?\\b(?!-feira)`).test(s));
    if (k >= 0 && opcoes[k]) return { escolha: opcoes[k] };
    if (/\bultim[oa]\b/.test(s)) return { escolha: opcoes.at(-1) };
    return {};
  }
  const c = info.filter((x) => (!pediuDia || falaDia(x)) && (!horas.length || horas.includes(x.h)) && (!periodo || (periodo === 'manha' ? x.h < 12 : x.h >= 12)));
  if (c.length === 1) return { escolha: c[0].o };
  if (c.length > 1) return { candidatos: c.map((x) => x.o) };
  return { fora: true };
}
/** Compatível: ISO do horário, 'nenhum' ou null. */
export function horarioEscolhido(t, opcoes, agora = new Date()) {
  const r = lerPedidoDeHorario(t, opcoes, agora);
  return r.nenhum ? 'nenhum' : r.escolha || null;
}
const QUER_AGENDAR = /(marcar|agendar|horario|amanha|segunda|terca|quarta|quinta|sexta|sabado|pode ser|\d{1,2}\s*h\b)/;
const TERMINOU_DOCS = /^(ok+|okay|pronto|terminei|acabei|enviei|mandei|ja (enviei|mandei|foi)|so isso|e isso|era isso|fim|depois|mais tarde|nao tenho( agora| aqui)?|nenhum|nao|pode seguir|segue|vamos|ta bom|blz|beleza)\b/;

// ================================================================ estado
const ESTADO_VAZIO = () => ({ etapa: 'inicio', area: null, nome: null, pergunta: null, respostas: {}, fatos: [], fatosIa: [], relatos: [], sinais: [],
  opcoes: [], pedidos: [], recebidos: [], historico: [], tentativasArea: 0 });
export function estadoInicial(salvo) {
  const e = { ...ESTADO_VAZIO(), ...(salvo || {}) };
  for (const k of ['fatos', 'fatosIa', 'relatos', 'sinais', 'opcoes', 'pedidos', 'recebidos', 'historico']) if (!Array.isArray(e[k])) e[k] = [];
  if (!e.respostas || typeof e.respostas !== 'object' || Array.isArray(e.respostas)) e.respostas = {};
  return e;
}
const perguntasDaArea = (e, cfg) => {
  const a = cfg.areas.find((x) => x.id === e.area);
  return a ? a.perguntas.filter((p) => DETECTORES[`${a.id}.${p.id}`]?.se?.(e) !== false) : [];
};
const chaveDe = (e, p) => `${e.area}.${p.id}`;
function proximaPergunta(e, cfg) {
  return perguntasDaArea(e, cfg).find((p) => !e.respostas[chaveDe(e, p)]) || null;
}
// texto da pergunta: a padrão pode se ajustar ao que já se sabe ("Quando foi a demissão?")
function textoDaPergunta(e, cfg, p) {
  const padrao = AREAS_PADRAO.find((a) => a.id === e.area)?.perguntas.find((x) => x.id === p.id);
  const variante = padrao && padrao.texto === p.texto ? DETECTORES[chaveDe(e, p)]?.texto?.(e) : null;
  return variante || p.texto;
}

// ================================================================ 3. o motor
/**
 * Um passo da conversa. estado: ver ESTADO_VAZIO. ctx: { cfg, escritorio, nomeContato?, midia?,
 * horarios: async (area) => iso[], ia?: async ({sistema, usuario}) => texto }.
 * Devolve { estado, mensagens: string[], acoes: { equipe?: {motivo, urgente}, reuniao?: {inicio, area}, funil?, area?, resumo?, nome? }, leitura }.
 */
export async function passo(estado0, texto, ctx) {
  const e = estadoInicial(structuredClone(estado0 || {}));
  const t = String(texto || '').trim();
  if (t) e.historico.push({ de: 'contato', texto: t.slice(0, 600) });
  const r = await conduzir(e, t, ctx);
  const msg = r.mensagens.filter(Boolean).join(' ').trim();
  r.mensagens = msg ? [msg] : [];
  if (msg) r.estado.historico.push({ de: 'assistente', texto: msg.slice(0, 600) });
  r.estado.historico = r.estado.historico.slice(-12);
  return r;
}

async function conduzir(e, t, ctx) {
  const { cfg } = ctx;
  const usarIa = !!(cfg.usar_ia && ctx.ia);
  const msgs = [];
  const acoes = {};
  const perguntaAntes = e.pergunta;
  const f = FALAS[cfg.tom] || FALAS.acolhedor;
  const semente = e.historico.length * 7 + hashTexto(t);
  const sinal = (s) => { if (!e.sinais.includes(s)) e.sinais.push(s); };
  const midia = ['imagem', 'documento', 'video', 'audio'].includes(ctx.midia) ? ctx.midia : null;
  if (midia) e.recebidos.push(midia);
  const nome = () => e.nome || nomeDoPerfil(ctx.nomeContato);
  const fim = (extra = {}) => ({ estado: e, mensagens: msgs, acoes, leitura, ...extra });
  const paraEquipe = (motivo, urgente, mensagem) => {
    e.etapa = 'equipe';
    acoes.equipe = { motivo, urgente: !!urgente };
    acoes.funil = 'equipe';
    if (mensagem) msgs.push(mensagem);
    return fim();
  };

  // depois da reunião marcada ou com a equipe: quieto (a equipe responde); arquivo que chega ainda conta
  if (e.etapa === 'concluida' || e.etapa === 'equipe') {
    return { estado: e, mensagens: [], acoes: { equipe: { motivo: e.etapa === 'concluida' ? 'mensagem depois da reunião marcada' : 'conversa com a equipe', urgente: false } }, leitura: null };
  }

  // ---- 1-2. ler e entender (regras + IA)
  const leitura = lerMensagem(midia && /^\(mensagem sem texto/.test(t) ? '' : t, e, cfg);
  const ia = usarIa ? await iaEntender(t, e, cfg, ctx.ia).catch(() => null) : null;
  if (ia) {
    if (!leitura.area && ia.area) leitura.area = ia.area;
    for (const [k, v] of Object.entries(ia.respostas)) if (!leitura.respostas[k]) leitura.respostas[k] = v;
    if (ia.urgente && !leitura.urgente) { leitura.urgente = true; leitura.urgenteIa = true; }
    // a IA só muda a intenção quando as regras não acharam nada específico
    if (['relato', 'abertura'].includes(leitura.intencao) && ['humano', 'preco', 'opiniao', 'agendar', 'duvida'].includes(ia.intencao)) leitura.intencao = ia.intencao;
    leitura.fatosIa = ia.fatos;
    leitura.emocao = ia.emocao;
  }

  // a resposta à pergunta do nome ("Sou a Joana", "Joana", "me chamo Carla Mendes")
  let acabouDeDizerONome = false;
  if (e.etapa !== 'inicio' && e.sinais.includes('pediu_nome') && !e.nome && !e.sinais.includes('nome_tentado')) {
    sinal('nome_tentado');
    const n = extrairNome(t);
    if (n) { e.nome = n; acoes.nome = n; acabouDeDizerONome = true; }
  }

  // ---- aplicar o que foi entendido ao estado
  const novosFatos = leitura.fatos.filter((x) => !e.fatos.includes(x));
  e.fatos.push(...novosFatos);
  for (const x of leitura.fatosIa || []) if (!e.fatosIa.some((y) => plano(y.fato) === plano(x.fato))) e.fatosIa.push(x);
  if (leitura.temProva) sinal('tem_prova');
  for (const x of leitura.frios) sinal(`frio:${x}`);
  for (const x of leitura.quentes) sinal(`quente:${x}`);
  if (leitura.area && !e.area) { e.area = leitura.area; acoes.area = e.area; }
  const novasRespostas = [];
  for (const [k, v] of Object.entries(leitura.respostas)) {
    if (!e.respostas[k] && k.startsWith(`${e.area}.`)) { e.respostas[k] = v; novasRespostas.push(k); }
  }
  // resposta direta à pergunta que fizemos (quando a mensagem não respondeu outra coisa)
  const conteudo = t && !['parar', 'humano', 'preco', 'opiniao', 'duvida', 'cumprimento', 'vazio'].includes(leitura.intencao);
  if (e.pergunta && conteudo && e.area && !e.respostas[`${e.area}.${e.pergunta}`]) {
    const p = perguntasDaArea(e, cfg).find((x) => x.id === e.pergunta);
    const det = p && DETECTORES[chaveDe(e, p)];
    const n = semAcento(t);
    if (p && det?.simNao && (SIM.test(n) || NAO.test(n))) {
      e.respostas[chaveDe(e, p)] = { codigo: NAO.test(n) ? 'nao' : 'sim', valor: det.simNao[NAO.test(n) ? 1 : 0], origem: 'resposta' };
      novasRespostas.push(chaveDe(e, p));
    } else if (p && !novasRespostas.length && !SO_CONCORDA.test(n) && !(ehPerguntaRelato(p) && t.length < 8)) {
      e.respostas[chaveDe(e, p)] = { valor: t.slice(0, 1000), origem: 'resposta' };
      novasRespostas.push(chaveDe(e, p));
    }
  }
  const soONome = acabouDeDizerONome && !novosFatos.length && !novasRespostas.length && !leitura.area;
  const ehRelato = conteudo && !soONome && leitura.intencao !== 'abertura' && (t.length > 12 || novosFatos.length || novasRespostas.length) && !SO_CONCORDA.test(semAcento(t));
  if (ehRelato && t.length > 12) e.relatos.push(t.slice(0, 1500));
  // "me conta mais": o relato já tem corpo
  const relatoTotal = e.relatos.join(' ').length;
  for (const p of perguntasDaArea(e, cfg)) {
    const k = chaveDe(e, p);
    if (!e.respostas[k] && ehPerguntaRelato(p) && (relatoTotal >= 90 || e.fatos.length + e.fatosIa.length >= 3)) { e.respostas[k] = { valor: 'Contou no relato', origem: 'relato' }; }
  }
  if (e.area) {
    const a = cfg.areas.find((x) => x.id === e.area);
    for (const q of a?.quentes || []) if (semAcento(e.relatos.join(' ')).includes(semAcento(q))) sinal(`quente:${q}`);
  }

  // ---- 3. decidir
  const primeira = e.etapa === 'inicio';
  if (primeira) {
    e.etapa = 'conversa';
    acoes.funil = 'triagem';
    // responde no mesmo tom do cumprimento ("boa tarde" → "Boa tarde") e chama pelo nome do perfil
    const cumprimento = maiuscula(t.match(/^(bom dia|boa tarde|boa noite)/i)?.[1]?.toLowerCase() || '');
    msgs.push(cfg.apresentacao.replace(/\{nome\}/g, cfg.nome).replace(/\{escritorio\}/g, ctx.escritorio || 'escritório').replace(/\{contato\}/g, nome() || '')
      .replace(/^(Oi|Olá|Ola|Bom dia|Boa tarde|Boa noite)(!|,)\s/i, (m, s) => `${cumprimento || s}${nome() ? `, ${nome()}` : ''}! `).replace(/\s,/g, ','));
  }

  if (leitura.intencao === 'parar') { e.etapa = 'equipe'; acoes.equipe = { motivo: 'pediu para parar', urgente: false }; msgs.push(T.parar); return fim(); }
  if (leitura.urgente) {
    return paraEquipe(leitura.grave ? 'agressão ou ameaça relatada' : 'sinal de urgência na mensagem', true, comNome(escolher(leitura.grave ? T.grave : T.urgente, semente), primeira ? '' : nome()));
  }
  if (leitura.intencao === 'humano') return paraEquipe('pediu para falar com a equipe', false, escolher(T.humano, semente));
  if (leitura.intencao === 'cliente') return paraEquipe('disse que já é cliente (quer notícia do processo)', false, escolher(T.cliente, semente));

  if (acabouDeDizerONome) msgs.push(escolher(f.prazer, semente).replace('{n}', e.nome));
  const pedirNome = (prefixo = '') => { sinal('pediu_nome'); msgs.push(`${prefixo}${prefixo ? minuscula(escolher(f.pedirNome, semente)) : escolher(f.pedirNome, semente)}`); return fim(); };
  const precisaNome = () => !nome() && !e.sinais.includes('pediu_nome');

  // preço, opinião e dúvida: responde e a conversa continua de onde estava
  let desviou = false;
  if (leitura.intencao === 'preco') { msgs.push(escolher(T.preco, semente)); desviou = true; }
  else if (leitura.intencao === 'opiniao') { msgs.push(escolher(T.opiniao, semente)); desviou = true; }
  else if (leitura.intencao === 'duvida') {
    const info = perguntaDeInfo(t, cfg) || (usarIa && /\?\s*$/.test(t) ? { resposta: await iaInfo(t, cfg, ctx.ia).catch(() => null) } : null);
    if (info?.resposta) { msgs.push(info.resposta); desviou = true; }
  }

  // ---- etapas finais (documentos e horários)
  if (e.etapa === 'documentos') return etapaDocumentos();
  if (e.etapa === 'agendar') return etapaAgendar();

  // ---- conversa: área, perguntas
  const so = (leitura.intencao === 'cumprimento' || leitura.intencao === 'abertura' || !t) && !novosFatos.length && !novasRespostas.length;
  if ((so || soONome) && !e.relatos.length) {
    if (precisaNome()) return pedirNome();
    msgs.push(leitura.intencao === 'abertura' ? escolher(/an[uú]ncio|propaganda/i.test(t) ? f.anuncio : f.abertura, semente) : escolher(f.abrir, semente));
    return escrever();
  }
  if (soONome) return continuar();
  if (desviou && !ehRelato) return continuar();

  // acolhe o que a pessoa trouxe agora
  const ack = acolher(novosFatos, cfg, semente)
    || (ehRelato && TRISTE.test(t) ? escolher(f.triste, semente) : '')
    || (ehRelato && e.relatos.length === 1 && !novasRespostas.length ? escolher(f.primeiroRelato, semente) : '')
    || (ehRelato && !acabouDeDizerONome ? escolher(t.length > 60 ? f.longo : f.curto, semente) : '');
  if (ack) msgs.push(ack);
  return continuar();

  // segue para o próximo passo: nome, área, próxima pergunta ou documentos
  function continuar() {
    if (!e.area) {
      if (!e.relatos.length) { msgs.push(escolher(f.abrir, semente)); return escrever(); }
      if (precisaNome()) return pedirNome('Antes de seguir: ');
      e.tentativasArea++;
      if (e.tentativasArea > 2) return paraEquipe('não deu para identificar o assunto', false, T.foraDasAreas);
      const prosa = listaEmProsa(cfg.areas.map((a) => a.nome.replace(/\s*\(.*\)\s*/, '').toLowerCase()));
      const outro = /(^|\s)outr[oa]( assunto| coisa| [aá]rea)?\s*[.!]?$|nenhum(a)? dess[ea]s|n[aã]o [eé] (nenhum|nada disso)/i.test(t);
      if (outro) return paraEquipe('assunto fora das áreas cadastradas', false, T.foraDasAreas);
      msgs.push(cfg.tom === 'formal' ? `Para direcionar corretamente: o assunto é sobre ${prosa}?` : `Pra eu te direcionar certinho: é sobre ${prosa}? Ou é outro assunto?`);
      return escrever();
    }
    if (precisaNome()) return pedirNome(msgs.length ? 'Antes de seguir: ' : '');
    const p = proximaPergunta(e, cfg);
    if (!p) return concluirPerguntas();
    e.pergunta = p.id;
    const pergunta = textoDaPergunta(e, cfg, p);
    const junta = !msgs.length || acabouDeDizerONome ? '' : p.id === perguntaAntes ? 'E ' : escolher(f.juntar, semente);
    msgs.push(junta === 'E ' ? `E ${minuscula(pergunta)}` : junta ? `${junta}${minuscula(pergunta)}` : pergunta);
    return escrever(pergunta);
  }

  // ---- 4. escrever: com a IA, ela escreve a partir do que entendeu (conferida); senão fica o roteiro
  async function escrever(perguntaObrigatoria = null) {
    if (!(usarIa && cfg.ia_escreve !== false)) return fim();
    const roteiro = msgs.filter(Boolean).join(' ');
    const novo = await iaEscrever({ roteiro, pergunta: perguntaObrigatoria, texto: t, e, cfg, ctx, novosFatos, novasRespostas, nome: nome() }).catch(() => null);
    if (novo) { msgs.length = 0; msgs.push(novo); return fim({ escritaPor: 'ia' }); }
    return fim();
  }

  async function concluirPerguntas() {
    acoes.funil = 'qualificado';
    const area = cfg.areas.find((a) => a.id === e.area);
    const extras = e.fatos.map((x) => DOCS_DO_FATO[x]).filter(Boolean);
    let pedidos = [...extras, ...(area?.documentos || [])].slice(0, 6);
    if (pedidos.length && usarIa) pedidos = (await iaDocumentos(area, e, ctx.ia).catch(() => null)) || pedidos;
    acoes.resumo = resumoDaTriagem(e, cfg);
    const obrigado = escolher(f.fimPerguntas, semente);
    if (!pedidos.length) return irParaHorarios(`${obrigado} `);
    e.pedidos = pedidos; e.etapa = 'documentos'; e.pergunta = null;
    msgs.push(`${obrigado} Se você tiver algum destes documentos à mão, pode mandar foto ou PDF por aqui mesmo, ajuda a equipe a chegar na conversa já por dentro:\n${pedidos.map((x) => `• ${x}`).join('\n')}\nNão precisa ter tudo. Quando terminar, é só me avisar. Se não tiver agora, pode me dizer que leva depois.`);
    return fim();
  }

  async function irParaHorarios(prefixo) {
    const area = cfg.areas.find((a) => a.id === e.area);
    const opcoes = await ctx.horarios(area);
    if (!opcoes.length) return paraEquipe('sem horário livre na agenda', false, `${prefixo}${T.semHorario}`);
    e.opcoes = opcoes; e.etapa = 'agendar';
    msgs.push(`${prefixo}${oferecerHorarios(opcoes, cfg, semente, ctx.agora)}`);
    return fim();
  }

  function etapaDocumentos() {
    const n = semAcento(t);
    if (midia) {
      const q = e.recebidos.length;
      msgs.push(escolher([`Recebi ${ROTULO_ARQUIVO[midia]}, obrigado! (${q} ${q === 1 ? 'arquivo' : 'arquivos'} até agora) Pode mandar mais, ou me avisa quando terminar.`,
        `Chegou ${ROTULO_ARQUIVO[midia]} aqui (${q} ${q === 1 ? 'arquivo' : 'arquivos'} até agora). Se tiver mais, pode mandar. Quando acabar, é só me avisar.`], semente));
      if (t && !/^\(mensagem sem texto/.test(t)) e.relatos.push(`Legenda do arquivo: ${t.slice(0, 500)}`);
      return fim();
    }
    if (desviou) { msgs.push('Quando terminar de mandar os documentos, é só me avisar que eu sigo.'); return fim(); }
    if (TERMINOU_DOCS.test(n) || SEM_PROVA.test(n) || QUER_AGENDAR.test(n)) {
      acoes.resumo = resumoDaTriagem(e, cfg);
      const q = e.recebidos.length;
      return irParaHorarios(q ? `Obrigado! Recebi ${q} ${q === 1 ? 'arquivo' : 'arquivos'}, já ficam com a equipe. ` : 'Sem problema, você pode levar na reunião. ');
    }
    e.relatos.push(`Sobre os documentos: ${t.slice(0, 1000)}`);
    msgs.push('Anotei aqui. Quando terminar de mandar, é só me avisar que eu sigo.');
    return fim();
  }

  function etapaAgendar() {
    if (midia && !t) { msgs.push(`Recebi ${ROTULO_ARQUIVO[midia]}, obrigado! Qual desses horários fica melhor: ${listaEmProsa(e.opcoes.map((x) => horarioCurto(x, ctx.agora)))}?`); return fim(); }
    // primeiro entre os que sobraram da última resposta ("quinta" → 9h ou 11h), depois entre todos
    const foco = Array.isArray(e.opcoesFoco) && e.opcoesFoco.length ? e.opcoesFoco : null;
    let pedido = lerPedidoDeHorario(t, foco || e.opcoes, ctx.agora);
    if (foco && !pedido.escolha && !pedido.nenhum) { const geral = lerPedidoDeHorario(t, e.opcoes, ctx.agora); if (geral.escolha || geral.candidatos || geral.nenhum) pedido = geral; }
    if (pedido.nenhum) return paraEquipe('nenhum horário serviu', false, 'Sem problema! Avisei a equipe, que vai combinar outro horário com você por aqui.');
    const escolha = pedido.escolha;
    if (!escolha) {
      const lista = (l) => listaEmProsa(l.map((x) => horarioCurto(x, ctx.agora)));
      if (pedido.candidatos) {
        e.opcoesFoco = pedido.candidatos;
        const mesmoDia = new Set(pedido.candidatos.map((x) => horarioCurto(x, ctx.agora).split(' às ')[0])).size === 1;
        const dia = horarioCurto(pedido.candidatos[0], ctx.agora).split(' (')[0];
        msgs.push(mesmoDia
          ? `${maiuscula(dia === 'hoje' || dia === 'amanhã' ? dia : `na ${dia}`)} eu tenho ${pedido.candidatos.map((x) => `às ${soHora(x)}`).join(", ").replace(/, ([^,]*)$/, " e $1")}. Qual fica melhor?`
          : `Tenho ${lista(pedido.candidatos)}. Qual deles?`);
      } else if (pedido.fora) {
        msgs.push(`Nesse horário eu não tenho livre. Tenho ${lista(e.opcoes)}. Algum desses serve? Se nenhum der, me fala que a equipe combina outro com você.`);
      } else {
        if (!desviou) msgs.push(cfg.tom === 'formal' ? 'Desculpe, não identifiquei o horário.' : 'Desculpa, não entendi qual horário.');
        msgs.push(`Qual desses fica melhor: ${lista(foco || e.opcoes)}?`);
      }
      return fim();
    }
    e.opcoesFoco = [];
    acoes.reuniao = { inicio: escolha, area: e.area };
    acoes.funil = 'reuniao';
    e.etapa = 'concluida';
    const g = cfg.agenda;
    const n = nome();
    msgs.push(`Prontinho${n ? `, ${n}` : ''}! Ficou marcada a sua conversa com a equipe para ${descreverHorario(escolha, ctx.agora)}, ${MODALIDADE[g.modalidade]}${g.modalidade === 'presencial' && (g.local || cfg.info.endereco) ? ` (${g.local || cfg.info.endereco})` : ''}.${cfg.info.documentos ? ` Se puder, tenha em mãos: ${cfg.info.documentos}.` : ''} Se precisar remarcar, é só me avisar por aqui.`.replace(/\.\./g, '.'));
    acoes.resumo = resumoDaTriagem(e, cfg);
    return fim();
  }
}

// ================================================================ IA: informação, documentos e escrita
async function iaInfo(texto, cfg, ia) {
  const base = [cfg.info.endereco && `Endereço: ${cfg.info.endereco}`, cfg.info.horario && `Horário: ${cfg.info.horario}`, cfg.info.areas && `Áreas de atuação: ${cfg.info.areas}`,
    cfg.info.documentos && `Documentos: ${cfg.info.documentos}`, cfg.info.site && `Site: ${cfg.info.site}`, ...(cfg.info.outras || []).map((o) => `${o.pergunta} ${o.resposta}`)].filter(Boolean).join('\n');
  if (!base) return null;
  const r = await ia({ sistema: `Você responde perguntas de informação sobre um escritório de advocacia usando SOMENTE o cadastro abaixo. Se o cadastro não responde, escreva exatamente: NAO_SEI. Nunca fale de preço, valores, honorários ou formas de pagamento. Nunca opine sobre casos ou direitos. No máximo 3 frases, sem emojis, sem asteriscos.\n\nCadastro:\n${base}`, usuario: texto });
  const s = String(r || '').trim();
  if (!s || /NAO_SEI/i.test(s) || s.length > 500 || PRECO.test(s) || OPINIAO.test(s) || /R\$|\*\*|#/.test(s)) return null;
  if (!(s.match(/\d[\d:.,/-]*\d|\d/g) || []).every((n) => base.includes(n))) return null;
  return s;
}

async function iaDocumentos(area, e, ia) {
  if (!area) return null;
  const sabemos = [...e.fatos.map((f) => fatoPorId(f)?.rotulo), ...e.fatosIa.map((f) => f.fato)].filter(Boolean);
  const r = await ia({
    sistema: 'Você ajuda a equipe de um escritório de advocacia a pedir documentos e provas a quem procurou o escritório. '
      + 'A partir da lista-base e do que a pessoa contou, devolva de 3 a 6 itens, um por linha, sem numeração: documentos ou provas que a pessoa provavelmente tem e que ajudam a entender o caso '
      + '(adapte a lista-base ao caso e acrescente o que o relato sugere, como exames, prints, testemunhas ou laudos). Nada de preço, opinião sobre o caso, chances ou explicação. Só os itens.',
    usuario: `Área: ${area.nome}\nLista-base:\n${(area.documentos || []).map((d) => `- ${d}`).join('\n')}\n\nO que a pessoa contou:\n${sabemos.map((s) => `- ${s}`).join('\n')}\n${e.relatos.slice(-4).join('\n')}`,
  });
  const itens = String(r || '').split('\n').map((l) => l.replace(/^\s*([-*•]|\d+[.)])\s*/, '').replace(/\*\*/g, '').trim())
    .filter((l) => l.length >= 3 && l.length <= 140 && !PRECO.test(l) && !OPINIAO.test(l) && !/R\$/.test(l));
  return itens.length >= 2 ? itens.slice(0, 6) : null;
}

// A IA escreve a mensagem do turno a partir do que foi entendido. Conferências (senão vai o roteiro):
//   tamanho; a pergunta que precisa ser feita continua lá; não repete pergunta já respondida; não fala de preço nem
//   opina; nenhum número que não estava na conversa; sem emoji, asterisco, lista nem frase de robô; não orienta a
//   ligar para número nenhum.
export async function iaEscrever({ roteiro, pergunta, texto, e, cfg, ctx, novosFatos, novasRespostas, nome }) {
  if (!ctx.ia || !roteiro) return null;
  const area = cfg.areas.find((a) => a.id === e.area);
  const respondidas = (area?.perguntas || []).filter((p) => e.respostas[`${area.id}.${p.id}`]);
  const historico = e.historico.slice(-9, -1).map((h) => `${h.de === 'contato' ? 'Pessoa' : 'Você'}: ${h.texto}`).join('\n');
  const entendeu = [
    ...novosFatos.map((f) => fatoPorId(f)?.rotulo),
    ...(e.fatosIa || []).filter((f) => plano(texto).includes(plano(f.trecho))).map((f) => f.fato),
    ...novasRespostas.map((k) => { const p = area?.perguntas.find((x) => `${area.id}.${x.id}` === k); return p ? `${p.texto} → ${e.respostas[k].valor}` : null; }),
  ].filter(Boolean);
  const r = await ctx.ia({
    sistema: `Você é ${cfg.nome}, uma pessoa de verdade do atendimento do ${ctx.escritorio || 'escritório'}, conversando pelo WhatsApp com alguém que procurou o escritório. `
      + `Seu jeito: ${cfg.tom === 'formal' ? 'educado e formal' : 'caloroso, próximo e simples'}. Escreva a PRÓXIMA mensagem para essa pessoa.\n`
      + 'Antes de escrever, leia a mensagem nova e entenda o que ela traz. Então: (1) mostre que entendeu, retomando o ponto principal com as palavras da pessoa, sem repetir tudo; '
      + '(2) se for algo difícil, mostre cuidado de forma breve e sincera; (3) faça o que está em "O que fazer agora".\n'
      + 'Proibido: falar de preço, valores ou honorários; opinar sobre o caso, dizer se a pessoa tem direito ou falar de chances; prometer resultado; '
      + 'orientar a ligar para qualquer número; perguntar algo que já está em "O que já sabemos"; inventar informação; emojis, asteriscos, listas ou títulos; '
      + 'frases de robô ("como posso ajudar hoje", "espero ter ajudado"). No máximo 3 frases curtas e no máximo uma pergunta. Devolva só a mensagem.',
    usuario: `${nome ? `Nome da pessoa: ${nome}` : 'Ainda não sabemos o nome da pessoa.'}\n`
      + `${historico ? `Conversa até aqui:\n${historico}\n` : ''}`
      + `Mensagem nova da pessoa: ${texto || '(sem texto)'}\n`
      + `${entendeu.length ? `O que você entendeu dela agora: ${entendeu.join('; ')}\n` : ''}`
      + `O que já sabemos: ${respondidas.map((p) => `${p.texto} → ${e.respostas[`${area.id}.${p.id}`].valor}`).join('; ') || 'nada ainda'}${e.fatos.length ? `; fatos: ${e.fatos.map((f) => fatoPorId(f)?.rotulo).join(', ')}` : ''}\n`
      + `O que fazer agora: ${pergunta ? `terminar com esta pergunta, do seu jeito: "${pergunta}"` : 'o mesmo que a mensagem de referência'}\n`
      + `Mensagem de referência (reescreva do seu jeito, mantendo o conteúdo): ${roteiro}`,
  });
  return conferirEscrita(r, { roteiro, pergunta, texto, e, area, nome, escritorio: ctx.escritorio, cfg });
}

export function conferirEscrita(bruto, { roteiro, pergunta, texto, e, area, nome, escritorio, cfg }) {
  const s = String(bruto || '').trim().replace(/^["“]|["”]$/g, '').replace(/\n{2,}/g, '\n').trim();
  if (!s || s.length > Math.max(420, roteiro.length * 1.8)) return null;
  if ((s.match(/\?/g) || []).length > 1) return null;
  if (/\?/.test(roteiro) && !/\?/.test(s)) return null;
  if (!PRECO.test(roteiro) && (PRECO.test(s) || /R\$/.test(s))) return null;
  if (OPINIAO.test(s) && !OPINIAO.test(roteiro)) return null;
  if (/\b(ligue|liga pr[ao]|disque|190|180|192)\b/i.test(s) && !/\b(ligue|190|180|192)\b/i.test(roteiro)) return null;
  if (/\*\*|^#|^\s*[-•]\s|[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/mu.test(s) || /espero ter ajudado|como (um|uma) (ia|modelo|assistente virtual)|como posso (te )?ajudar hoje/i.test(s)) return null;
  const base = `${roteiro} ${texto || ''} ${nome || ''} ${escritorio || ''} ${cfg?.nome || ''} ${(e.historico || []).map((h) => h.texto).join(' ')}`;
  if (!(s.match(/\d[\d:.,/-]*\d|\d/g) || []).every((n) => base.includes(n))) return null;
  // a pergunta obrigatória continua lá (palavras de conteúdo dela aparecem)
  if (pergunta) {
    const chave = palavrasDe(pergunta);
    const sp = plano(s);
    if (chave.length && chave.filter((p) => sp.includes(p.slice(0, 5))).length / chave.length < 0.4) return null;
  }
  // não pergunta de novo o que já foi respondido
  const perguntaFeita = s.split(/(?<=[.!?])\s+/).filter((x) => x.includes('?')).join(' ');
  if (perguntaFeita && area) {
    for (const p of area.perguntas) {
      if (!e.respostas[`${area.id}.${p.id}`] || (pergunta && p.texto === pergunta)) continue;
      const chave = palavrasDe(p.texto);
      const pf = plano(perguntaFeita);
      if (chave.length >= 2 && chave.filter((w) => pf.includes(w.slice(0, 5))).length / chave.length >= 0.6) return null;
    }
  }
  return s;
}

// ================================================================ resumo e temperatura (só para a equipe)
const ROTULO_ARQUIVO = { imagem: 'a foto', documento: 'o arquivo', video: 'o vídeo', audio: 'o áudio' };
const NOME_ARQUIVO = { imagem: 'foto(s)', documento: 'documento(s)', video: 'vídeo(s)', audio: 'áudio(s)' };

export function resumoDaTriagem(e0, cfg) {
  const e = estadoInicial(e0);
  const a = cfg.areas.find((x) => x.id === e.area);
  const contar = (l) => Object.entries(l.reduce((m, x) => ({ ...m, [x]: (m[x] || 0) + 1 }), {})).map(([k, n]) => `${n} ${NOME_ARQUIVO[k] || k}`).join(', ');
  const respostas = (a?.perguntas || []).filter((p) => e.respostas[`${a.id}.${p.id}`]).map((p) => `${p.texto}\n→ ${e.respostas[`${a.id}.${p.id}`].valor}`);
  const fatos = [...e.fatos.map((f) => fatoPorId(f)?.rotulo), ...e.fatosIa.map((f) => f.fato)].filter(Boolean);
  return [`Área: ${a?.nome || 'não identificada'}`, fatos.length ? `Pontos importantes: ${[...new Set(fatos)].join('; ')}` : null, ...respostas,
    e.relatos.length ? `O que a pessoa escreveu:\n${e.relatos.map((r) => `“${r}”`).join('\n')}` : null,
    e.pedidos?.length ? `Documentos pedidos:\n${e.pedidos.map((p) => `• ${p}`).join('\n')}` : null,
    e.recebidos?.length ? `Arquivos recebidos pelo WhatsApp: ${contar(e.recebidos)}` : null,
  ].filter(Boolean).join('\n\n').slice(0, 8000);
}

/**
 * Temperatura do contato, só para a equipe priorizar (o contato nunca vê): soma de sinais com o motivo de cada um.
 * Quente (6 ou mais): tende a fechar logo. Morno (3 a 5). Frio (até 2). extra: { reuniao, urgente, motivoEquipe }.
 */
export function temperatura(e0, cfg, extra = {}) {
  const e = estadoInicial(e0);
  const motivos = [];
  const somar = (pontos, motivo) => motivos.push({ pontos, motivo });
  const a = cfg.areas.find((x) => x.id === e.area);
  const total = a?.perguntas.length || 0;
  const respondidas = (a?.perguntas || []).filter((p) => e.respostas[`${a.id}.${p.id}`]).length;
  if (extra.reuniao || e.etapa === 'concluida') somar(3, 'Reunião marcada');
  if (a && respondidas >= total) somar(2, 'Respondeu toda a triagem');
  else if (respondidas > 0) somar(1, 'Respondeu parte da triagem');
  const arquivos = e.recebidos.length;
  if (arquivos) somar(Math.min(3, arquivos), `Enviou ${arquivos} ${arquivos === 1 ? 'arquivo' : 'arquivos'}`);
  if (e.sinais.includes('tem_prova')) somar(2, 'Disse que tem provas');
  const quentes = [...new Set([...e.fatos.filter((f) => fatoPorId(f)?.quente).map((f) => fatoPorId(f).rotulo.toLowerCase()),
    ...e.sinais.filter((s) => s.startsWith('quente:')).map((s) => s.slice(7))])];
  if (quentes.length) somar(Math.min(3, quentes.length), `Pontos fortes: ${quentes.slice(0, 4).join(', ')}`);
  if (extra.urgente) somar(3, 'Urgente');
  for (const s of e.sinais.filter((x) => x.startsWith('frio:'))) {
    const regra = FRIOS.find(([, rot]) => `frio:${rot}` === s);
    if (regra) somar(regra[2], regra[1]);
  }
  if (extra.motivoEquipe === 'nenhum horário serviu') somar(-1, 'Nenhum horário serviu');
  if (extra.motivoEquipe === 'pediu para parar') somar(-3, 'Pediu para parar');
  if (extra.motivoEquipe === 'assunto fora das áreas cadastradas') somar(-1, 'Assunto fora das áreas do escritório');
  const soma = motivos.reduce((s, m) => s + m.pontos, 0);
  return { temperatura: soma >= 6 ? 'quente' : soma >= 3 ? 'morno' : 'frio', pontos: soma, motivos };
}

// ================================================================ IA do escritório, com sigilo
/**
 * Gerador de texto do escritório para o assistente: usa a IA escolhida em Configurações › WhatsApp › IA. Provedor na
 * nuvem recebe o texto com os dados pessoais trocados por marcadores (e o nome do contato também); a resposta volta
 * com os dados no lugar. Devolve null se não há IA utilizável.
 */
export async function iaDoAssistente({ nomes = [], fetchFn } = {}) {
  const { lerIa, gerarTexto, PROVEDORES } = await import('./ia.js');
  const cfgIa = await lerIa();
  if (cfgIa.provedor === 'nenhum') return null;
  const nuvem = !!PROVEDORES[cfgIa.provedor]?.nuvem;
  return async ({ sistema, usuario }) => {
    if (!nuvem) return gerarTexto({ sistema, usuario }, { cfg: cfgIa, ...(fetchFn ? { fetchFn } : {}) });
    const mapa = novoMapa();
    const ocultos = { nomes: nomes.filter((n) => n && n.length >= 3) };
    const r = await gerarTexto({ sistema: `${ocultar(sistema, mapa, ocultos)}\n\n${AVISO_MARCADORES}`, usuario: ocultar(usuario, mapa, ocultos) }, { cfg: cfgIa, ...(fetchFn ? { fetchFn } : {}) });
    return r ? revelar(r, mapa) : null;
  };
}

// ================================================================ gravar e enviar (WhatsApp)
async function ocupadosDe(responsavelId) {
  return linhas(`SELECT inicio FROM compromissos WHERE situacao IN ('agendado', 'confirmado', 'remarcar')
    AND inicio > now() - interval '1 day' AND inicio < now() + interval '30 days' AND ($1::int IS NULL OR responsavel_id = $1 OR responsavel_id IS NULL)`, [responsavelId]);
}
export async function horariosParaArea(cfg, area, agora = new Date()) {
  return proximosHorarios(cfg, await ocupadosDe(area?.responsavel_id ?? null), agora);
}

/**
 * Atende a mensagem de quem não é cliente. Devolve null se o assistente está desligado (o atendimento segue o caminho
 * de sempre: mensagem fixa e lead no Radar). Roda dentro de comConta. responder(texto) envia e grava a mensagem;
 * paraEquipe(conversaId, assumir) põe a conversa na fila da equipe.
 */
export async function atenderNovoContato(conv, texto, { responder, paraEquipe, escritorio, ia = null, midia = null, agora = new Date() }) {
  const cfg = await lerConfigTriagem();
  if (!cfg.ativo) return null;
  let tr = await linha('SELECT * FROM triagens WHERE conversa_id = $1 ORDER BY id DESC LIMIT 1', [conv.id]);
  // terminou há mais de 30 dias: uma conversa nova é uma triagem nova
  if (tr && ['concluida', 'equipe'].includes(tr.etapa) && tr.concluida_em && Date.now() - new Date(tr.concluida_em).getTime() > 30 * 86400000) tr = null;
  if (!tr) tr = await linha('INSERT INTO triagens (conversa_id, lead_id) VALUES ($1, $2) RETURNING *', [conv.id, conv.lead_id || null]);

  const r = await passo(tr.estado, texto, { cfg, escritorio, midia, agora, nomeContato: conv.nome, ia: cfg.usar_ia ? ia : null, horarios: (area) => horariosParaArea(cfg, area, agora) });
  const area = cfg.areas.find((a) => a.id === r.estado.area);
  let compromissoId = tr.compromisso_id;
  const urgente = tr.urgente || !!r.acoes.equipe?.urgente;
  const motivoEquipe = r.acoes.equipe?.motivo || tr.motivo_equipe || null;
  await transacao(async () => {
    const temConteudo = Object.keys(r.estado.respostas).length || r.estado.relatos.length || r.estado.recebidos.length;
    const resumo = temConteudo ? resumoDaTriagem(r.estado, cfg) : null;
    if (r.acoes.reuniao) {
      const lead = conv.lead_id ? await linha('SELECT nome FROM leads WHERE id = $1', [conv.lead_id]) : null;
      const c = await linha(`INSERT INTO compromissos (tipo, titulo, lead_id, responsavel_id, inicio, modalidade, local, observacoes)
        VALUES ('atendimento', $1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [`Reunião inicial: ${r.estado.nome || lead?.nome || conv.nome || 'novo contato'}${area ? ` (${area.nome})` : ''}`, conv.lead_id || null, area?.responsavel_id ?? null,
        r.acoes.reuniao.inicio, cfg.agenda.modalidade, cfg.agenda.modalidade === 'presencial' ? (cfg.agenda.local || cfg.info.endereco || null) : null, resumo]);
      compromissoId = c.id;
    } else if (compromissoId && midia && resumo) {
      await query('UPDATE compromissos SET observacoes = $2, atualizado_em = now() WHERE id = $1', [compromissoId, resumo]);
    }
    const terminou = ['concluida', 'equipe'].includes(r.estado.etapa);
    await query(`UPDATE triagens SET etapa = $2, area = $3, estado = $4, compromisso_id = $5, urgente = urgente OR $6,
      motivo_equipe = COALESCE($7, motivo_equipe), atualizado_em = now(), concluida_em = CASE WHEN $8 THEN COALESCE(concluida_em, now()) ELSE NULL END WHERE id = $1`,
    [tr.id, r.estado.etapa, r.estado.area, JSON.stringify(r.estado), compromissoId, !!r.acoes.equipe?.urgente, r.acoes.equipe?.motivo || null, terminou]);
    if (conv.lead_id) {
      const temp = temperatura(r.estado, cfg, { reuniao: !!compromissoId, urgente, motivoEquipe });
      await query(`UPDATE leads SET funil = CASE WHEN funil IN ('cliente', 'perdido') THEN funil ELSE COALESCE($2, funil) END,
        area = COALESCE($3, area), resumo = COALESCE($4, resumo), urgente = urgente OR $5, responsavel_id = COALESCE(responsavel_id, $6),
        temperatura = $7, temperatura_motivos = $8, documentos_recebidos = $9, nome = COALESCE($10, nome) WHERE id = $1`,
      [conv.lead_id, r.acoes.funil || null, area?.nome || null, r.acoes.resumo || resumo, !!r.acoes.equipe?.urgente, area?.responsavel_id ?? null,
        temp.temperatura, JSON.stringify(temp.motivos), r.estado.recebidos.length, r.acoes.nome || null]);
    }
  });
  // a conversa fica com o assistente (fora das filas da equipe) até ele passar para a equipe ou marcar a reunião
  await query('UPDATE wa_conversas SET com_assistente = $2 WHERE id = $1', [conv.id, !['concluida', 'equipe'].includes(r.estado.etapa)]);
  if (r.acoes.equipe) await paraEquipe(conv.id, r.estado.etapa === 'equipe');
  const enviadas = [];
  for (const m of r.mensagens) enviadas.push(await responder(m));
  return { acao: r.acoes.reuniao ? 'reuniao' : r.acoes.equipe ? 'equipe' : 'triagem', etapa: r.estado.etapa, compromisso_id: r.acoes.reuniao ? compromissoId : null, resposta: enviadas.at(-1) || null };
}

// Base de conhecimento do "cérebro" do Rito: o que cada tipo de ato do processo significa.
//
//   cliente → explicação em linguagem do dia a dia (vai no aviso de WhatsApp ao cliente). Sem prazo, valor nem opinião:
//             o cliente sabe O QUE aconteceu e QUE o escritório está cuidando; detalhe e estratégia são do advogado.
//   equipe  → o fundamento na lei de cada ato (para a análise do processo na tela da equipe), por ramo:
//             civel (CPC), juizado (Lei 9.099/1995; o CPC no que ela não trata) e trabalho (CLT, com o CPC subsidiário,
//             art. 769 da CLT e art. 15 do CPC). Ramo sem referência própria para um ato usa a do cível.
//             As referências são abertas no índice de legislação (npm run legislacao) quando ele está instalado;
//             sem o índice, ficam a sigla e o artigo para conferir no Planalto.
//
// Os tipos são os de src/movimentos.js (classificar): transito, sentenca, acordao, decisao, citacao, intimacao,
// despacho, audiencia, decurso, baixa. Texto revisado para não afirmar prazo: o prazo depende da intimação e do caso.

export const CONHECIMENTO = {
  citacao: {
    cliente: {
      o_que_e: 'a outra parte foi chamada oficialmente para participar do processo (citação)',
      proximo: 'Agora ela pode apresentar a defesa dela. O processo segue a partir daí.',
    },
    equipe: {
      resumo: 'Citação: a parte ré passa a integrar a relação processual; corre o prazo de resposta.',
      civel: [['CPC', '238'], ['CPC', '231'], ['CPC', '335']],
      trabalho: [['CLT', '841'], ['CLT', '847']],
      juizado: [['Lei 9.099/1995', '18'], ['Lei 9.099/1995', '20']],
    },
  },
  audiencia: {
    cliente: {
      o_que_e: 'foi marcada uma audiência no processo',
      proximo: 'O escritório vai confirmar com você a data, o horário e como se preparar.',
      precisa_fazer: true,
    },
    equipe: {
      resumo: 'Audiência designada: conferir data, modalidade e se exige presença da parte; preparar testemunhas e documentos.',
      civel: [['CPC', '334'], ['CPC', '358']],
      trabalho: [['CLT', '843'], ['CLT', '844'], ['CLT', '845']],
      juizado: [['Lei 9.099/1995', '21'], ['Lei 9.099/1995', '27'], ['Lei 9.099/1995', '51']],
    },
  },
  decisao: {
    cliente: {
      o_que_e: 'o juiz tomou uma decisão durante o processo (ainda não é a decisão final)',
      proximo: 'O seu advogado está analisando o que foi decidido e os próximos passos.',
    },
    equipe: {
      resumo: 'Decisão interlocutória: verificar se cabe recurso imediato (rol do art. 1.015 do CPC) ou cumprimento.',
      civel: [['CPC', '203'], ['CPC', '1015'], ['CPC', '300']],
      trabalho: [['CLT', '893'], ['CPC', '203']],
    },
  },
  sentenca: {
    cliente: {
      o_que_e: 'o juiz deu a sentença, que é a decisão final desta fase do processo',
      proximo: 'O seu advogado está analisando a sentença e vai conversar com você sobre o que ela significa e os próximos passos.',
      precisa_fazer: true,
    },
    equipe: {
      resumo: 'Sentença: conferir dispositivo, verbas e sucumbência; avaliar embargos de declaração e recurso.',
      civel: [['CPC', '203'], ['CPC', '489'], ['CPC', '1009'], ['CPC', '1022']],
      trabalho: [['CLT', '832'], ['CLT', '895'], ['CLT', '897-A']],
      juizado: [['Lei 9.099/1995', '38'], ['Lei 9.099/1995', '41'], ['Lei 9.099/1995', '42'], ['Lei 9.099/1995', '48']],
    },
  },
  acordao: {
    cliente: {
      o_que_e: 'o tribunal julgou o recurso do processo (acórdão)',
      proximo: 'O seu advogado está analisando a decisão do tribunal e vai falar com você sobre os próximos passos.',
      precisa_fazer: true,
    },
    equipe: {
      resumo: 'Acórdão: conferir o resultado do recurso; avaliar embargos e recursos aos tribunais superiores.',
      civel: [['CPC', '204'], ['CPC', '1022'], ['CPC', '1029']],
      trabalho: [['CLT', '896'], ['CLT', '897-A']],
      juizado: [['Lei 9.099/1995', '46'], ['Lei 9.099/1995', '48']],
    },
  },
  transito: {
    cliente: {
      o_que_e: 'a decisão do processo ficou definitiva: não cabe mais recurso (trânsito em julgado)',
      proximo: 'O escritório vai cuidar do que vem depois, como o cumprimento do que foi decidido, e avisa você.',
    },
    equipe: {
      resumo: 'Trânsito em julgado: coisa julgada; avaliar cumprimento de sentença/execução ou arquivamento.',
      civel: [['CPC', '502'], ['CPC', '513'], ['CPC', '523']],
      trabalho: [['CLT', '876'], ['CLT', '880']],
      juizado: [['CPC', '502'], ['Lei 9.099/1995', '52']],
    },
  },
  baixa: {
    cliente: {
      o_que_e: 'o processo foi arquivado no tribunal',
      proximo: 'Se houver algo pendente, o escritório avisa você.',
    },
    equipe: {
      resumo: 'Baixa/arquivamento: conferir se há valores a levantar, custas ou providência antes de encerrar o caso.',
      civel: [['CPC', '924'], ['CPC', '925']],
      trabalho: [['CPC', '924']],
    },
  },
  despacho: {
    cliente: {
      o_que_e: 'o juiz deu um despacho, que é um andamento simples do processo',
      proximo: 'O processo segue normalmente.',
    },
    equipe: { resumo: 'Despacho de mero expediente: em regra sem recurso; conferir se determina providência.', civel: [['CPC', '203'], ['CPC', '1001']], trabalho: [['CPC', '203']] },
  },
  intimacao: {
    cliente: {
      o_que_e: 'as partes foram comunicadas oficialmente de um ato do processo (intimação)',
      proximo: 'O seu advogado acompanha o que foi comunicado.',
    },
    equipe: { resumo: 'Intimação/publicação: confirmar o teor e se abre prazo.', civel: [['CPC', '269'], ['CPC', '272'], ['CPC', '224']], trabalho: [['CLT', '774'], ['CLT', '775']] },
  },
  decurso: {
    cliente: { o_que_e: 'terminou um prazo do processo', proximo: 'O processo segue para a próxima etapa.' },
    equipe: { resumo: 'Decurso de prazo: conferir se a parte praticou o ato (preclusão).', civel: [['CPC', '223']], trabalho: [['CPC', '223']] },
  },
};

// tipos que viram aviso automático ao cliente (os demais são andamento miúdo e ficam só na consulta)
export const AVISAM_CLIENTE = new Set(['citacao', 'audiencia', 'decisao', 'sentenca', 'acordao', 'transito', 'baixa']);

// ramo pela Justiça do processo (segmento do DataJud) ou pelo tribunal
export function ramoDoProcesso(p) {
  const seg = String(p?.segmento || '').toLowerCase();
  if (seg.includes('trabalh') || /^(trt|tst)/i.test(String(p?.tribunal || ''))) return 'trabalho';
  // Juizado Especial (cível estadual ou federal): recurso inominado, embargos e execução da Lei 9.099/1995
  if (/juizado especial/i.test(String(p?.classe || ''))) return 'juizado';
  return 'civel';
}

// link oficial para conferir o artigo quando o índice local não está instalado
export const LINKS_OFICIAIS = {
  CPC: 'https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2015/lei/l13105.htm',
  CLT: 'https://www.planalto.gov.br/ccivil_03/decreto-lei/del5452.htm',
  CF: 'https://www.planalto.gov.br/ccivil_03/constituicao/constituicao.htm',
  'Lei 9.099/1995': 'https://www.planalto.gov.br/ccivil_03/leis/l9099.htm',
};

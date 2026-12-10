// "Cérebro" do processo: junta o que o Rito sabe do caso aberto (análise de src/analise.js: fase, linha do tempo,
// prazos, o que pede atenção), o que cada ato significa (src/cerebro-conhecimento.js), a lei de cada ato e os
// precedentes ligados aos assuntos do processo (índice de legislação e jurisprudência do Jurídico Open, quando
// instalado: npm run legislacao). Serve a dois públicos:
//
//   equipe  → GET /api/processos/:id/cerebro: contexto completo, com fundamentos e precedentes como PISTAS
//             (o advogado confere a vigência e a aplicação; nada disso vai ao cliente).
//   cliente → aviso automático no WhatsApp quando chega ato relevante (citação, audiência, decisão, sentença,
//             acórdão, trânsito, baixa): explica o que aconteceu em palavras simples, sem prazo, valor, opinião nem
//             estratégia. Só para cliente vinculado ao processo, que autorizou mensagens, com a consulta do processo
//             liberada e processo sem sigilo. Config da secretaria → atualizar_cliente: automatico | revisar | desligado.
import crypto from 'node:crypto';
import { comConta, linha, linhas, query } from './db.js';
import { analisarProcesso } from './analise.js';
import { classificar } from './movimentos.js';
import { CONHECIMENTO, AVISAM_CLIENTE, ramoDoProcesso, LINKS_OFICIAIS } from './cerebro-conhecimento.js';
import { ATALHOS } from './legislacao-consultas.js';
import { consultarLegislacaoSeHouver } from './legislacao.js';
import { lerIa, reescreverParaCliente } from './ia.js';

const CAMINHO_DA_SIGLA = Object.fromEntries(ATALHOS.map((a) => [a.sigla, a.caminho]));
const FUSO = () => process.env.APP_TIMEZONE || 'America/Sao_Paulo';
const diaLocal = (ts) => new Date(ts).toLocaleDateString('en-CA', { timeZone: FUSO() });
const dm = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const primeiroNome = (n) => String(n || '').trim().split(/\s+/)[0] || '';
const DIAS_NOVIDADE = 30;

// ---------- equipe: contexto do caso ----------

// fundamentos de um tipo de ato, no ramo do processo; com o índice, traz o texto do artigo
async function fundamentos(tipo, ramo) {
  const refs = CONHECIMENTO[tipo]?.equipe?.[ramo] || CONHECIMENTO[tipo]?.equipe?.civel || [];
  return Promise.all(refs.map(async ([sigla, art]) => {
    const caminho = CAMINHO_DA_SIGLA[sigla];
    const achado = caminho ? await consultarLegislacaoSeHouver('artigo', { caminho, numero: art }) : null;
    const trecho = achado?.ocorrencias?.[0]?.texto;
    return {
      referencia: `art. ${art} ${/^(lei|cf)/i.test(sigla) ? 'da' : 'do'} ${sigla}`, // "do CPC", "da Lei 9.099/1995", "da CF"
      texto: trecho ? String(trecho).replace(/\s+/g, ' ').slice(0, 600) : null,
      // o texto vem do acervo (pode ser a redação original): o link oficial fica sempre, para conferir a vigente
      fonte: LINKS_OFICIAIS[sigla] || null,
    };
  }));
}

// precedentes (súmulas, temas repetitivos/repercussão geral) que o índice acha pelos assuntos do processo
async function precedentes(assuntos, ramo) {
  const termos = assuntos.slice(0, 3);
  if (!termos.length) return [];
  const vistos = new Set();
  const out = [];
  for (const q of termos) {
    const r = await consultarLegislacaoSeHouver('buscar', { q, escopo: 'jurisprudencia', limite: 4, modo: 'todas' });
    for (const it of r?.resultados || r?.itens || []) {
      const chave = it.caminho || it.path || it.titulo;
      if (!chave || vistos.has(chave)) continue;
      // registro cru do acervo (sem enunciado nem tese) não ajuda o advogado
      if (/```|^registro original/i.test(String(it.enunciado || it.trecho || '').trim())) continue;
      // trabalhista: prioriza TST; demais: STF/STJ
      if (ramo === 'trabalho' && /\/stj\//.test(chave)) continue;
      if (ramo !== 'trabalho' && /\/tst\//.test(chave)) continue; // TST só orienta processo trabalhista
      vistos.add(chave);
      out.push({ assunto: q, titulo: it.titulo || it.referencia || chave, tribunal: it.tribunal || null, trecho: String(it.enunciado || it.trecho || it.texto || '').replace(/\s+/g, ' ').slice(0, 400), fonte: it.link || it.source_url || null });
      if (out.length >= 6) return out;
    }
  }
  return out;
}

export async function cerebroDoProcesso(processoId) {
  const a = await analisarProcesso(processoId);
  if (!a) return null;
  const pr = await linha('SELECT segmento, tribunal, classe FROM processos WHERE id = $1', [processoId]);
  const ramo = ramoDoProcesso(pr);
  // o que aconteceu de relevante (mais recente primeiro), cada um com o significado e a lei
  const relevantes = a.linha_do_tempo.filter((e) => e.relevante && e.tipo && CONHECIMENTO[e.tipo]).slice(0, 6);
  const tipos = [...new Set(relevantes.map((e) => e.tipo))];
  const porTipo = Object.fromEntries(await Promise.all(tipos.map(async (t) => [t, {
    significado: CONHECIMENTO[t].equipe.resumo,
    para_o_cliente: `${CONHECIMENTO[t].cliente.o_que_e}. ${CONHECIMENTO[t].cliente.proximo}`,
    fundamentos: await fundamentos(t, ramo),
  }])));
  const juris = await precedentes(a.processo.assuntos || [], ramo);
  const indice = juris.length || Object.values(porTipo).some((x) => x.fundamentos.some((f) => f.texto));

  // texto de contexto para a IA da análise (só fatos do banco + o significado de cada ato; nada inventado)
  const contexto = [
    `Processo ${a.processo.numero_cnj} (${String(a.processo.tribunal || '').toUpperCase()}${a.processo.classe ? `, ${a.processo.classe}` : ''}).`,
    `Fase: ${a.situacao.fase.rotulo}.${a.situacao.dias_sem_movimentacao !== null ? ` Última movimentação há ${a.situacao.dias_sem_movimentacao} dias.` : ''}`,
    a.processo.assuntos?.length ? `Assuntos: ${a.processo.assuntos.join('; ')}.` : '',
    relevantes.length ? `Atos relevantes:\n${relevantes.map((e) => `- ${dm(e.data)}: ${e.nome}${e.complementos?.length ? ` (${e.complementos.join('; ')})` : ''} → ${porTipo[e.tipo].significado}`).join('\n')}` : 'Sem atos relevantes registrados.',
    a.prazos.filter((z) => z.situacao === 'aberto').length ? `Prazos abertos: ${a.prazos.filter((z) => z.situacao === 'aberto').map((z) => `${z.descricao} até ${dm(String(z.vencimento).slice(0, 10))}`).join('; ')}.` : 'Sem prazo aberto cadastrado.',
    a.pede_atencao.length ? `Pede atenção: ${a.pede_atencao.slice(0, 5).map((e) => e.motivo).join('; ')}.` : '',
  ].filter(Boolean).join('\n');

  return {
    processo: a.processo,
    situacao: a.situacao,
    ramo,
    atos: relevantes.map((e) => ({ data: e.data, nome: e.nome, tipo: e.tipo, rotulo: e.rotulo, origem: e.origem, ...porTipo[e.tipo] })),
    pede_atencao: a.pede_atencao,
    prazos_abertos: a.prazos.filter((z) => z.situacao === 'aberto'),
    precedentes: juris,
    contexto_ia: contexto,
    indice_legislacao: indice ? 'usado' : 'não instalado ou sem resultado (rode npm run legislacao na API)',
    aviso: 'Fundamentos e precedentes são pistas automáticas pelo tipo de ato e pelos assuntos: confira vigência e aplicação antes de usar.',
  };
}

// ---------- cliente: aviso de novidade ----------

// texto-modelo do aviso (sem IA). eventos: [{ data: 'AAAA-MM-DD', tipo }] (mais recente primeiro)
export function textoAtualizacao({ nome, escritorio, numero_cnj, eventos }) {
  const linhasEv = eventos.slice(0, 3).map((e) => `• ${dm(e.data)}: ${CONHECIMENTO[e.tipo].cliente.o_que_e}.`);
  const proximo = CONHECIMENTO[eventos[0].tipo].cliente.proximo;
  return [
    `Olá${nome ? `, ${nome}` : ''}! Aqui é a secretaria do ${escritorio}. Tem novidade no seu processo ${numero_cnj}:`,
    '',
    ...linhasEv,
    '',
    proximo,
    '',
    'Se tiver dúvida, responda aqui. Para falar com um advogado, responda ATENDENTE.',
    '_Para não receber mais avisos, responda SAIR._',
  ].join('\n');
}

// quem recebe aviso deste processo agora (dentro de comConta): clientes vinculados, ativos, que autorizaram, com a
// consulta liberada; processo sem sigilo e não arquivado
export async function destinatariosDoProcesso(processoId, cfg) {
  if (cfg.consulta_processos === 'nenhum') return [];
  return linhas(`SELECT cl.id, cl.nome, cl.telefone FROM processo_clientes pc
      JOIN clientes cl ON cl.id = pc.cliente_id JOIN processos p ON p.id = pc.processo_id
    WHERE pc.processo_id = $1 AND cl.ativo AND cl.whatsapp_autorizado AND cl.telefone IS NOT NULL
      AND p.arquivado_em IS NULL AND COALESCE(p.nivel_sigilo, 0) = 0
      ${cfg.consulta_processos === 'alguns' ? 'AND pc.whatsapp_consulta' : ''}`, [processoId]);
}

// Chamado depois da sincronização com o DataJud, com os ids das movimentações novas. Põe na fila da secretaria um
// aviso por cliente (ou junta no aviso que ainda não saiu). Devolve quantos avisos criou/atualizou.
export async function avisarNovidades(contaId, processoId, movimentacaoIds, { jidDoTelefone, lerConfig, fetchFn } = {}) {
  if (!movimentacaoIds?.length) return 0;
  // Três passos para não prender uma conexão do banco enquanto a IA escreve (até 60 s por cliente):
  //   1) lê tudo (curto, dentro de comConta)   2) IA fora do banco   3) grava (curto, dentro de comConta)
  const plano = await comConta(contaId, async () => {
    const cfg = await lerConfig();
    const modo = cfg.atualizar_cliente?.modo || 'automatico';
    if (modo === 'desligado') return null;
    const movs = await linhas('SELECT id, data_hora, nome, complementos FROM movimentacoes WHERE processo_id = $1 AND id = ANY($2::int[]) ORDER BY data_hora DESC',
      [processoId, movimentacaoIds]);
    // só ato recente (o DataJud às vezes traz de uma vez atos antigos que faltavam: não é novidade para o cliente)
    const limite = diaLocal(Date.now() - DIAS_NOVIDADE * 86400000);
    const eventos = movs.map((m) => ({ id: m.id, data: diaLocal(m.data_hora), tipo: classificar(m).tipo }))
      .filter((e) => AVISAM_CLIENTE.has(e.tipo) && e.data >= limite);
    if (!eventos.length) return null;
    const p = await linha('SELECT numero_cnj FROM processos WHERE id = $1', [processoId]);
    const escritorio = (await linha('SELECT nome FROM contas WHERE id = $1', [contaId]))?.nome || 'escritório';
    const itens = [];
    for (const cl of await destinatariosDoProcesso(processoId, cfg)) {
      const jid = jidDoTelefone(cl.telefone);
      if (!jid) continue;
      // aviso que ainda não saiu recebe os atos novos junto: o cliente recebe uma mensagem só. No modo "revisar", só
      // junta em aviso que ainda espera revisão: um aviso já aprovado (pendente) não ganha texto novo sem ninguém ver.
      const aberto = await linha(`SELECT id, eventos, situacao FROM wa_fila WHERE tipo = 'atualizacao' AND processo_id = $1 AND cliente_id = $2
        AND situacao = ANY($3::text[]) ORDER BY id DESC LIMIT 1`, [processoId, cl.id, modo === 'revisar' ? ['revisao'] : ['pendente', 'revisao']]);
      const todos = [...eventos, ...(aberto?.eventos || [])].filter((e, i, arr) => arr.findIndex((x) => x.id === e.id) === i)
        .sort((x, y) => y.data.localeCompare(x.data));
      // se o aviso aberto sair enquanto a IA escreve, o aviso novo leva só os atos que ele ainda não tinha (texto-modelo:
      // não dá para chamar a IA de novo com a conexão do banco presa)
      const novos = aberto ? eventos.filter((e) => !(aberto.eventos || []).some((x) => x.id === e.id)) : null;
      const doCliente = (evs) => textoAtualizacao({ nome: primeiroNome(cl.nome), escritorio, numero_cnj: p.numero_cnj, eventos: evs });
      itens.push({ cl, jid, aberto, todos, modelo: doCliente(todos), novos, modeloNovos: novos?.length ? doCliente(novos) : null });
    }
    return { cfg, modo, itens, ia: cfg.atualizar_cliente?.ia === false ? null : await lerIa() };
  });
  if (!plano?.itens.length) return 0;

  // 2) a IA do escritório deixa o texto mais natural, fora do banco; se inventar algo, fica o modelo (respostaConfiavel)
  for (const it of plano.itens) {
    it.texto = !plano.ia ? it.modelo
      : (await reescreverParaCliente(it.modelo, { primeiroNome: primeiroNome(it.cl.nome), fetchFn, cfg: plano.ia }).catch(() => ({ texto: it.modelo }))).texto;
  }

  // 3) grava. O aviso aberto pode ter saído enquanto a IA escrevia: aí vira um aviso novo.
  return comConta(contaId, async () => {
    const situacao = plano.modo === 'revisar' ? 'revisao' : 'pendente';
    let n = 0;
    const chaveDe = (evs) => crypto.createHash('sha1').update(evs.map((e) => e.id).join(',')).digest('hex').slice(0, 16);
    for (const { cl, jid, aberto, todos, texto, novos, modeloNovos } of plano.itens) {
      // texto novo = aprovação anterior não vale mais (revisado_por limpo)
      const juntou = aberto ? await linha(`UPDATE wa_fila SET texto = $2, eventos = $3, chave = $4, jid = $5, revisado_por = NULL
        WHERE id = $1 AND situacao = $6 RETURNING id`, [aberto.id, texto, JSON.stringify(todos), chaveDe(todos), jid, aberto.situacao]) : null;
      if (!juntou) {
        // o aberto já saiu (ou mudou): o aviso novo não repete o que o cliente já recebeu
        const evs = aberto ? novos : todos;
        if (!evs?.length) continue;
        await query(`INSERT INTO wa_fila (tipo, cliente_id, processo_id, jid, texto, eventos, chave, situacao)
          VALUES ('atualizacao', $1, $2, $3, $4, $5, $6, $7) ON CONFLICT DO NOTHING`, [cl.id, processoId, jid, aberto ? modeloNovos : texto, JSON.stringify(evs), chaveDe(evs), situacao]);
      }
      n++;
    }
    return n;
  });
}

// Na hora de enviar: o cliente ainda pode receber aviso deste processo? (dentro de comConta)
// Devolve o cliente (com o telefone de AGORA) ou null. Quem envia confere o número: o cadastro pode ter mudado.
export async function avisoAindaVale(item, cfg) {
  const dest = await destinatariosDoProcesso(item.processo_id, cfg);
  return dest.find((d) => d.id === item.cliente_id) || null;
}

// ---------- análise com IA (equipe) ----------
export const SISTEMA_CEREBRO = [
  'Você ajuda um advogado brasileiro a entender o momento de um processo judicial. Receberá os fatos do processo, o significado',
  'de cada ato, os artigos de lei ligados a cada ato e precedentes achados pelos assuntos do processo.',
  'Escreva em português do Brasil, para o advogado, sem markdown, com estes títulos exatos:',
  'Momento do processo: até 4 linhas.',
  'O que exige ação: o ato e a data do ato (ou "nada identificado").',
  'Fundamentos: só os artigos listados nos fatos, dizendo a que ato se referem.',
  'Precedentes para conferir: só os listados, como pista (ou "nenhum achado").',
  'Regras obrigatórias: use SOMENTE o que foi recebido; não invente datas, números, prazos, valores, artigos, súmulas ou partes;',
  'não calcule prazo; não dê opinião sobre chances; se algo estiver ambíguo, escreva "ambíguo".',
].join('\n');

export async function cerebroComIa(c, { fetchFn } = {}) {
  const { gerarTexto, PROVEDORES } = await import('./ia.js');
  const { iaConfiavel } = await import('./analise.js');
  const cfg = await lerIa();
  if (!cfg || cfg.provedor === 'nenhum') return { texto: null, fonte: 'regras', aviso: 'A IA do escritório está desligada (Conexões → Assistente de IA).' };
  const fatos = [
    c.contexto_ia,
    'Fundamentos por ato:',
    ...c.atos.map((a) => `- ${dm(a.data)} ${a.nome}: ${a.fundamentos.map((f) => f.referencia + (f.texto ? ` ("${f.texto.slice(0, 220)}")` : '')).join('; ')}`),
    'Precedentes achados pelos assuntos:',
    ...(c.precedentes.length ? c.precedentes.map((x) => `- ${x.titulo}${x.trecho ? `: ${x.trecho.slice(0, 240)}` : ''}`) : ['- nenhum']),
  ].join('\n');
  const gerado = await gerarTexto({ sistema: SISTEMA_CEREBRO, usuario: fatos }, { fetchFn, cfg });
  if (!gerado) return { texto: null, fonte: 'regras', aviso: `A IA (${PROVEDORES[cfg.provedor]?.nome ?? cfg.provedor}) não respondeu agora.` };
  if (!iaConfiavel(fatos, gerado, { max: 3500 })) return { texto: null, fonte: 'regras', aviso: 'A resposta da IA trazia dado que não está nos fatos e foi descartada.' };
  return { texto: gerado.trim(), fonte: 'ia', provedor: PROVEDORES[cfg.provedor]?.nome ?? cfg.provedor };
}

// ---------- rotas ----------
// GET  /api/processos/:id/cerebro[?ia=1]       contexto do caso para a equipe jurídica
// GET  /api/whatsapp/avisos[?situacao=revisao]  avisos de novidade ao cliente (fila da secretaria)
// POST /api/whatsapp/avisos/:id/aprovar { texto? } · /descartar   (modo "revisar": o advogado decide)
export async function rotasCerebro(req, caminho, corpo, u, params) {
  const m = req.method;
  let r;
  if ((r = caminho.match(/^\/api\/processos\/(\d+)\/cerebro$/)) && m === 'GET') {
    const { exigirJuridico } = await import('./auth.js');
    exigirJuridico(u);
    const c = await cerebroDoProcesso(Number(r[1]));
    if (!c) return [404, { erro: 'Processo não encontrado.' }];
    if (params?.get('ia') === '1') c.ia = await cerebroComIa(c);
    return [200, c];
  }
  if (caminho === '/api/whatsapp/avisos' && m === 'GET') {
    const { exigirJuridico } = await import('./auth.js');
    exigirJuridico(u);
    const situacao = ['revisao', 'pendente', 'enviada', 'cancelada', 'erro'].includes(params?.get('situacao')) ? params.get('situacao') : null;
    const avisos = await linhas(`SELECT f.id, f.situacao, f.texto, f.eventos, f.criado_em, f.enviada_em, f.erro, f.processo_id, p.numero_cnj,
        f.cliente_id, cl.nome AS cliente_nome
      FROM wa_fila f JOIN processos p ON p.id = f.processo_id LEFT JOIN clientes cl ON cl.id = f.cliente_id
      WHERE f.tipo = 'atualizacao' AND ($1::text IS NULL OR f.situacao = $1) ORDER BY f.id DESC LIMIT 100`, [situacao]);
    return [200, { avisos }];
  }
  if ((r = caminho.match(/^\/api\/whatsapp\/avisos\/(\d+)\/(aprovar|descartar)$/)) && m === 'POST') {
    const { exigirAdvogado } = await import('./auth.js');
    const { texto: validarTexto } = await import('./http.js');
    exigirAdvogado(u);
    const { registrarAuditoria } = await import('./auditoria.js');
    const item = await linha(`SELECT f.id, f.situacao, f.texto, f.processo_id, f.cliente_id FROM wa_fila f JOIN processos p ON p.id = f.processo_id
      WHERE f.id = $1 AND f.tipo = 'atualizacao'`, [Number(r[1])]); // o JOIN com processos aplica a RLS de quem vê o processo
    if (!item) return [404, { erro: 'Aviso não encontrado.' }];
    if (item.situacao !== 'revisao') return [409, { erro: 'Este aviso não está esperando revisão.' }];
    if (r[2] === 'descartar') {
      await query(`UPDATE wa_fila SET situacao = 'cancelada', erro = 'Descartado na revisão.', revisado_por = $2 WHERE id = $1`, [item.id, u.id]);
      await registrarAuditoria({ usuario: u, acao: 'whatsapp.aviso_descartar', entidade: 'wa_fila', entidadeId: item.id,
        antes: { situacao: 'revisao' }, depois: { situacao: 'cancelada', processo_id: item.processo_id, cliente_id: item.cliente_id }, req });
      return [200, { ok: true, situacao: 'cancelada' }];
    }
    const novoTexto = corpo?.texto !== undefined ? validarTexto(corpo.texto, { campo: 'o texto', max: 4000, obrigatorio: true }) : null;
    await query(`UPDATE wa_fila SET situacao = 'pendente', revisado_por = $2, texto = COALESCE($3, texto) WHERE id = $1`, [item.id, u.id, novoTexto]);
    // o texto não entra na auditoria (é dado do processo); fica o hash do antes e do depois para provar o que foi aprovado
    const hash = (t) => crypto.createHash('sha256').update(String(t)).digest('hex').slice(0, 16);
    await registrarAuditoria({ usuario: u, acao: 'whatsapp.aviso_aprovar', entidade: 'wa_fila', entidadeId: item.id,
      antes: { situacao: 'revisao', texto_sha: hash(item.texto) }, depois: { situacao: 'pendente', texto_sha: hash(novoTexto ?? item.texto), editado: novoTexto !== null && novoTexto !== item.texto,
        processo_id: item.processo_id, cliente_id: item.cliente_id }, req });
    return [200, { ok: true, situacao: 'pendente' }];
  }
  return null;
}

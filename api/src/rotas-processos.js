// Rotas de processos e movimentações (monitoramento pelo DataJud).
// Secretaria: vê número, tribunal e clientes do processo; NÃO vê movimentações, anotações nem prazos.
import { linha, linhas, query, transacao, FUSO } from './db.js';
import { falha, texto, inteiro, opcao, booleano, data, ErroHttp } from './http.js';
import { ehJuridico, exigirJuridico, exigirAdvogado, exigirMembro } from './auth.js';
import { lerNumeroCnj, SEGMENTOS } from './cnj.js';
import { sincronizarEmSegundoPlano, sincronizando, estadoMonitor } from './monitor.js';
import { sugerirPrazo, classificar } from './movimentos.js';
import { calcularVencimento } from './datas.js';
import { calendarioDoTribunal, anosDoPrazo, avisosDoCalendario } from './calendarios.js';
import { lerAjustes } from './ajustes.js';
import { emSegundoPlano, consultarProcessoDjen, consultandoDjen } from './intimacoes.js';
import { analisarProcesso, resumoComIa } from './analise.js';
import { equipeDoPedido } from './rotas-equipes.js';

const POLOS = ['ativo', 'passivo', 'terceiro'];
const LIMITE_MANUAL_MIN = 5;

// último andamento de cada processo da lista: o mais recente entre o DataJud e a publicação no DJEN (2 consultas no total)
const ROTULO_ANDAMENTO = {
  transito: 'Trânsito em julgado', sentenca: 'Sentença', acordao: 'Acórdão', decisao: 'Decisão', citacao: 'Citação',
  intimacao: 'Intimação', despacho: 'Despacho', audiencia: 'Audiência', decurso: 'Decurso de prazo', baixa: 'Baixa',
};
async function ultimosAndamentos(ids) {
  const out = new Map();
  if (!ids.length) return out;
  const fuso = process.env.APP_TIMEZONE || 'America/Sao_Paulo';
  // uma consulta depois da outra: dentro de comConta() é a mesma conexão, e o pg não aceita consultas em paralelo nela
  const movs = await linhas(`SELECT DISTINCT ON (processo_id) processo_id, id, data_hora, nome, complementos, vista_em
      FROM movimentacoes WHERE processo_id = ANY($1) ORDER BY processo_id, data_hora DESC, id DESC`, [ids]);
  const ints = await linhas(`SELECT DISTINCT ON (processo_id) processo_id, id, data_disponibilizacao, tipo_comunicacao, tipo_documento, lida_em
      FROM intimacoes WHERE processo_id = ANY($1) AND NOT cancelada AND principal_id IS NULL
      ORDER BY processo_id, data_disponibilizacao DESC, id DESC`, [ids]);
  for (const m of movs) {
    const { relevante, tipo } = classificar(m);
    out.set(m.processo_id, {
      origem: 'datajud', id: m.id, data: new Date(m.data_hora).toLocaleDateString('en-CA', { timeZone: fuso }), data_hora: m.data_hora,
      nome: m.nome, relevante, tipo, rotulo: tipo ? ROTULO_ANDAMENTO[tipo] : null, novo: !m.vista_em,
    });
  }
  for (const i of ints) {
    const data = String(i.data_disponibilizacao).slice(0, 10);
    const atual = out.get(i.processo_id);
    if (atual && atual.data >= data) continue; // no mesmo dia, o andamento do DataJud é mais informativo
    out.set(i.processo_id, {
      origem: 'djen', id: i.id, data, data_hora: null, nome: [i.tipo_comunicacao, i.tipo_documento].filter(Boolean).join(' · ') || 'Publicação no DJEN',
      relevante: !/distribui/i.test(i.tipo_comunicacao || ''), tipo: 'intimacao', rotulo: 'Publicação no DJEN', novo: !i.lida_em,
    });
  }
  return out;
}

async function clientesDoProcesso(ids) {
  if (!ids.length) return new Map();
  const rs = await linhas(`SELECT pc.processo_id, c.id, c.nome, pc.polo, pc.whatsapp_consulta, c.whatsapp_autorizado FROM processo_clientes pc JOIN clientes c ON c.id = pc.cliente_id
    WHERE pc.processo_id = ANY($1) ORDER BY c.nome`, [ids]);
  const m = new Map();
  for (const r of rs) { if (!m.has(r.processo_id)) m.set(r.processo_id, []); m.get(r.processo_id).push({ id: r.id, nome: r.nome, polo: r.polo, whatsapp_consulta: r.whatsapp_consulta, whatsapp_autorizado: r.whatsapp_autorizado }); }
  return m;
}

// o que cada papel vê de um processo
function apresentar(p, u, clientes = []) {
  const base = {
    id: p.id, numero_cnj: p.numero_cnj, tribunal: p.tribunal, segmento: SEGMENTOS[p.segmento] || null,
    clientes, responsavel: p.responsavel_id ? { id: p.responsavel_id, nome: p.responsavel_nome } : null,
    arquivado: !!p.arquivado_em, caso_id: p.caso_id ?? null, equipe_id: p.setor_id ?? null,
  };
  if (!ehJuridico(u)) return base;
  return {
    ...base,
    classe: p.classe, assuntos: p.assuntos, orgao_julgador: p.orgao_julgador, grau: p.grau, graus: p.graus,
    data_ajuizamento: p.data_ajuizamento, nivel_sigilo: p.nivel_sigilo, anotacoes: p.anotacoes,
    monitoramento: {
      ligado: p.monitorar, sincronizando: sincronizando(p.conta_id, p.id), encontrado: p.encontrado, sincronizado_em: p.sincronizado_em,
      proxima_sincronizacao: p.proxima_sincronizacao, falhas_seguidas: p.falhas_seguidas, ultimo_erro: p.ultimo_erro,
      datajud_atualizado_em: p.datajud_atualizado_em,
      aviso: p.encontrado === false ? 'Ainda não está no DataJud (processo novo pode levar semanas para aparecer). As intimações chegam pelo DJEN.' : null,
      djen: { consultando: consultandoDjen(`processo:${p.conta_id}:${p.id}`), consultado_em: p.djen_consultado_em, erro: p.djen_erro },
    },
    intimacoes_novas: p.intimacoes_novas ?? undefined,
    movimentacoes_novas: p.novas ?? undefined,
    prazos_abertos: p.prazos_abertos ?? undefined,
  };
}

const SELECT_PROCESSO = `SELECT p.*, r.nome AS responsavel_nome,
    (SELECT count(*) FROM movimentacoes m WHERE m.processo_id = p.id AND m.vista_em IS NULL) AS novas,
    (SELECT count(*) FROM prazos z WHERE z.processo_id = p.id AND z.situacao = 'aberto') AS prazos_abertos,
    (SELECT count(*) FROM intimacoes i WHERE i.processo_id = p.id AND i.lida_em IS NULL AND NOT i.cancelada) AS intimacoes_novas
  FROM processos p LEFT JOIN usuarios r ON r.id = p.responsavel_id`;

// whatsapp_consulta: o cliente pode pedir o andamento deste processo pelo WhatsApp (quando o escritório usa "alguns")
async function vincularClientes(processoId, lista) {
  for (const item of lista) {
    const clienteId = inteiro(item.cliente_id ?? item.id ?? item, { campo: 'cliente', obrigatorio: true });
    const polo = opcao(item.polo, POLOS, { campo: 'polo', padrao: 'ativo' });
    const consulta = booleano(item.whatsapp_consulta); // null = não mexe
    if (!(await linha('SELECT id FROM clientes WHERE id = $1', [clienteId]))) falha(400, `Cliente ${clienteId} não encontrado.`);
    await query(`INSERT INTO processo_clientes (processo_id, cliente_id, polo, whatsapp_consulta) VALUES ($1, $2, $3, COALESCE($4, false))
      ON CONFLICT (processo_id, cliente_id) DO UPDATE SET polo = EXCLUDED.polo,
        whatsapp_consulta = COALESCE($4, processo_clientes.whatsapp_consulta)`, [processoId, clienteId, polo, consulta]);
  }
}

async function cadastrar(numero, u, extras = {}) {
  const cnj = lerNumeroCnj(numero);
  if (cnj.erro) falha(400, cnj.erro);
  const existente = await linha('SELECT id FROM processos WHERE numero_limpo = $1', [cnj.limpo]);
  if (existente) falha(409, 'Este processo já está cadastrado no escritório.', { id: existente.id });
  const responsavel = await exigirMembro(extras.responsavel_id ?? u.id, u.conta_id);
  // cadastrado com uma equipe escolhida no painel, o processo já nasce nela (senão sumia da lista filtrada por equipe)
  const setor = extras.equipe ? (await linha('SELECT id FROM wa_setores WHERE id = $1 AND ativo', [extras.equipe]))?.id ?? null : null;
  const p = await linha(`INSERT INTO processos (numero_cnj, numero_limpo, tribunal, segmento, responsavel_id, anotacoes, monitorar, setor_id)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id, tribunal`,
  [cnj.formatado, cnj.limpo, cnj.tribunal, cnj.segmento, responsavel, extras.anotacoes ?? null, !!cnj.tribunal, setor]);
  // intimações que já chegaram pelo DJEN (pela OAB) passam a apontar para o processo
  await query('UPDATE intimacoes SET processo_id = $1 WHERE numero_limpo = $2 AND processo_id IS NULL', [p.id, cnj.limpo]);
  return p;
}

// dispara as primeiras consultas (DataJud e DJEN) em segundo plano
function consultarEmSegundoPlano(contaId, p) {
  return {
    em_andamento: p.tribunal ? sincronizarEmSegundoPlano(contaId, p.id) : false,
    djen_em_andamento: emSegundoPlano(`processo:${contaId}:${p.id}`, () => consultarProcessoDjen(contaId, p.id)),
  };
}

const avisoTribunal = (p) => (p.tribunal ? null
  : 'Este tribunal não está na API pública do DataJud (ex.: STF). O processo foi cadastrado, mas não será monitorado.');

// cadastra (ou acha) o processo, liga clientes e dispara a 1ª consulta (usado por outras rotas: nome de cliente monitorado)
export async function cadastrarComClientes(numero, u, { cliente_ids = [], polo } = {}) {
  const ja = await linha('SELECT id FROM processos WHERE numero_limpo = $1', [String(numero).replace(/\D/g, '')]);
  if (ja) { await vincularClientes(ja.id, cliente_ids.map((id) => ({ cliente_id: id, polo }))); return { processo: ja, novo: false }; }
  const novo = await transacao(async () => {
    const p = await cadastrar(numero, u, {});
    await vincularClientes(p.id, cliente_ids.map((id) => ({ cliente_id: id, polo })));
    return p;
  });
  return { processo: novo, novo: true, sincronizacao: consultarEmSegundoPlano(u.conta_id, novo) };
}

export async function rotasProcessos(req, caminho, corpo, u, params) {
  const m = req.method;
  let r;

  // ---------- processos ----------
  if (caminho === '/api/processos' && m === 'GET') {
    const filtros = [];
    const valores = [];
    const add = (sql, v) => { valores.push(v); filtros.push(sql.replace('?', `$${valores.length}`)); };
    const cliente = inteiro(params.get('cliente'), { campo: 'cliente' });
    if (cliente) add('EXISTS (SELECT 1 FROM processo_clientes pc WHERE pc.processo_id = p.id AND pc.cliente_id = ?)', cliente);
    const resp = params.get('responsavel') === 'eu' ? u.id : inteiro(params.get('responsavel'), { campo: 'responsável' });
    if (resp) add('p.responsavel_id = ?', resp);
    const trib = params.get('tribunal');
    if (trib) add('p.tribunal = ?', String(trib).toLowerCase().slice(0, 20));
    const equipe = equipeDoPedido(req); // equipe escolhida no painel (X-Rito-Equipe)
    if (equipe) add('p.setor_id = ?', equipe);
    const mon = booleano(params.get('monitorado'));
    if (mon !== null) add('p.monitorar = ?', mon);
    if (!booleano(params.get('arquivados'), false)) filtros.push('p.arquivado_em IS NULL');
    const busca = texto(params.get('busca'), { campo: 'busca', max: 100 });
    if (busca) {
      const dig = busca.replace(/\D/g, '');
      if (dig.length >= 4) add('p.numero_limpo LIKE ?', `%${dig}%`);
      else add(`(p.classe ILIKE ? OR EXISTS (SELECT 1 FROM processo_clientes pc JOIN clientes c ON c.id = pc.cliente_id
        WHERE pc.processo_id = p.id AND c.nome ILIKE $${valores.length + 1}))`, `%${busca.replace(/[%_\\]/g, '\\$&')}%`);
    }
    const limite = inteiro(params.get('limite'), { campo: 'limite', max: 200 }) || 50;
    const lista = await linhas(`${SELECT_PROCESSO} ${filtros.length ? `WHERE ${filtros.join(' AND ')}` : ''}
      ORDER BY (SELECT count(*) FROM movimentacoes m WHERE m.processo_id = p.id AND m.vista_em IS NULL) DESC, p.criado_em DESC
      LIMIT ${limite}`, valores);
    const cli = await clientesDoProcesso(lista.map((p) => p.id));
    // último andamento (nome da movimentação, tipo da intimação) é conteúdo jurídico: a secretaria não recebe
    const ultimos = ehJuridico(u) ? await ultimosAndamentos(lista.map((p) => p.id)) : new Map();
    return [200, { processos: lista.map((p) => ({ ...apresentar(p, u, cli.get(p.id) || []), ultimo_andamento: ultimos.get(p.id) ?? null })) }];
  }

  if (caminho === '/api/processos' && m === 'POST') {
    exigirAdvogado(u);
    const extras = {
      responsavel_id: inteiro(corpo.responsavel_id, { campo: 'responsável' }),
      anotacoes: texto(corpo.anotacoes, { campo: 'anotações', max: 5000 }),
      equipe: equipeDoPedido(req),
    };
    if (corpo.cliente_ids !== undefined && !Array.isArray(corpo.cliente_ids)) falha(400, 'cliente_ids precisa ser uma lista.');
    const novo = await transacao(async () => {
      const p = await cadastrar(corpo.numero_cnj, u, extras);
      await vincularClientes(p.id, (corpo.cliente_ids || []).map((id) => ({ cliente_id: id, polo: corpo.polo })));
      return p;
    });
    // primeira consulta ao DataJud em segundo plano: o DataJud pode levar mais de 1 minuto. A tela acompanha por
    // GET /api/processos/:id (monitoramento.sincronizando); se falhar, a rotina tenta de novo em 5 min.
    const sincronizacao = consultarEmSegundoPlano(u.conta_id, novo);
    const p = await linha(`${SELECT_PROCESSO} WHERE p.id = $1`, [novo.id]);
    const cli = await clientesDoProcesso([p.id]);
    return [201, { processo: apresentar(p, u, cli.get(p.id) || []), sincronizacao, aviso: avisoTribunal(p) }];
  }

  if (caminho === '/api/processos/importar' && m === 'POST') {
    exigirAdvogado(u);
    const numeros = Array.isArray(corpo.numeros) ? corpo.numeros
      : String(corpo.texto || '').match(/\d{7}-?\d{2}\.?\d{4}\.?\d\.?\d{2}\.?\d{4}/g) || [];
    if (!numeros.length) falha(400, 'Nenhum número de processo encontrado.');
    if (numeros.length > 500) falha(400, 'Importe no máximo 500 processos por vez.');
    const resultado = { cadastrados: [], repetidos: [], invalidos: [] };
    for (const n of numeros) {
      const cnj = lerNumeroCnj(n);
      if (cnj.erro) { resultado.invalidos.push({ numero: String(n).slice(0, 40), erro: cnj.erro }); continue; }
      const ja = await linha('SELECT id FROM processos WHERE numero_limpo = $1', [cnj.limpo]);
      if (ja) { resultado.repetidos.push({ numero: cnj.formatado, id: ja.id }); continue; }
      try {
        const p = await cadastrar(cnj.limpo, u);
        resultado.cadastrados.push({ numero: cnj.formatado, id: p.id, monitorado: !!p.tribunal });
      } catch (e) { // já cadastrado (e fora da sua visão) ou repetido na lista: segue com os outros
        if (e.code !== '23505' && !(e instanceof ErroHttp && e.status === 409)) throw e;
        resultado.repetidos.push({ numero: cnj.formatado, id: null });
      }
    }
    // a rotina automática faz a primeira consulta de cada um (sem travar esta requisição)
    return [201, resultado];
  }

  if ((r = caminho.match(/^\/api\/processos\/(\d+)$/))) {
    const id = Number(r[1]);
    const p = await linha(`${SELECT_PROCESSO} WHERE p.id = $1`, [id]);
    if (!p) falha(404, 'Processo não encontrado.');
    if (m === 'GET') {
      const cli = await clientesDoProcesso([id]);
      const resposta = { processo: apresentar(p, u, cli.get(id) || []) };
      // abriu o processo que compartilharam com ele: sai do Radar
      await query('UPDATE processo_acessos SET visto_em = now() WHERE processo_id = $1 AND usuario_id = $2 AND visto_em IS NULL', [id, u.id]);
      if (ehJuridico(u)) {
        resposta.prazos = await linhas(`SELECT id, descricao, vencimento, situacao, responsavel_id FROM prazos
          WHERE processo_id = $1 AND situacao = 'aberto' ORDER BY vencimento`, [id]);
        resposta.movimentacoes = await linhas(`SELECT id, grau, data_hora, codigo, nome, complementos, orgao, relevante,
          vista_em IS NULL AS nova FROM movimentacoes WHERE processo_id = $1 ORDER BY data_hora DESC LIMIT 20`, [id]);
        resposta.intimacoes = await linhas(`SELECT id, data_disponibilizacao, data_publicacao, tipo_comunicacao, tipo_documento,
          nome_orgao, lida_em IS NULL AS nova, cancelada FROM intimacoes WHERE processo_id = $1 AND principal_id IS NULL
          ORDER BY data_disponibilizacao DESC, id DESC LIMIT 20`, [id]);
      }
      return [200, resposta];
    }
    if (m === 'PATCH') {
      exigirAdvogado(u);
      const sets = [];
      const vals = [id];
      if (corpo.anotacoes !== undefined) { vals.push(texto(corpo.anotacoes, { campo: 'anotações', max: 5000 })); sets.push(`anotacoes = $${vals.length}`); }
      if (corpo.responsavel_id !== undefined) { vals.push(await exigirMembro(inteiro(corpo.responsavel_id, { campo: 'responsável' }), u.conta_id)); sets.push(`responsavel_id = $${vals.length}`); }
      if (corpo.monitorar !== undefined) {
        const lig = booleano(corpo.monitorar);
        if (lig && !p.tribunal) falha(400, 'Este tribunal não está na API pública do DataJud.');
        vals.push(lig); sets.push(`monitorar = $${vals.length}`);
        if (lig) sets.push('proxima_sincronizacao = now()');
      }
      if (!sets.length) falha(400, 'Nada para alterar.');
      await query(`UPDATE processos SET ${sets.join(', ')} WHERE id = $1`, vals);
      const atual = await linha(`${SELECT_PROCESSO} WHERE p.id = $1`, [id]);
      return [200, { processo: apresentar(atual, u, (await clientesDoProcesso([id])).get(id) || []) }];
    }
    if (m === 'DELETE') {
      exigirAdvogado(u);
      await query('UPDATE processos SET arquivado_em = now(), monitorar = false WHERE id = $1', [id]);
      return [200, { ok: true, arquivado: true }];
    }
  }

  if ((r = caminho.match(/^\/api\/processos\/(\d+)\/clientes$/)) && m === 'POST') {
    const id = Number(r[1]);
    // ligar cliente a processo pode liberar a consulta pelo WhatsApp (modo "todos"): ato de advogado
    exigirAdvogado(u);
    if (!(await linha('SELECT id FROM processos WHERE id = $1', [id]))) falha(404, 'Processo não encontrado.');
    await vincularClientes(id, [{ cliente_id: corpo.cliente_id, polo: corpo.polo, whatsapp_consulta: corpo.whatsapp_consulta }]);
    return [200, { clientes: (await clientesDoProcesso([id])).get(id) || [] }];
  }
  // o advogado libera (ou não) a consulta deste processo pelo WhatsApp para este cliente
  if ((r = caminho.match(/^\/api\/processos\/(\d+)\/clientes\/(\d+)$/)) && m === 'PATCH') {
    exigirAdvogado(u);
    const consulta = booleano(corpo.whatsapp_consulta);
    const polo = corpo.polo === undefined ? null : opcao(corpo.polo, POLOS, { campo: 'polo' });
    if (consulta === null && !polo) falha(400, 'Envie whatsapp_consulta (true/false) ou polo.');
    const v = await linha(`UPDATE processo_clientes SET whatsapp_consulta = COALESCE($3, whatsapp_consulta), polo = COALESCE($4, polo)
      WHERE processo_id = $1 AND cliente_id = $2 RETURNING *`, [Number(r[1]), Number(r[2]), consulta, polo]);
    if (!v) falha(404, 'Este cliente não está ligado a este processo.');
    return [200, { clientes: (await clientesDoProcesso([Number(r[1])])).get(Number(r[1])) || [] }];
  }
  // liga vários processos a um cliente de uma vez: { processo_ids: [..], whatsapp_consulta?, polo? }
  if ((r = caminho.match(/^\/api\/clientes\/(\d+)\/processos$/)) && m === 'POST') {
    exigirAdvogado(u);
    const clienteId = Number(r[1]);
    if (!Array.isArray(corpo.processo_ids) || !corpo.processo_ids.length || corpo.processo_ids.length > 100) falha(400, 'processo_ids: lista de 1 a 100 processos.');
    const ids = corpo.processo_ids.map((x) => inteiro(x, { campo: 'processo', obrigatorio: true }));
    const existem = await linhas('SELECT id FROM processos WHERE id = ANY($1)', [ids]);
    if (existem.length !== new Set(ids).size) falha(400, 'Algum processo não foi encontrado.');
    await transacao(async () => { for (const pid of ids) await vincularClientes(pid, [{ cliente_id: clienteId, polo: corpo.polo, whatsapp_consulta: corpo.whatsapp_consulta }]); });
    const processos = await linhas(`SELECT p.id, p.numero_cnj, pc.polo, pc.whatsapp_consulta FROM processo_clientes pc JOIN processos p ON p.id = pc.processo_id
      WHERE pc.cliente_id = $1 ORDER BY p.id`, [clienteId]);
    return [200, { processos }];
  }
  if ((r = caminho.match(/^\/api\/processos\/(\d+)\/clientes\/(\d+)$/)) && m === 'DELETE') {
    exigirAdvogado(u);
    if (!(await query('DELETE FROM processo_clientes WHERE processo_id = $1 AND cliente_id = $2', [Number(r[1]), Number(r[2])])).rowCount) falha(404, 'Vínculo não encontrado.');
    return [200, { ok: true }];
  }

  if ((r = caminho.match(/^\/api\/processos\/(\d+)\/sincronizar$/)) && m === 'POST') {
    exigirJuridico(u);
    const p = await linha(`SELECT id, tribunal, sincronizado_em > now() - make_interval(mins => $2) AS recente
      FROM processos WHERE id = $1`, [Number(r[1]), LIMITE_MANUAL_MIN]);
    if (!p) falha(404, 'Processo não encontrado.');
    if (!p.tribunal) falha(400, 'Este tribunal não está na API pública do DataJud.');
    if (p.recente) falha(429, `Este processo foi atualizado há menos de ${LIMITE_MANUAL_MIN} minutos. Tente de novo daqui a pouco.`);
    if (!sincronizarEmSegundoPlano(u.conta_id, p.id)) falha(409, 'Este processo já está sendo atualizado.');
    return [202, { em_andamento: true, mensagem: 'Consultando o DataJud. Acompanhe em GET /api/processos/:id (monitoramento.sincronizando).' }];
  }

  if ((r = caminho.match(/^\/api\/processos\/(\d+)\/movimentacoes$/)) && m === 'GET') {
    exigirJuridico(u);
    const id = Number(r[1]);
    const p = await linha('SELECT id, segmento, grau FROM processos WHERE id = $1', [id]);
    if (!p) falha(404, 'Processo não encontrado.');
    const lista = await linhas(`SELECT m.id, m.grau, m.data_hora, m.codigo, m.nome, m.complementos, m.orgao, m.relevante,
        m.vista_em IS NULL AS nova, m.vista_em, v.nome AS vista_por, m.criado_em AS detectada_em,
        EXISTS (SELECT 1 FROM prazos z WHERE z.movimentacao_id = m.id) AS tem_prazo
      FROM movimentacoes m LEFT JOIN usuarios v ON v.id = m.vista_por
      WHERE m.processo_id = $1 ORDER BY m.data_hora DESC LIMIT $2`, [id, inteiro(params?.get('limite'), { campo: 'limite', max: 2000 }) || 300]);
    for (const mv of lista) {
      mv.tipo = classificar(mv).tipo;
      if (mv.relevante && !mv.tem_prazo) mv.prazo_sugerido = sugerirPrazo(mv, { segmento: p.segmento, grau: mv.grau || p.grau });
    }
    return [200, { movimentacoes: lista }];
  }

  // análise do processo (regras; com ?ia=1, o resumo reescrito pela IA do escritório, com trava contra invenção)
  if ((r = caminho.match(/^\/api\/processos\/(\d+)\/analise$/)) && m === 'GET') {
    exigirJuridico(u);
    const a = await analisarProcesso(Number(r[1]));
    if (!a) falha(404, 'Processo não encontrado.');
    if (booleano(params.get('ia'), false)) a.resumo = await resumoComIa(a);
    return [200, a];
  }

  if ((r = caminho.match(/^\/api\/processos\/(\d+)\/movimentacoes\/vistas$/)) && m === 'POST') {
    exigirJuridico(u);
    const n = (await query(`UPDATE movimentacoes SET vista_em = now(), vista_por = $2 WHERE processo_id = $1 AND vista_em IS NULL`,
      [Number(r[1]), u.id])).rowCount;
    return [200, { marcadas: n, saiu_do_radar: true }];
  }

  // ---------- movimentações ----------
  if ((r = caminho.match(/^\/api\/movimentacoes\/(\d+)\/vista$/)) && m === 'POST') {
    exigirJuridico(u);
    const mv = await linha(`UPDATE movimentacoes SET vista_em = COALESCE(vista_em, now()), vista_por = COALESCE(vista_por, $2)
      WHERE id = $1 RETURNING id`, [Number(r[1]), u.id]);
    if (!mv) falha(404, 'Movimentação não encontrada.');
    return [200, { id: mv.id, saiu_do_radar: true }];
  }

  if ((r = caminho.match(/^\/api\/movimentacoes\/(\d+)\/prazo$/)) && m === 'POST') {
    exigirAdvogado(u);
    const mv = await linha(`SELECT m.*, p.segmento, p.tribunal, p.grau AS grau_processo, p.responsavel_id,
        to_char(m.data_hora AT TIME ZONE $2, 'YYYY-MM-DD') AS dia_local
      FROM movimentacoes m JOIN processos p ON p.id = m.processo_id WHERE m.id = $1`, [Number(r[1]), FUSO]);
    if (!mv) falha(404, 'Movimentação não encontrada.');
    const sugestao = sugerirPrazo(mv, { segmento: mv.segmento, grau: mv.grau || mv.grau_processo }) || { dias: 15, dias_uteis: true, descricao: mv.nome };
    const dias = inteiro(corpo.dias, { campo: 'dias', max: 3650 }) ?? sugestao.dias;
    const uteis = booleano(corpo.dias_uteis, sugestao.dias_uteis);
    // início padrão: dia da movimentação no horário de Brasília
    const inicio = data(corpo.inicio, { campo: 'início' }) ?? mv.dia_local;
    const ajustes = await lerAjustes();
    const calendario = await calendarioDoTribunal(mv.tribunal, anosDoPrazo(inicio, dias));
    const vencimento = calcularVencimento(inicio, dias, { diasUteis: uteis, feriados: ajustes.feriados, calendario });
    const descricao = texto(corpo.descricao, { campo: 'descrição', max: 300 }) || sugestao.descricao;
    const responsavel = await exigirMembro(inteiro(corpo.responsavel_id, { campo: 'responsável' }) ?? mv.responsavel_id ?? u.id, u.conta_id);
    const prazo = await transacao(async () => {
      const z = await linha(`INSERT INTO prazos (processo_id, movimentacao_id, descricao, inicio, dias, dias_uteis, vencimento, responsavel_id, criado_por)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`, [mv.processo_id, mv.id, descricao, inicio, dias, uteis, vencimento, responsavel, u.id]);
      await query('UPDATE movimentacoes SET vista_em = COALESCE(vista_em, now()), vista_por = COALESCE(vista_por, $2) WHERE id = $1', [mv.id, u.id]);
      return z;
    });
    return [201, { prazo, base_sugerida: sugestao.base || null, avisos: avisosDoCalendario(calendario, mv.tribunal, inicio, vencimento), observacao: 'Vencimento estimado: confira no tribunal (feriados locais e suspensões de expediente).' }];
  }

  // ---------- intimação de processo ainda não cadastrado → cadastra e monitora ----------
  if ((r = caminho.match(/^\/api\/intimacoes\/(\d+)\/cadastrar-processo$/)) && m === 'POST') {
    exigirAdvogado(u);
    const i = await linha('SELECT id, numero_limpo, processo_id FROM intimacoes WHERE id = $1', [Number(r[1])]);
    if (!i) falha(404, 'Intimação não encontrada.');
    if (i.processo_id) falha(409, 'O processo desta intimação já está cadastrado.', { id: i.processo_id });
    if (corpo.cliente_ids !== undefined && !Array.isArray(corpo.cliente_ids)) falha(400, 'cliente_ids precisa ser uma lista.');
    const novo = await transacao(async () => {
      const p = await cadastrar(i.numero_limpo, u, { responsavel_id: inteiro(corpo.responsavel_id, { campo: 'responsável' }) });
      await vincularClientes(p.id, (corpo.cliente_ids || []).map((id) => ({ cliente_id: id, polo: corpo.polo })));
      return p;
    });
    const sincronizacao = consultarEmSegundoPlano(u.conta_id, novo);
    const p = await linha(`${SELECT_PROCESSO} WHERE p.id = $1`, [novo.id]);
    return [201, { processo: apresentar(p, u, (await clientesDoProcesso([p.id])).get(p.id) || []), sincronizacao }];
  }

  // ---------- compartilhar processo entre advogados ----------
  // quem vê o processo: responsável, quem vê todos, liberados pelo responsável do escritório e compartilhados
  if ((r = caminho.match(/^\/api\/processos\/(\d+)\/acessos$/)) && m === 'GET') {
    exigirJuridico(u);
    const p = await linha('SELECT id, responsavel_id FROM processos WHERE id = $1', [Number(r[1])]);
    if (!p) falha(404, 'Processo não encontrado.');
    const acessos = await linhas(`SELECT us.id, us.nome, us.papel,
        CASE WHEN us.id = $2 THEN 'responsavel' WHEN a.origem IS NOT NULL THEN a.origem
             WHEN us.papel = 'dono' OR us.acesso_processos = 'todos' THEN 'todos' END AS motivo,
        a.concedido_por, cp.nome AS concedido_por_nome, a.criado_em, a.mensagem
      FROM usuarios us LEFT JOIN processo_acessos a ON a.processo_id = $1 AND a.usuario_id = us.id
      LEFT JOIN usuarios cp ON cp.id = a.concedido_por
      WHERE us.conta_id = $3 AND us.ativo AND us.papel <> 'secretaria'
        AND (us.id = $2 OR a.origem IS NOT NULL OR us.papel = 'dono' OR us.acesso_processos = 'todos')
      ORDER BY us.nome`, [p.id, p.responsavel_id, u.conta_id]);
    return [200, { acessos }];
  }
  if ((r = caminho.match(/^\/api\/processos\/(\d+)\/compartilhar$/)) && m === 'POST') {
    exigirAdvogado(u);
    const pid = Number(r[1]);
    if (!(await linha('SELECT id FROM processos WHERE id = $1', [pid]))) falha(404, 'Processo não encontrado.'); // só quem vê compartilha
    const para = inteiro(corpo.usuario_id, { campo: 'o advogado', obrigatorio: true });
    if (para === u.id) falha(400, 'O processo já é seu.');
    const alvo = await linha(`SELECT id, nome, papel FROM usuarios WHERE id = $1 AND conta_id = $2 AND ativo`, [para, u.conta_id]);
    if (!alvo) falha(404, 'Advogado não encontrado na equipe.');
    if (!['dono', 'advogado'].includes(alvo.papel)) falha(400, 'Compartilhe com um advogado. Para estagiário, o responsável libera em Equipe.');
    const mensagem = texto(corpo.mensagem, { campo: 'a mensagem', max: 500 });
    const novo = await linha(`INSERT INTO processo_acessos (processo_id, usuario_id, origem, concedido_por, mensagem)
      VALUES ($1, $2, 'compartilhado', $3, $4)
      ON CONFLICT (processo_id, usuario_id) DO UPDATE SET mensagem = COALESCE(EXCLUDED.mensagem, processo_acessos.mensagem),
        visto_em = CASE WHEN processo_acessos.origem = 'compartilhado' THEN NULL ELSE processo_acessos.visto_em END
      RETURNING *`, [pid, alvo.id, u.id, mensagem]);
    return [201, { compartilhado: { ...novo, usuario_nome: alvo.nome } }];
  }
  if ((r = caminho.match(/^\/api\/processos\/(\d+)\/compartilhar\/(\d+)$/)) && m === 'DELETE') {
    exigirAdvogado(u);
    const a = await linha(`SELECT * FROM processo_acessos WHERE processo_id = $1 AND usuario_id = $2 AND origem = 'compartilhado'`, [Number(r[1]), Number(r[2])]);
    if (!a) falha(404, 'Compartilhamento não encontrado.');
    if (u.papel !== 'dono' && a.concedido_por !== u.id && a.usuario_id !== u.id) falha(403, 'Só quem compartilhou (ou o responsável pelo escritório) desfaz.');
    await query('DELETE FROM processo_acessos WHERE processo_id = $1 AND usuario_id = $2', [a.processo_id, a.usuario_id]);
    return [200, { ok: true }];
  }
  if ((r = caminho.match(/^\/api\/compartilhamentos\/(\d+)\/visto$/)) && m === 'POST') {
    const n = (await query(`UPDATE processo_acessos SET visto_em = now() WHERE processo_id = $1 AND usuario_id = $2 AND visto_em IS NULL`, [Number(r[1]), u.id])).rowCount;
    return [200, { marcados: n, saiu_do_radar: true }];
  }

  // ---------- situação do monitoramento ----------
  if (caminho === '/api/monitoramento' && m === 'GET') {
    exigirJuridico(u);
    const n = await linha(`SELECT
        count(*) FILTER (WHERE monitorar AND arquivado_em IS NULL) AS monitorados,
        count(*) FILTER (WHERE monitorar AND arquivado_em IS NULL AND encontrado IS FALSE) AS nao_encontrados,
        count(*) FILTER (WHERE monitorar AND arquivado_em IS NULL AND falhas_seguidas > 0) AS com_falha,
        count(*) FILTER (WHERE monitorar AND arquivado_em IS NULL AND proxima_sincronizacao <= now()) AS na_fila,
        count(*) FILTER (WHERE tribunal IS NULL AND arquivado_em IS NULL) AS sem_datajud,
        max(sincronizado_em) AS ultima_sincronizacao
      FROM processos`);
    const falhas = await linhas(`SELECT id, numero_cnj, falhas_seguidas, ultimo_erro, proxima_sincronizacao FROM processos
      WHERE monitorar AND arquivado_em IS NULL AND falhas_seguidas > 0 ORDER BY falhas_seguidas DESC LIMIT 20`);
    const rotina = estadoMonitor();
    return [200, { escritorio: n, falhas, rotina: { ultima_rodada: rotina.ultima_rodada, proxima_rodada: rotina.proxima_rodada, rodando: rotina.rodando } }];
  }

  return null;
}

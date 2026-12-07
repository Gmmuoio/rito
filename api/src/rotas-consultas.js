// Rotas de consulta no nível de uma API jurídica completa (referência: Escavador), só com fontes gratuitas e oficiais:
//   capa, partes e resumo técnico do processo · tribunais cobertos · consulta avulsa no DJEN (por OAB, nome de parte ou
//   número, agrupada por processo, com registro de quem consultou) · nome de cliente monitorado (novos processos).
import { linha, linhas, query } from './db.js';
import { falha, texto, inteiro, data, booleano } from './http.js';
import { exigirJuridico, exigirAdvogado, excedeu } from './auth.js';
import { consultarComunicacoes, ErroDjen } from './djen.js';
import { lerNumeroCnj } from './cnj.js';
import { somarDias, diasEntre, hoje as hojeLocal } from './datas.js';
import { capaDoProcesso, envolvidosDoProcesso, resumoTecnico, tribunaisCobertos } from './processo-dados.js';
import { agruparPorProcesso, consultarTermo } from './termos.js';
import { emSegundoPlano, consultandoDjen } from './intimacoes.js';
import { cadastrarComClientes } from './rotas-processos.js';

const JANELA_MAX_DIAS = 366;

export async function rotasConsultas(req, caminho, corpo, u, params) {
  const m = req.method;
  let r;

  if (caminho === '/api/tribunais' && m === 'GET') return [200, tribunaisCobertos()];

  // ---------- dados do processo ----------
  if ((r = caminho.match(/^\/api\/processos\/(\d+)\/(capa|envolvidos|resumo)$/)) && m === 'GET') {
    exigirJuridico(u);
    const p = await linha('SELECT * FROM processos WHERE id = $1', [Number(r[1])]); // a RLS já esconde o que a pessoa não vê
    if (!p) falha(404, 'Processo não encontrado.');
    if (r[2] === 'capa') return [200, { capa: await capaDoProcesso(p) }];
    if (r[2] === 'envolvidos') return [200, await envolvidosDoProcesso(p.id)];
    return [200, { resumo: await resumoTecnico(p) }];
  }

  // ---------- consulta avulsa no DJEN ----------
  if (caminho === '/api/consultas/djen' && m === 'GET') {
    exigirAdvogado(u);
    if (excedeu(`consulta-djen:${u.id}`, 30, 60)) falha(429, 'Muitas consultas seguidas. Espere alguns minutos.');
    const hoje = hojeLocal();
    const ate = data(params.get('ate'), { campo: 'ate' }) || hoje;
    const de = data(params.get('de'), { campo: 'de' }) || somarDias(ate, -90);
    if (de > ate) falha(400, 'Período invertido.');
    if (diasEntre(de, ate) > JANELA_MAX_DIAS) falha(400, `Período de no máximo ${JANELA_MAX_DIAS} dias.`);
    let filtro, tipo, termo;
    if (params.get('oab')) {
      const mo = String(params.get('oab')).toUpperCase().match(/^(\d{1,7})\s*[/-]?\s*([A-Z]{2})$/);
      if (!mo) falha(400, 'OAB no formato 123456/SP.');
      filtro = { numeroOab: mo[1], ufOab: mo[2], inicio: de, fim: ate }; tipo = 'oab'; termo = `${mo[1]}/${mo[2]}`;
    } else if (params.get('parte')) {
      termo = texto(params.get('parte'), { campo: 'o nome', max: 150 });
      if (!termo || termo.trim().split(/\s+/).length < 2) falha(400, 'Informe o nome completo da parte (nome e sobrenome).');
      filtro = { nomeParte: termo, inicio: de, fim: ate }; tipo = 'parte';
    } else if (params.get('processo')) {
      const cnj = lerNumeroCnj(params.get('processo'));
      if (cnj.erro) falha(400, cnj.erro);
      filtro = { numeroProcesso: cnj.limpo }; tipo = 'processo'; termo = cnj.formatado;
    } else falha(400, 'Informe oab, parte ou processo.');
    let res;
    try { res = await consultarComunicacoes(filtro); } catch (e) {
      if (e instanceof ErroDjen) falha(e.temporario ? 503 : 400, e.message);
      throw e;
    }
    const grupos = agruparPorProcesso(res.itens, tipo === 'parte' ? termo : '');
    // já cadastrados (e visíveis para quem consultou)
    const cadastrados = new Map((await linhas('SELECT id, numero_limpo FROM processos WHERE numero_limpo = ANY($1)', [grupos.map((g) => g.numero_limpo)]))
      .map((p) => [p.numero_limpo, p.id]));
    await query(`INSERT INTO consultas_registro (usuario_id, tipo, termo, periodo_de, periodo_ate, resultados) VALUES ($1, $2, $3, $4, $5, $6)`,
      [u.id, tipo, termo, tipo === 'processo' ? null : de, tipo === 'processo' ? null : ate, grupos.length]);
    return [200, {
      consulta: { tipo, termo, de: tipo === 'processo' ? null : de, ate: tipo === 'processo' ? null : ate, fonte: 'DJEN (CNJ)', completo: res.completo },
      processos: grupos.sort((a, b) => b.ultima_data.localeCompare(a.ultima_data)).map((g) => ({
        numero_cnj: g.numero_cnj, tribunal: g.sigla_tribunal, publicacoes: g.publicacoes, primeira_publicacao: g.primeira_data, ultima_publicacao: g.ultima_data,
        ultimo_tipo: g.tipo_documento, polo: tipo === 'parte' ? (g.polo === 'P' ? 'passivo' : g.polo === 'A' ? 'ativo' : null) : undefined,
        processo_id: cadastrados.get(g.numero_limpo) || null,
      })),
      aviso: tipo === 'parte' ? 'Nomes iguais (homônimos) aparecem juntos: confira antes de agir.' : null,
    }];
  }
  if (caminho === '/api/consultas' && m === 'GET') {
    exigirJuridico(u);
    const todos = u.papel === 'dono' && params.get('de') === 'todos';
    return [200, { consultas: await linhas(`SELECT c.id, c.tipo, c.termo, c.periodo_de, c.periodo_ate, c.resultados, c.criado_em, us.nome AS usuario
      FROM consultas_registro c LEFT JOIN usuarios us ON us.id = c.usuario_id
      WHERE ($1::boolean OR c.usuario_id = $2) ORDER BY c.id DESC LIMIT 200`, [todos, u.id]) }];
  }

  // ---------- nome de cliente monitorado ----------
  if (caminho === '/api/termos' && m === 'GET') {
    exigirJuridico(u);
    const lista = await linhas(`SELECT t.*, c.nome AS cliente_nome,
        (SELECT count(*) FROM termo_aparicoes a WHERE a.termo_id = t.id AND a.vista_em IS NULL AND a.processo_id IS NULL)::int AS novas
      FROM termos_monitorados t JOIN clientes c ON c.id = t.cliente_id WHERE t.ativo ORDER BY t.id DESC`);
    return [200, { termos: lista.map((t) => ({ ...t, consultando: consultandoDjen(`termo:${u.conta_id}:${t.id}`) })) }];
  }
  if (caminho === '/api/termos' && m === 'POST') {
    exigirAdvogado(u);
    const clienteId = inteiro(corpo.cliente_id, { campo: 'o cliente', obrigatorio: true });
    const c = await linha('SELECT id, nome FROM clientes WHERE id = $1 AND ativo', [clienteId]);
    if (!c) falha(404, 'Cliente não encontrado.');
    const termo = (texto(corpo.termo, { campo: 'o nome', max: 150 }) || c.nome).trim();
    if (termo.split(/\s+/).length < 2) falha(400, 'Use o nome completo (nome e sobrenome), como sai nas publicações.');
    if (Number((await linha('SELECT count(*) AS n FROM termos_monitorados WHERE ativo')).n) >= 200) falha(409, 'Limite de 200 nomes monitorados.');
    const t = await linha(`INSERT INTO termos_monitorados (cliente_id, termo, criado_por) VALUES ($1, $2, $3)
      ON CONFLICT (conta_id, cliente_id, termo) DO UPDATE SET ativo = true RETURNING *`, [c.id, termo, u.id]);
    const consultando = emSegundoPlano(`termo:${u.conta_id}:${t.id}`, () => consultarTermo(u.conta_id, t.id, { manual: true }));
    return [201, { termo: { ...t, cliente_nome: c.nome }, consultando }];
  }
  if ((r = caminho.match(/^\/api\/termos\/(\d+)$/)) && m === 'DELETE') {
    exigirAdvogado(u);
    if (!(await query('UPDATE termos_monitorados SET ativo = false WHERE id = $1 AND ativo', [Number(r[1])])).rowCount) falha(404, 'Monitoramento não encontrado.');
    return [200, { ok: true }];
  }
  if ((r = caminho.match(/^\/api\/termos\/(\d+)\/consultar$/)) && m === 'POST') {
    exigirAdvogado(u);
    const t = await linha(`SELECT id, consultado_em > now() - interval '5 minutes' AS recente FROM termos_monitorados WHERE id = $1 AND ativo`, [Number(r[1])]);
    if (!t) falha(404, 'Monitoramento não encontrado.');
    const chave = `termo:${u.conta_id}:${t.id}`;
    if (consultandoDjen(chave)) return [202, { em_andamento: true }];
    if (t.recente) falha(429, 'Este nome acabou de ser consultado. Tente de novo em 5 minutos (limite do DJEN).');
    emSegundoPlano(chave, () => consultarTermo(u.conta_id, t.id, { manual: true }));
    return [202, { em_andamento: true }];
  }
  if (caminho === '/api/termos/aparicoes' && m === 'GET') {
    exigirJuridico(u);
    const novas = booleano(params.get('novas'), false);
    return [200, { aparicoes: await linhas(`SELECT a.*, t.termo, t.cliente_id, c.nome AS cliente_nome
      FROM termo_aparicoes a JOIN termos_monitorados t ON t.id = a.termo_id JOIN clientes c ON c.id = t.cliente_id
      WHERE ($1::boolean IS FALSE OR (a.vista_em IS NULL AND a.processo_id IS NULL)) ORDER BY a.ultima_data DESC, a.id DESC LIMIT 200`, [novas]) }];
  }
  if ((r = caminho.match(/^\/api\/termos\/aparicoes\/(\d+)\/(cadastrar|ignorar)$/)) && m === 'POST') {
    exigirAdvogado(u);
    const a = await linha(`SELECT a.*, t.cliente_id FROM termo_aparicoes a JOIN termos_monitorados t ON t.id = a.termo_id WHERE a.id = $1`, [Number(r[1])]);
    if (!a) falha(404, 'Aparição não encontrada.');
    if (r[2] === 'ignorar') {
      await query('UPDATE termo_aparicoes SET vista_em = now() WHERE id = $1', [a.id]);
      return [200, { ok: true, saiu_do_radar: true }];
    }
    const polo = a.polo === 'P' ? 'passivo' : 'ativo';
    const res = await cadastrarComClientes(a.numero_limpo, u, { cliente_ids: [a.cliente_id], polo });
    await query('UPDATE termo_aparicoes SET processo_id = $2, vista_em = now() WHERE id = $1', [a.id, res.processo.id]);
    return [201, { processo_id: res.processo.id, novo: res.novo, saiu_do_radar: true }];
  }
  return null;
}

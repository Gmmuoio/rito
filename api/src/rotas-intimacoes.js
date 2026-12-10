// Rotas das OABs monitoradas e das intimações do DJEN. Conteúdo jurídico: a secretaria não acessa.
import { linha, linhas, query, transacao } from './db.js';
import { falha, texto, inteiro, booleano, data } from './http.js';
import { exigirJuridico, exigirAdvogado, exigirMembro } from './auth.js';
import { soDigitos, lerNumeroCnj } from './cnj.js';
import { sugerirPrazo } from './movimentos.js';
import { calcularVencimento } from './datas.js';
import { calendarioDoTribunal, anosDoPrazo, avisosDoCalendario } from './calendarios.js';
import { lerAjustes } from './ajustes.js';
import { consultarOab, emSegundoPlano, consultandoDjen, estadoDjen, certidaoDaIntimacao } from './intimacoes.js';

const UFS = new Set(['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI',
  'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SE', 'SP', 'TO']);

// Prazo sugerido para uma intimação: pelo tipo do documento (Decisão, Sentença, Despacho...) e, se não der, pelo tipo
// da comunicação (Intimação, Citação). Juizado especial: pelo nome do órgão.
// colunas de intimacoes menos o PDF da certidão, lidas do catálogo uma vez (coluna nova entra sozinha)
let colunasCache = null;
async function colunasSemCertidao() {
  if (!colunasCache) {
    const r = await linha(`SELECT string_agg(quote_ident(column_name), ', ' ORDER BY ordinal_position) AS c
      FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'intimacoes' AND column_name <> 'certidao'`);
    colunasCache = r.c;
  }
  return colunasCache;
}

export function sugerirPrazoIntimacao(i) {
  const cnj = lerNumeroCnj(i.numero_limpo);
  const ctx = { segmento: cnj.segmento, grau: /juizado/i.test(i.nome_orgao || '') ? 'JE' : null };
  return sugerirPrazo({ nome: i.tipo_documento || '' }, ctx)
    || sugerirPrazo({ nome: i.tipo_comunicacao || '' }, ctx)
    || { dias: cnj.segmento === 5 ? 8 : 15, dias_uteis: true, descricao: `Manifestação (${i.tipo_documento || i.tipo_comunicacao || 'intimação'})`, base: 'Prazo comum; confira o ato' };
}

const AVISO_REPUBLICACAO = 'Publicação anterior localizada neste processo — confira nos autos se o prazo fatal já começou a correr desde a 1ª disponibilização.';
const AVISO_REPUBLICACAO_SQL = AVISO_REPUBLICACAO.replace(/'/g, "''");
const RESUMO = `i.id, i.numero_cnj, i.sigla_tribunal, i.tipo_comunicacao, i.tipo_documento, i.nome_orgao, i.nome_classe,
  i.data_disponibilizacao, i.data_publicacao, i.processo_id, i.oab_id, i.cancelada, i.lida_em IS NULL AS nova, i.link,
  left(regexp_replace(coalesce(i.texto, ''), '\\s+', ' ', 'g'), 300) AS resumo,
  EXISTS (SELECT 1 FROM prazos z WHERE z.intimacao_id = i.id) AS tem_prazo, i.certidao IS NOT NULL AS tem_certidao, i.principal_id,
  (SELECT count(*) FROM intimacoes c WHERE c.principal_id = i.id)::int AS copias,
  EXISTS (SELECT 1 FROM intimacoes c WHERE c.principal_id = i.id AND c.data_disponibilizacao < i.data_disponibilizacao) AS republicada,
  LEAST(i.data_disponibilizacao, COALESCE((SELECT min(c.data_disponibilizacao) FROM intimacoes c WHERE c.principal_id = i.id), i.data_disponibilizacao)) AS primeira_disponibilizacao,
  CASE
    WHEN EXISTS (SELECT 1 FROM intimacoes c WHERE c.principal_id = i.id AND c.data_disponibilizacao < i.data_disponibilizacao)
    THEN '${AVISO_REPUBLICACAO_SQL}'
    ELSE NULL
  END AS aviso_republicacao`;

// Republicação (o mesmo texto saiu antes; migracoes/005 junta as cópias sob a mais recente): o detalhe e o prazo
// precisam saber, porque é deles que o prazo nasce. Na dúvida, o prazo sugerido conta da 1ª publicação (a mais cedo).
export async function republicacaoDa(i) {
  const raiz = i.principal_id || i.id;
  const p = await linha(`SELECT data_disponibilizacao, data_publicacao FROM intimacoes
    WHERE (id = $1 OR principal_id = $1) AND NOT cancelada ORDER BY data_disponibilizacao, id LIMIT 1`, [raiz]);
  const republicada = !!p && String(p.data_disponibilizacao) < String(i.data_disponibilizacao);
  return {
    republicada,
    primeira_disponibilizacao: republicada ? p.data_disponibilizacao : i.data_disponibilizacao,
    primeira_publicacao: republicada ? p.data_publicacao : i.data_publicacao,
    aviso_republicacao: republicada ? AVISO_REPUBLICACAO : null,
  };
}

export async function rotasIntimacoes(req, caminho, corpo, u, params) {
  const m = req.method;
  let r;
  if (!caminho.startsWith('/api/oabs') && !caminho.startsWith('/api/intimacoes')) return null;
  exigirJuridico(u);

  // ---------- OABs monitoradas ----------
  if (caminho === '/api/oabs' && m === 'GET') {
    const oabs = await linhas(`SELECT o.*, us.nome AS usuario_nome,
        (SELECT count(*) FROM intimacoes i WHERE i.oab_id = o.id AND i.lida_em IS NULL AND i.principal_id IS NULL) AS novas
      FROM oabs_monitoradas o LEFT JOIN usuarios us ON us.id = o.usuario_id WHERE o.ativo ORDER BY o.uf, o.numero`);
    return [200, { oabs: oabs.map((o) => ({ ...o, consultando: consultandoDjen(`oab:${u.conta_id}:${o.id}`) })) }];
  }
  // OABs: atos de advogado (estagiário só lê as intimações dos processos liberados)
  if (caminho.startsWith('/api/oabs') && m !== 'GET') exigirAdvogado(u);
  if (caminho === '/api/oabs' && m === 'POST') {
    // aceita "123456/SP", "SP123456" ou { numero, uf }
    const bruto = String(corpo.oab || '').toUpperCase();
    const numero = soDigitos(corpo.numero ?? bruto).replace(/^0+/, '');
    const uf = String(corpo.uf || bruto.replace(/[^A-Z]/g, '')).toUpperCase();
    if (!numero || numero.length > 7 || !UFS.has(uf)) falha(400, 'Informe a OAB como número e UF (ex.: 123456/SP).');
    let usuarioId = inteiro(corpo.usuario_id, { campo: 'advogado(a)' }) ?? u.id;
    if (u.papel !== 'dono' && usuarioId !== u.id) falha(403, 'Você só pode cadastrar a sua própria OAB.');
    usuarioId = await exigirMembro(usuarioId, u.conta_id);
    const o = await linha(`INSERT INTO oabs_monitoradas (numero, uf, usuario_id) VALUES ($1, $2, $3)
      ON CONFLICT (conta_id, numero, uf) DO UPDATE SET ativo = true, usuario_id = EXCLUDED.usuario_id, proxima_consulta = now()
      RETURNING *`, [numero, uf, usuarioId]);
    // 1ª consulta em segundo plano (últimos 30 dias; as dos últimos 5 dias entram como novas)
    const consultando = emSegundoPlano(`oab:${u.conta_id}:${o.id}`, () => consultarOab(u.conta_id, o.id, { manual: true }));
    return [201, { oab: o, consultando }];
  }
  if ((r = caminho.match(/^\/api\/oabs\/(\d+)$/)) && m === 'DELETE') {
    // só o responsável pelo escritório ou o titular da OAB desliga o monitoramento
    const o = await linha('UPDATE oabs_monitoradas SET ativo = false WHERE id = $1 AND ($2::boolean OR usuario_id = $3) RETURNING id', [Number(r[1]), u.papel === 'dono', u.id]);
    if (!o) falha(404, 'OAB não encontrada.');
    return [200, { ok: true }];
  }
  if ((r = caminho.match(/^\/api\/oabs\/(\d+)\/consultar$/)) && m === 'POST') {
    const o = await linha(`SELECT id, consultado_em > now() - interval '5 minutes' AS recente FROM oabs_monitoradas WHERE id = $1 AND ativo`, [Number(r[1])]);
    if (!o) falha(404, 'OAB não encontrada.');
    if (consultandoDjen(`oab:${u.conta_id}:${o.id}`)) return [202, { em_andamento: true, mensagem: 'Consulta em andamento.' }];
    if (o.recente) falha(429, 'Esta OAB acabou de ser consultada. Tente de novo em 5 minutos (limite do DJEN).');
    emSegundoPlano(`oab:${u.conta_id}:${o.id}`, () => consultarOab(u.conta_id, o.id, { manual: true }));
    return [202, { em_andamento: true }];
  }

  // ---------- intimações ----------
  if (caminho === '/api/intimacoes' && m === 'GET') {
    const f = ['NOT i.cancelada'];
    if (!booleano(params.get('copias'), false)) f.push('i.principal_id IS NULL'); // ?copias=1 mostra as repetidas também
    const vals = [];
    if (booleano(params.get('novas'), false)) f.push('i.lida_em IS NULL');
    const proc = inteiro(params.get('processo'), { campo: 'processo' });
    if (proc) { vals.push(proc); f.push(`i.processo_id = $${vals.length}`); }
    const oab = inteiro(params.get('oab'), { campo: 'oab' });
    if (oab) { vals.push(oab); f.push(`i.oab_id = $${vals.length}`); }
    if (booleano(params.get('sem_processo'), false)) f.push('i.processo_id IS NULL');
    const desde = data(params.get('desde'), { campo: 'desde' });
    if (desde) { vals.push(desde); f.push(`i.data_disponibilizacao >= $${vals.length}`); }
    const limite = inteiro(params.get('limite'), { campo: 'limite', max: 500 }) || 100;
    return [200, { intimacoes: await linhas(`SELECT ${RESUMO} FROM intimacoes i WHERE ${f.join(' AND ')}
      ORDER BY i.data_disponibilizacao DESC, i.id DESC LIMIT ${limite}`, vals) }];
  }

  if (caminho === '/api/intimacoes/lidas' && m === 'POST') {
    // marcar como lida tira do Radar: só advogado, e sempre dizendo quais (nunca "todas" por engano)
    exigirAdvogado(u);
    if (!Array.isArray(corpo.ids) || !corpo.ids.length || corpo.ids.length > 500) falha(400, 'ids: lista com as intimações a marcar (até 500).');
    const ids = corpo.ids.map((x) => inteiro(x, { campo: 'id', obrigatorio: true }));
    const n = (await query('UPDATE intimacoes SET lida_em = now(), lida_por = $1 WHERE lida_em IS NULL AND id = ANY($2)', [u.id, ids])).rowCount;
    return [200, { marcadas: n, saiu_do_radar: true }];
  }

  if ((r = caminho.match(/^\/api\/intimacoes\/(\d+)(?:\/(lida|prazo|cadastrar-processo|certidao))?$/))) {
    const id = Number(r[1]);
    // não lê o PDF da certidão (bytea pesado) no detalhe: só diz se já foi arquivada (tem_certidao)
    const i = await linha(`SELECT ${await colunasSemCertidao()}, certidao IS NOT NULL AS tem_certidao FROM intimacoes WHERE id = $1`, [id]);
    if (!i) falha(404, 'Intimação não encontrada.');

    // certidão (comprovante oficial em PDF): baixa do DJEN na 1ª vez e arquiva; depois serve o arquivo
    if (r[2] === 'certidao' && m === 'GET') {
      const c = await certidaoDaIntimacao(u.conta_id, id);
      if (!c.ok) falha(c.status || 502, c.erro);
      const bytes = Buffer.isBuffer(c.bytes) ? c.bytes : Buffer.from(c.bytes);
      const nome = `certidao-${String(c.numero_cnj || id).replace(/[^\w.-]/g, '-')}.pdf`;
      return [200, { __binario: bytes, contentType: c.mime || 'application/pdf', filename: nome, inline: false }];
    }

    if (!r[2] && m === 'GET') {
      const prazos = await linhas('SELECT id, descricao, vencimento, situacao FROM prazos WHERE intimacao_id = $1', [id]);
      const rep = await republicacaoDa(i);
      const sugerido = prazos.length ? null : {
        ...sugerirPrazoIntimacao(i),
        // republicada: conta da 1ª publicação (o prazo pode já estar correndo desde ela)
        inicio: rep.primeira_publicacao,
        ...(rep.republicada ? { republicada: true, aviso: `${AVISO_REPUBLICACAO} Início sugerido pela 1ª publicação (${rep.primeira_publicacao}); a desta é ${i.data_publicacao}.` } : {}),
      };
      return [200, { intimacao: { ...i, ...rep }, prazos, prazo_sugerido: sugerido }];
    }
    if (r[2] === 'lida' && m === 'POST') {
      await query('UPDATE intimacoes SET lida_em = COALESCE(lida_em, now()), lida_por = COALESCE(lida_por, $2) WHERE id = $1', [id, u.id]);
      return [200, { id, saiu_do_radar: true }];
    }
    if (r[2] === 'prazo' && m === 'POST') {
      exigirAdvogado(u);
      const sug = sugerirPrazoIntimacao(i);
      const dias = inteiro(corpo.dias, { campo: 'dias', max: 3650 }) ?? sug.dias;
      const uteis = booleano(corpo.dias_uteis, sug.dias_uteis);
      // prazo conta da PUBLICAÇÃO (1º dia útil após a disponibilização); calcularVencimento pula o dia de início.
      // Republicada: sem início informado, conta da 1ª publicação (a mesma base do prazo_sugerido do detalhe)
      const rep = await republicacaoDa(i);
      const inicio = data(corpo.inicio, { campo: 'início' }) ?? rep.primeira_publicacao;
      // tribunal: o do processo cadastrado; sem processo, a sigla que o DJEN informou na comunicação (TJES → tjes)
      const tribunal = (i.processo_id ? (await linha('SELECT tribunal FROM processos WHERE id = $1', [i.processo_id]))?.tribunal : null)
        || String(i.sigla_tribunal || '').toLowerCase() || null;
      const calendario = tribunal ? await calendarioDoTribunal(tribunal, anosDoPrazo(inicio, dias)) : null;
      const vencimento = calcularVencimento(inicio, dias, { diasUteis: uteis, feriados: (await lerAjustes()).feriados, calendario });
      const descricao = texto(corpo.descricao, { campo: 'descrição', max: 300 }) || sug.descricao;
      const resp = i.processo_id ? (await linha('SELECT responsavel_id FROM processos WHERE id = $1', [i.processo_id]))?.responsavel_id : null;
      const responsavel = await exigirMembro(inteiro(corpo.responsavel_id, { campo: 'responsável' }) ?? resp ?? u.id, u.conta_id);
      const prazo = await transacao(async () => {
        const z = await linha(`INSERT INTO prazos (processo_id, intimacao_id, descricao, inicio, dias, dias_uteis, vencimento, responsavel_id, criado_por)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`, [i.processo_id, id, descricao, inicio, dias, uteis, vencimento, responsavel, u.id]);
        await query('UPDATE intimacoes SET lida_em = COALESCE(lida_em, now()), lida_por = COALESCE(lida_por, $2) WHERE id = $1', [id, u.id]);
        return z;
      });
      const obsRep = rep.republicada ? ` Republicação: a 1ª disponibilização foi em ${rep.primeira_disponibilizacao} (publicada em ${rep.primeira_publicacao}).` : '';
      return [201, { prazo, base_sugerida: sug.base, aviso_republicacao: rep.aviso_republicacao, avisos: avisosDoCalendario(calendario, tribunal, inicio, vencimento), observacao: `Disponibilizada em ${i.data_disponibilizacao}, publicada em ${i.data_publicacao}; o prazo começa no 1º dia útil seguinte ao início (${inicio}).${obsRep} Vencimento estimado: confira no tribunal.` }];
    }
    if (r[2] === 'cadastrar-processo' && m === 'POST') {
      exigirAdvogado(u);
      return null; // tratado em rotas-processos (precisa do cadastro de processo)
    }
  }
  if (caminho === '/api/intimacoes/situacao' && m === 'GET') return [200, { rotina: estadoDjen() }];
  return null;
}


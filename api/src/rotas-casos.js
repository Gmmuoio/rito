// Rotas de Casos (Issue #58, fase 1): Cliente → Caso → Processos.
// O caso é a base do lançamento de horas e da cobrança nas próximas fases.
// Ver: equipe jurídica (estagiário inclusive). Criar/alterar/ligar processos: advogado.
// A lista de processos de um caso passa pela RLS de processos: cada pessoa só vê os processos que já via antes.
import { linha, linhas, query, transacao } from './db.js';
import { data, falha, inteiro, opcao, texto } from './http.js';
import { exigirAdvogado, exigirJuridico, exigirMembro } from './auth.js';
import { hoje } from './datas.js';
import { registrarAuditoria } from './auditoria.js';

const SITUACOES = ['ativo', 'encerrado'];

// processos_qtd conta só os processos visíveis para quem pergunta (RLS)
const SELECT_CASO = `SELECT k.*, c.nome AS cliente_nome, r.nome AS responsavel_nome,
    (SELECT count(*) FROM processos p WHERE p.caso_id = k.id)::int AS processos_qtd
  FROM casos k
  JOIN clientes c ON c.id = k.cliente_id
  LEFT JOIN usuarios r ON r.id = k.responsavel_id`;

function formatarCaso(k) {
  return {
    id: k.id,
    cliente_id: k.cliente_id,
    cliente_nome: k.cliente_nome || null,
    titulo: k.titulo,
    codigo: k.codigo,
    area: k.area,
    responsavel_id: k.responsavel_id,
    responsavel_nome: k.responsavel_nome || null,
    situacao: k.situacao,
    aberto_em: k.aberto_em ? String(k.aberto_em).slice(0, 10) : null,
    encerrado_em: k.encerrado_em ? String(k.encerrado_em).slice(0, 10) : null,
    observacoes: k.observacoes,
    processos_qtd: Number(k.processos_qtd || 0),
    criado_em: k.criado_em,
    atualizado_em: k.atualizado_em,
  };
}

// só IDs e estados na auditoria (sem título/observações, que podem ter dado pessoal)
const resumoAuditoria = (k) => ({ caso_id: k.id, cliente_id: k.cliente_id, responsavel_id: k.responsavel_id, situacao: k.situacao, encerrado_em: k.encerrado_em });

async function buscarCaso(id) {
  const k = await linha(`${SELECT_CASO} WHERE k.id = $1`, [id]);
  if (!k) falha(404, 'Caso não encontrado.');
  return formatarCaso(k);
}

export async function rotasCasos(req, caminho, corpo, u, params) {
  if (!caminho.startsWith('/api/casos')) return null;
  const m = req.method;
  let r;

  if (caminho === '/api/casos' && m === 'GET') {
    exigirJuridico(u);
    const vals = [];
    const where = [];
    const cli = inteiro(params.get('cliente'), { campo: 'cliente' });
    if (cli) { vals.push(cli); where.push(`k.cliente_id = $${vals.length}`); }
    const sit = opcao(params.get('situacao'), [...SITUACOES, 'todos'], { campo: 'situação', padrao: 'ativo' });
    if (sit !== 'todos') { vals.push(sit); where.push(`k.situacao = $${vals.length}`); }
    const busca = texto(params.get('busca'), { campo: 'busca', max: 100 });
    if (busca) {
      vals.push(`%${busca.toLowerCase()}%`);
      where.push(`(lower(k.titulo) LIKE $${vals.length} OR lower(coalesce(k.codigo, '')) LIKE $${vals.length} OR lower(c.nome) LIKE $${vals.length})`);
    }
    const rows = await linhas(
      `${SELECT_CASO} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY k.situacao = 'ativo' DESC, k.aberto_em DESC, k.id DESC LIMIT 300`,
      vals,
    );
    return [200, { casos: rows.map(formatarCaso) }];
  }

  if (caminho === '/api/casos' && m === 'POST') {
    exigirAdvogado(u);
    const clienteId = inteiro(corpo.cliente_id, { campo: 'o cliente', obrigatorio: true });
    if (!(await linha('SELECT 1 FROM clientes WHERE id = $1', [clienteId]))) falha(400, 'Cliente não encontrado.');
    const titulo = texto(corpo.titulo, { campo: 'o título do caso', max: 200, obrigatorio: true });
    const codigo = texto(corpo.codigo, { campo: 'o código da pasta', max: 50 });
    const area = texto(corpo.area, { campo: 'a área', max: 80 });
    const responsavelId = await exigirMembro(inteiro(corpo.responsavel_id, { campo: 'responsável' }) ?? u.id, u.conta_id);
    const abertoEm = data(corpo.aberto_em, { campo: 'data de abertura' }) || hoje();
    const observacoes = texto(corpo.observacoes, { campo: 'observações', max: 2000 });
    const novo = await linha(
      `INSERT INTO casos (cliente_id, titulo, codigo, area, responsavel_id, aberto_em, observacoes, criado_por)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [clienteId, titulo, codigo, area, responsavelId, abertoEm, observacoes, u.id],
    );
    const caso = await buscarCaso(novo.id);
    await registrarAuditoria({ usuario: u, acao: 'caso.criar', entidade: 'caso', entidadeId: caso.id, depois: resumoAuditoria(caso), req });
    return [201, { caso }];
  }

  if ((r = caminho.match(/^\/api\/casos\/(\d+)$/))) {
    const id = Number(r[1]);
    if (m === 'GET') {
      exigirJuridico(u);
      const caso = await buscarCaso(id);
      const processos = await linhas(
        `SELECT p.id, p.numero_cnj, p.tribunal, p.classe, p.arquivado_em, p.responsavel_id
         FROM processos p WHERE p.caso_id = $1 ORDER BY p.arquivado_em NULLS FIRST, p.id DESC`,
        [id],
      );
      return [200, { caso, processos }];
    }
    if (m === 'PATCH') {
      exigirAdvogado(u);
      const antes = await buscarCaso(id);
      const sets = [];
      const vals = [id];
      const definir = (col, v) => { vals.push(v); sets.push(`${col} = $${vals.length}`); };
      if (corpo.titulo !== undefined) definir('titulo', texto(corpo.titulo, { campo: 'o título do caso', max: 200, obrigatorio: true }));
      if (corpo.codigo !== undefined) definir('codigo', texto(corpo.codigo, { campo: 'o código da pasta', max: 50 }));
      if (corpo.area !== undefined) definir('area', texto(corpo.area, { campo: 'a área', max: 80 }));
      if (corpo.observacoes !== undefined) definir('observacoes', texto(corpo.observacoes, { campo: 'observações', max: 2000 }));
      if (corpo.responsavel_id !== undefined) {
        definir('responsavel_id', await exigirMembro(inteiro(corpo.responsavel_id, { campo: 'responsável' }), u.conta_id));
      }
      if (corpo.situacao !== undefined) {
        const sit = opcao(corpo.situacao, SITUACOES, { campo: 'situação' });
        definir('situacao', sit);
        if (sit === 'encerrado' && antes.situacao !== 'encerrado') {
          const enc = data(corpo.encerrado_em, { campo: 'data de encerramento' }) || hoje();
          if (enc < antes.aberto_em) falha(400, 'A data de encerramento não pode ser antes da abertura.');
          definir('encerrado_em', enc);
        }
        if (sit === 'ativo') definir('encerrado_em', null);
      }
      if (!sets.length) falha(400, 'Nada para alterar.');
      sets.push('atualizado_em = now()');
      await query(`UPDATE casos SET ${sets.join(', ')} WHERE id = $1`, vals);
      const caso = await buscarCaso(id);
      await registrarAuditoria({ usuario: u, acao: 'caso.editar', entidade: 'caso', entidadeId: id, antes: resumoAuditoria(antes), depois: resumoAuditoria(caso), req });
      return [200, { caso }];
    }
  }

  // ligar um processo ao caso (um processo pertence a um caso só)
  if ((r = caminho.match(/^\/api\/casos\/(\d+)\/processos$/)) && m === 'POST') {
    exigirAdvogado(u);
    const id = Number(r[1]);
    const caso = await buscarCaso(id);
    if (caso.situacao === 'encerrado') falha(400, 'Caso encerrado. Reabra o caso para ligar processos.');
    const processoId = inteiro(corpo.processo_id, { campo: 'o processo', obrigatorio: true });
    const mover = corpo.mover === true;
    const resultado = await transacao(async () => {
      const p = await linha('SELECT id, caso_id FROM processos WHERE id = $1 FOR UPDATE', [processoId]);
      if (!p) falha(404, 'Processo não encontrado.');
      if (p.caso_id === id) return { ja: true };
      if (p.caso_id && !mover) falha(409, 'Este processo já está em outro caso. Envie "mover": true para trocar.', { caso_atual_id: p.caso_id });
      // o cliente do caso precisa ser parte do processo (quando o processo já tem clientes ligados)
      const partes = await linhas('SELECT cliente_id FROM processo_clientes WHERE processo_id = $1', [processoId]);
      if (partes.length && !partes.some((x) => x.cliente_id === caso.cliente_id)) {
        falha(400, 'O cliente deste caso não está ligado ao processo. Ligue o cliente ao processo antes.');
      }
      await query('UPDATE processos SET caso_id = $2 WHERE id = $1', [processoId, id]);
      return { ja: false, de: p.caso_id };
    });
    if (!resultado.ja) {
      await registrarAuditoria({ usuario: u, acao: 'caso.ligar_processo', entidade: 'caso', entidadeId: id, antes: { processo_id: processoId, caso_id: resultado.de }, depois: { processo_id: processoId, caso_id: id }, req });
    }
    return [200, { caso: await buscarCaso(id) }];
  }

  if ((r = caminho.match(/^\/api\/casos\/(\d+)\/processos\/(\d+)$/)) && m === 'DELETE') {
    exigirAdvogado(u);
    const id = Number(r[1]);
    const processoId = Number(r[2]);
    await buscarCaso(id);
    const solto = await linha('UPDATE processos SET caso_id = NULL WHERE id = $1 AND caso_id = $2 RETURNING id', [processoId, id]);
    if (!solto) falha(404, 'Este processo não está neste caso.');
    await registrarAuditoria({ usuario: u, acao: 'caso.soltar_processo', entidade: 'caso', entidadeId: id, antes: { processo_id: processoId, caso_id: id }, depois: { processo_id: processoId, caso_id: null }, req });
    return [200, { caso: await buscarCaso(id) }];
  }

  return null;
}

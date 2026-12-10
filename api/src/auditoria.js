// Trilha de auditoria somente-inclusão (Issue #27).
// Tabela protegida por RLS e trigger no banco (bloqueia UPDATE e DELETE).
import { linhas, query } from './db.js';
import { inteiro, texto } from './http.js';
import { exigirDono, ipDe } from './auth.js';

export async function registrarAuditoria({ usuario, acao, entidade, entidadeId = null, antes = null, depois = null, req = null, obrigatoria = false }) {
  try {
    await query(
      `INSERT INTO auditoria (usuario_id, usuario_nome, acao, entidade, entidade_id, antes, depois, ip)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        usuario?.id ?? null,
        usuario?.nome ?? null,
        String(acao).slice(0, 80),
        String(entidade).slice(0, 80),
        entidadeId != null ? String(entidadeId).slice(0, 80) : null,
        antes ? JSON.stringify(antes) : null,
        depois ? JSON.stringify(depois) : null,
        req ? ipDe(req).slice(0, 60) : null,
      ],
    );
  } catch (e) {
    console.error('Falha ao gravar auditoria:', e.message);
    if (obrigatoria) throw e;
  }
}

export async function rotasAuditoria(req, caminho, _corpo, u, params) {
  if (caminho === '/api/auditoria' && req.method === 'GET') {
    exigirDono(u);
    const entidade = texto(params.get('entidade'), { campo: 'entidade', max: 60 });
    const limite = inteiro(params.get('limite'), { campo: 'limite', min: 1, max: 500 }) || 100;
    const vals = [];
    const where = [];
    if (entidade) {
      vals.push(entidade);
      where.push(`entidade = $${vals.length}`);
    }
    const registros = await linhas(
      `SELECT id, usuario_id, usuario_nome, acao, entidade, entidade_id, antes, depois, ip, criado_em
       FROM auditoria
       ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY criado_em DESC, id DESC
       LIMIT ${limite}`,
      vals,
    );
    return [200, { registros }];
  }
  return null;
}

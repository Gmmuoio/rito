// Ajustes do escritório: limites do Radar e feriados locais (usados na contagem de prazos).
import { linha, query } from './db.js';
import { falha } from './http.js';
import { LIMITES_PADRAO } from './urgencia.js';
import { dataValida } from './datas.js';

export async function lerAjustes() {
  const r = await linha('SELECT dados FROM ajustes');
  const d = r?.dados || {};
  return { limites: { ...LIMITES_PADRAO, ...(d.limites || {}) }, feriados: Array.isArray(d.feriados) ? d.feriados : [] };
}

export async function rotasAjustes(req, caminho, corpo, u) {
  if (caminho !== '/api/ajustes') return null;
  if (req.method === 'GET') return [200, { ...(await lerAjustes()), padrao: { limites: LIMITES_PADRAO } }];
  if (req.method === 'PUT') {
    if (u.papel !== 'dono') falha(403, 'Só o responsável pelo escritório muda os ajustes.');
    const atual = await lerAjustes();
    const limites = { ...atual.limites };
    for (const [k, v] of Object.entries(corpo.limites || {})) {
      if (!(k in LIMITES_PADRAO)) falha(400, `Ajuste desconhecido: ${k}.`);
      if (!Number.isInteger(v) || v < 0 || v > 720) falha(400, `${k} precisa ser um número inteiro entre 0 e 720.`);
      limites[k] = v;
    }
    let feriados = atual.feriados;
    if (corpo.feriados !== undefined) {
      if (!Array.isArray(corpo.feriados) || corpo.feriados.length > 200 || !corpo.feriados.every(dataValida)) {
        falha(400, 'feriados precisa ser uma lista de datas AAAA-MM-DD (até 200).');
      }
      feriados = [...new Set(corpo.feriados)].sort();
    }
    await query(`INSERT INTO ajustes (dados) VALUES ($1)
      ON CONFLICT (conta_id) DO UPDATE SET dados = EXCLUDED.dados, atualizado_em = LOCALTIMESTAMP(0)`, [JSON.stringify({ limites, feriados })]);
    return [200, await lerAjustes()];
  }
  return null;
}

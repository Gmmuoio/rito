// Ajustes do escritório: limites do Radar e feriados locais (usados na contagem de prazos).
import { linha, query, FUSO } from './db.js';
import { falha } from './http.js';
import { LIMITES_PADRAO } from './urgencia.js';
import { dataValida } from './datas.js';
import { ufValida, fusoDaUF, fusoValido } from './fusos.js';

// uf: estado do escritório (opcional). fuso: o escolhido; sem ele, o da UF; sem UF, o do servidor (APP_TIMEZONE).
export async function lerAjustes() {
  const r = await linha('SELECT dados FROM ajustes');
  const d = r?.dados || {};
  const uf = ufValida(d.uf) ? d.uf : null;
  const fuso = fusoValido(d.fuso) ? d.fuso : (uf ? fusoDaUF(uf) : FUSO);
  return { limites: { ...LIMITES_PADRAO, ...(d.limites || {}) }, feriados: Array.isArray(d.feriados) ? d.feriados : [], uf, fuso };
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
    // uf: null apaga. fuso: null volta ao fuso da UF (ou do servidor).
    let uf = atual.uf;
    let fusoEscolhido = (await linha('SELECT dados FROM ajustes'))?.dados?.fuso ?? null;
    if (corpo.uf !== undefined) {
      if (corpo.uf !== null && !ufValida(corpo.uf)) falha(400, 'uf precisa ser a sigla do estado, como SP ou AC.');
      uf = corpo.uf;
    }
    if (corpo.fuso !== undefined) {
      if (corpo.fuso !== null && !fusoValido(corpo.fuso)) falha(400, 'fuso precisa ser um nome válido, como America/Rio_Branco.');
      fusoEscolhido = corpo.fuso;
    }
    await query(`INSERT INTO ajustes (dados) VALUES ($1)
      ON CONFLICT (conta_id) DO UPDATE SET dados = EXCLUDED.dados, atualizado_em = LOCALTIMESTAMP(0)`,
    [JSON.stringify({ limites, feriados, uf, fuso: fusoEscolhido })]);
    return [200, await lerAjustes()];
  }
  return null;
}

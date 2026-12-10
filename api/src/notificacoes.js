// Notificações (o sino do topo). Não têm tabela própria de eventos: são os itens do Radar da pessoa (já recortados
// pela equipe e pelo cargo, src/radar.js), mais as marcas de "lida" de cada um (migração 054).
//   GET  /api/notificacoes          itens + lida + nao_lidas
//   POST /api/notificacoes/lidas    { chaves?: string[] }  sem chaves = marca todas as que aparecem agora
import { linhas, query } from './db.js';
import { falha } from './http.js';
import { radarDe } from './radar.js';

const MAX_ITENS = 60;
export const chaveDe = (i) => `${i.id}|${i.quando || ''}`.slice(0, 200);

async function itensDe(u, req) {
  const radar = await radarDe(u, req, { de: 'todos', dias: 7 });
  return radar.itens.slice(0, MAX_ITENS);
}

export async function rotasNotificacoes(req, caminho, corpo, u) {
  if (caminho === '/api/notificacoes' && req.method === 'GET') {
    const itens = await itensDe(u, req);
    const chaves = itens.map(chaveDe);
    const lidas = new Set(chaves.length
      ? (await linhas('SELECT chave FROM notificacoes_lidas WHERE usuario_id = $1 AND chave = ANY($2::text[])', [u.id, chaves])).map((r) => r.chave)
      : []);
    const saida = itens.map((i) => ({ ...i, chave: chaveDe(i), lida: lidas.has(chaveDe(i)) }));
    return [200, { itens: saida, nao_lidas: saida.filter((i) => !i.lida).length }];
  }

  if (caminho === '/api/notificacoes/lidas' && req.method === 'POST') {
    let chaves;
    if (corpo.chaves === undefined) {
      chaves = (await itensDe(u, req)).map(chaveDe);
    } else {
      if (!Array.isArray(corpo.chaves) || corpo.chaves.length > 200 || !corpo.chaves.every((c) => typeof c === 'string' && c.length > 0 && c.length <= 200)) {
        falha(400, 'chaves inválidas (lista de até 200 textos).');
      }
      chaves = [...new Set(corpo.chaves)];
    }
    if (chaves.length) {
      await query(`INSERT INTO notificacoes_lidas (usuario_id, chave) SELECT $1, unnest($2::text[]) ON CONFLICT DO NOTHING`, [u.id, chaves]);
    }
    // marca velha não serve para nada (o item já saiu do Radar): limpa as da pessoa com mais de 60 dias
    await query(`DELETE FROM notificacoes_lidas WHERE usuario_id = $1 AND lida_em < now() - interval '60 days'`, [u.id]);
    return [200, { ok: true, marcadas: chaves.length }];
  }
  return null;
}

// Tipos de atividade (com texto modelo) e tipos de despesa (Issue #58): listas do escritório.
// Toda a equipe lê (as telas de lançamento usam); só quem gere a cobrança cria, edita e desativa.
// Na primeira leitura de cada escritório a lista nasce com os tipos padrão. Não há exclusão: desativar
// tira o tipo das opções de lançamento sem apagar o histórico.
import { linha, linhas, query, transacao } from './db.js';
import { booleano, falha, inteiro, texto } from './http.js';
import { registrarAuditoria } from './auditoria.js';
import { exigirPermissao } from './rotas-cobranca.js';

export const ATIVIDADES_PADRAO = [
  ['Reunião com cliente', 'Reunião com o cliente para tratar de '],
  ['Reunião interna', 'Reunião interna da equipe sobre '],
  ['Atendimento telefônico', 'Ligação com o cliente sobre '],
  ['E-mails e mensagens', 'Análise e resposta de e-mails/mensagens sobre '],
  ['Análise de documentos', 'Análise dos documentos enviados pelo cliente: '],
  ['Pesquisa jurídica', 'Pesquisa de legislação, doutrina e jurisprudência sobre '],
  ['Elaboração de peça', 'Elaboração de '],
  ['Parecer', 'Elaboração de parecer sobre '],
  ['Audiência', 'Participação em audiência '],
  ['Diligência', 'Diligência em '],
  ['Deslocamento', 'Deslocamento até '],
];
export const DESPESAS_PADRAO = [
  'Custas judiciais', 'Cópias e impressões', 'Correios', 'Cartório', 'Deslocamento (km, táxi, aplicativo)',
  'Passagem', 'Hospedagem', 'Alimentação', 'Honorários de perito', 'Outras',
];

const CATALOGOS = {
  atividade: { tabela: 'tipos_atividade', rota: '/api/tipos-atividade', chave: 'tipos', item: 'tipo', comModelo: true },
  despesa: { tabela: 'tipos_despesa', rota: '/api/tipos-despesa', chave: 'tipos', item: 'tipo', comModelo: false },
};

// cria os padrões uma vez por escritório (trava por conta: duas primeiras leituras simultâneas não duplicam)
async function garantirPadroes(cat) {
  if (await linha(`SELECT 1 FROM ${cat.tabela} LIMIT 1`)) return;
  await transacao(async () => {
    await query(`SELECT pg_advisory_xact_lock(5802, conta_atual())`);
    if (await linha(`SELECT 1 FROM ${cat.tabela} LIMIT 1`)) return;
    const padroes = cat.comModelo ? ATIVIDADES_PADRAO : DESPESAS_PADRAO.map((n) => [n, null]);
    let ordem = 0;
    for (const [nome, modelo] of padroes) {
      ordem += 10;
      if (cat.comModelo) await query('INSERT INTO tipos_atividade (nome, modelo, ordem) VALUES ($1, $2, $3)', [nome, modelo, ordem]);
      else await query('INSERT INTO tipos_despesa (nome, ordem) VALUES ($1, $2)', [nome, ordem]);
    }
  });
}

function nomeRepetido(e) {
  if (e?.code === '23505') falha(409, 'Já existe um tipo com esse nome.');
  throw e;
}

export async function rotasCatalogos(req, caminho, corpo, u, params) {
  const cat = Object.values(CATALOGOS).find((c) => caminho === c.rota || caminho.startsWith(`${c.rota}/`));
  if (!cat) return null;
  const m = req.method;
  let r;

  if (caminho === cat.rota && m === 'GET') {
    await garantirPadroes(cat);
    const todos = params.get('todos') === '1';
    const tipos = await linhas(`SELECT * FROM ${cat.tabela} ${todos ? '' : 'WHERE ativo'} ORDER BY ordem, nome`);
    return [200, { tipos }];
  }

  if (caminho === cat.rota && m === 'POST') {
    await exigirPermissao(u, 'gerir_cobranca');
    await garantirPadroes(cat);
    const nome = texto(corpo.nome, { campo: 'o nome do tipo', max: 80, obrigatorio: true });
    const modelo = cat.comModelo ? texto(corpo.modelo, { campo: 'o texto modelo', max: 2000 }) : null;
    const ordem = inteiro(corpo.ordem, { campo: 'a ordem', min: 0, max: 100000 }) ?? Number((await linha(`SELECT COALESCE(max(ordem), 0) + 10 AS o FROM ${cat.tabela}`)).o);
    const tipo = await linha(
      cat.comModelo
        ? 'INSERT INTO tipos_atividade (nome, modelo, ordem) VALUES ($1, $2, $3) RETURNING *'
        : 'INSERT INTO tipos_despesa (nome, ordem) VALUES ($1, $2) RETURNING *',
      cat.comModelo ? [nome, modelo, ordem] : [nome, ordem],
    ).catch(nomeRepetido);
    await registrarAuditoria({ usuario: u, acao: `${cat.tabela}.criar`, entidade: cat.tabela, entidadeId: tipo.id, depois: tipo, req });
    return [201, { tipo }];
  }

  if ((r = caminho.match(new RegExp(`^${cat.rota}/(\\d+)$`))) && m === 'PATCH') {
    await exigirPermissao(u, 'gerir_cobranca');
    const id = Number(r[1]);
    const antes = await linha(`SELECT * FROM ${cat.tabela} WHERE id = $1`, [id]);
    if (!antes) falha(404, 'Tipo não encontrado.');
    const sets = [];
    const vals = [id];
    const definir = (col, v) => { vals.push(v); sets.push(`${col} = $${vals.length}`); };
    if (corpo.nome !== undefined) definir('nome', texto(corpo.nome, { campo: 'o nome do tipo', max: 80, obrigatorio: true }));
    if (cat.comModelo && corpo.modelo !== undefined) definir('modelo', texto(corpo.modelo, { campo: 'o texto modelo', max: 2000 }));
    if (corpo.ativo !== undefined) definir('ativo', booleano(corpo.ativo, true));
    if (corpo.ordem !== undefined) definir('ordem', inteiro(corpo.ordem, { campo: 'a ordem', min: 0, max: 100000, obrigatorio: true }));
    if (!sets.length) falha(400, 'Nada para alterar.');
    const tipo = await linha(`UPDATE ${cat.tabela} SET ${sets.join(', ')} WHERE id = $1 RETURNING *`, vals).catch(nomeRepetido);
    await registrarAuditoria({ usuario: u, acao: `${cat.tabela}.editar`, entidade: cat.tabela, entidadeId: id, antes, depois: tipo, req });
    return [200, { tipo }];
  }

  return null;
}

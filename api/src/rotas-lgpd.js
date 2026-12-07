// LGPD (Issue #30): exportar dados completos de um cliente e anonimizar/excluir a pedido, com auditoria.
// Em escritórios de advocacia há dever legal de guarda de autos e registros fiscais, então a exclusão
// anonimiza os dados pessoais de identificação/contato e desativa o cadastro, preservando a integridade processual.
import { linha, linhas, query } from './db.js';
import { booleano, falha } from './http.js';
import { exigirDono } from './auth.js';
import { registrarAuditoria } from './auditoria.js';

export async function rotasLgpd(req, caminho, corpo, u) {
  let r;

  if ((r = caminho.match(/^\/api\/clientes\/(\d+)\/exportar$/)) && req.method === 'GET') {
    exigirDono(u);
    const id = Number(r[1]);
    const cliente = await linha('SELECT * FROM clientes WHERE id = $1', [id]);
    if (!cliente) falha(404, 'Cliente não encontrado.');
    const processos = await linhas(
      `SELECT p.id, p.numero_cnj, p.tribunal, p.classe, pc.polo, p.arquivado_em
       FROM processo_clientes pc JOIN processos p ON p.id = pc.processo_id WHERE pc.cliente_id = $1`,
      [id],
    );
    const prazos = await linhas(
      `SELECT id, descricao, vencimento, situacao, cumprido_em FROM prazos WHERE cliente_id = $1 ORDER BY vencimento`,
      [id],
    );
    const documentos_pendentes = await linhas(
      `SELECT id, descricao, ate, situacao, pedido_em, recebido_em FROM documentos_pendentes WHERE cliente_id = $1`,
      [id],
    );
    const documentos_arquivos = await linhas(
      `SELECT id, titulo, nome_arquivo, mime, tamanho_bytes, sha256, assinado, documento_pai_id, criado_em
       FROM documentos_arquivos WHERE cliente_id = $1 ORDER BY criado_em`,
      [id],
    );
    const honorarios = u.papel === 'dono'
      ? await linhas(`SELECT id, descricao, modalidade, valor_total_centavos, situacao, vencimento, criado_em FROM honorarios WHERE cliente_id = $1`, [id])
      : [];

    const pacote = {
      exportado_em: new Date().toISOString(),
      base_legal: 'LGPD art. 18 — portabilidade e acesso aos dados do titular',
      cliente,
      processos,
      prazos,
      documentos_pendentes,
      documentos_arquivos,
      honorarios,
    };
    await registrarAuditoria({
      usuario: u,
      acao: 'lgpd.exportar_cliente',
      entidade: 'cliente',
      entidadeId: id,
      depois: { processos: processos.length, documentos: documentos_arquivos.length },
      req,
    });
    return [200, pacote];
  }

  if ((r = caminho.match(/^\/api\/clientes\/(\d+)\/anonimizar$/)) && req.method === 'POST') {
    exigirDono(u);
    if (!booleano(corpo.confirmar, false)) falha(400, 'Confirme a anonimização enviando { "confirmar": true }.');
    const id = Number(r[1]);
    const antes = await linha('SELECT id, nome, tipo_pessoa, cpf_cnpj, telefone, email, endereco, ativo FROM clientes WHERE id = $1', [id]);
    if (!antes) falha(404, 'Cliente não encontrado.');
    const novoNome = `Titular anonimizado #${id}`;
    const depois = await linha(
      `UPDATE clientes
       SET nome = $2, cpf_cnpj = NULL, telefone = NULL, email = NULL, endereco = NULL,
           observacoes = 'Dados pessoais anonimizados a pedido do titular (LGPD art. 18). Registros processuais mantidos por dever legal de guarda.',
           whatsapp_autorizado = false, whatsapp_autorizado_em = NULL, ativo = false, atualizado_em = now()
       WHERE id = $1
       RETURNING id, nome, tipo_pessoa, ativo`,
      [id, novoNome],
    );
    await query(
      `UPDATE leads SET nome = $2, telefone = NULL, email = NULL, mensagem = '[anonimizado LGPD]' WHERE cliente_id = $1`,
      [id, novoNome],
    );
    await registrarAuditoria({
      usuario: u,
      acao: 'lgpd.anonimizar_cliente',
      entidade: 'cliente',
      entidadeId: id,
      antes: { cliente_id: antes.id, tipo_pessoa: antes.tipo_pessoa, ativo: antes.ativo },
      depois: { cliente_id: depois.id, ativo: depois.ativo },
      req,
    });
    return [200, {
      cliente: depois,
      mensagem: 'Dados cadastrais e de leads anonimizados (LGPD).',
      retidos_por_dever_legal: 'Autos/processos, arquivos assinados no cofre e lançamentos fiscais permanecem retidos por dever legal de guarda e sigilo da advocacia.',
    }];
  }

  return null;
}

-- Índices para as consultas novas do WhatsApp (revisão de desempenho da #64). As expressões são as MESMAS das consultas.

-- caixa de entrada: as 200 conversas mais recentes do escritório (antes: lia todas para ordenar)
CREATE INDEX IF NOT EXISTS wa_conversas_recentes
  ON wa_conversas (conta_id, (GREATEST(ultima_entrada_em, ultima_saida_em, criado_em)) DESC NULLS LAST);

-- detalhe do contato: processos em que o CPF/CNPJ ou o nome do cliente aparece nas partes (antes: varria todas as partes)
CREATE INDEX IF NOT EXISTS processo_partes_documento ON processo_partes (conta_id, documento) WHERE documento IS NOT NULL;
CREATE INDEX IF NOT EXISTS processo_partes_nome_norm
  ON processo_partes (conta_id, translate(lower(nome), 'áàâãäéèêëíìîïóòôõöúùûüç', 'aaaaaeeeeiiiiooooouuuuc'));

-- cliente pelo telefone (a cada mensagem recebida e no detalhe do contato): últimos 8 dígitos
CREATE INDEX IF NOT EXISTS clientes_tel8 ON clientes (conta_id, right(regexp_replace(telefone, '\D', '', 'g'), 8)) WHERE ativo;

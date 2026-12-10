-- Validação dos tokens: ao fim de cada teste ou coleta (pelo site ou pelo Rito Coletor), o relatório completo fica
-- salvo automaticamente (pedido, certificado sem a chave, computador, cada processo, cada linha do registro e o detalhe
-- técnico dos erros, com CPF/CNPJ mascarados), para conferir depois ou mandar a quem está ajudando a validar.
ALTER TABLE coleta_itens ADD COLUMN detalhe jsonb;     -- HTTP, tipo e trecho da resposta do tribunal quando dá erro

CREATE TABLE validacoes_token (
  id          serial PRIMARY KEY,
  conta_id    integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  usuario_id  integer NOT NULL,
  coleta_id   integer NOT NULL,
  tipo        text NOT NULL,
  modo        text NOT NULL,
  ok          boolean NOT NULL,
  resumo      text,
  relatorio   jsonb NOT NULL,
  criado_em   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  UNIQUE (conta_id, coleta_id),
  FOREIGN KEY (conta_id, coleta_id) REFERENCES coletas (conta_id, id) ON DELETE CASCADE
);
CREATE INDEX validacoes_token_conta ON validacoes_token (conta_id, id DESC);
ALTER TABLE validacoes_token ENABLE ROW LEVEL SECURITY;
ALTER TABLE validacoes_token FORCE ROW LEVEL SECURITY;
CREATE POLICY isolamento ON validacoes_token USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual());

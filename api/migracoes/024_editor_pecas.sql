-- Editor de peças (Parte 2): peças, histórico de versões, modelos do escritório e preferências de formatação.
-- O conteúdo é um documento em JSON (blocos e trechos de texto, validado em src/pecas.js): nada de HTML vindo do
-- navegador. A partir dele o Rito monta a tela, o .docx e o PDF, sempre com a formatação ABNT do escritório.

CREATE TABLE pecas (
  id              serial PRIMARY KEY,
  conta_id        integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  titulo          text NOT NULL,
  tipo            text NOT NULL DEFAULT 'peticao',
  processo_id     integer,
  cliente_id      integer,
  modelo_id       integer,
  conteudo        jsonb NOT NULL,
  versao          integer NOT NULL DEFAULT 1,      -- salvar exige a versão atual (duas pessoas editando não se sobrescrevem)
  situacao        text NOT NULL DEFAULT 'rascunho' CHECK (situacao IN ('rascunho', 'revisao', 'pronta', 'protocolada', 'arquivada')),
  criado_por      integer,
  atualizado_por  integer,
  criado_em       timestamptz NOT NULL DEFAULT now(),
  atualizado_em   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  FOREIGN KEY (conta_id, processo_id) REFERENCES processos (conta_id, id) ON DELETE SET NULL (processo_id),
  FOREIGN KEY (conta_id, cliente_id) REFERENCES clientes (conta_id, id) ON DELETE SET NULL (cliente_id),
  FOREIGN KEY (conta_id, criado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (criado_por),
  FOREIGN KEY (conta_id, atualizado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (atualizado_por)
);
CREATE INDEX pecas_lista ON pecas (conta_id, atualizado_em DESC);
CREATE INDEX pecas_processo ON pecas (conta_id, processo_id);

-- cada salvamento guarda a versão anterior (dá para ver e restaurar)
CREATE TABLE pecas_versoes (
  id          serial PRIMARY KEY,
  conta_id    integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  peca_id     integer NOT NULL,
  versao      integer NOT NULL,
  titulo      text NOT NULL,
  conteudo    jsonb NOT NULL,
  autor_id    integer,
  criado_em   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (peca_id, versao),
  FOREIGN KEY (conta_id, peca_id) REFERENCES pecas (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, autor_id) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (autor_id)
);

-- modelos criados pelo escritório (os modelos padrão ficam no código: src/pecas-modelos.js)
CREATE TABLE pecas_modelos (
  id          serial PRIMARY KEY,
  conta_id    integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  nome        text NOT NULL,
  tipo        text NOT NULL DEFAULT 'peticao',
  descricao   text,
  conteudo    jsonb NOT NULL,
  criado_por  integer,
  criado_em   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  FOREIGN KEY (conta_id, criado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (criado_por)
);
ALTER TABLE pecas ADD FOREIGN KEY (conta_id, modelo_id) REFERENCES pecas_modelos (conta_id, id) ON DELETE SET NULL (modelo_id);

-- preferências de formatação do escritório (fonte, margens, timbrado, cidade...)
CREATE TABLE pecas_config (
  conta_id    integer PRIMARY KEY DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  dados       jsonb NOT NULL DEFAULT '{}',
  atualizado_em timestamptz NOT NULL DEFAULT now()
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pecas', 'pecas_versoes', 'pecas_modelos', 'pecas_config'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
CREATE POLICY isolamento ON pecas_modelos USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual());
CREATE POLICY isolamento ON pecas_config USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual());
-- peça de um processo que a pessoa não vê também some (a regra dos processos fica no banco, migração 008)
CREATE POLICY isolamento ON pecas
  USING (conta_id = conta_atual() AND (processo_id IS NULL OR EXISTS (SELECT 1 FROM processos p WHERE p.id = processo_id)))
  WITH CHECK (conta_id = conta_atual());
CREATE POLICY isolamento ON pecas_versoes
  USING (conta_id = conta_atual() AND EXISTS (SELECT 1 FROM pecas p WHERE p.id = peca_id))
  WITH CHECK (conta_id = conta_atual());

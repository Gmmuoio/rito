-- Tipos de atividade (com texto modelo) e Despesas do caso (Issue #58).
-- Tipos de atividade e de despesa: listas do escritório, editadas por quem gere a cobrança; os padrões são
-- criados pela API na primeira leitura de cada escritório. Desativar em vez de excluir (histórico).
-- Despesa: lançada num caso (processo opcional), passa pela mesma revisão das horas; aprovada e reembolsável
-- entra na fatura; se o profissional pagou do bolso, o escritório controla o reembolso a ele.

CREATE TABLE tipos_atividade (
  id          serial PRIMARY KEY,
  conta_id    integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  nome        text NOT NULL CHECK (length(nome) BETWEEN 1 AND 80),
  modelo      text CHECK (modelo IS NULL OR length(modelo) <= 2000),
  ativo       boolean NOT NULL DEFAULT true,
  ordem       integer NOT NULL DEFAULT 0,
  criado_em   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id)
);
CREATE UNIQUE INDEX tipos_atividade_nome ON tipos_atividade (conta_id, lower(nome));

ALTER TABLE apontamentos ADD COLUMN tipo_atividade_id integer;
ALTER TABLE apontamentos ADD CONSTRAINT apontamentos_tipo_atividade_fk
  FOREIGN KEY (conta_id, tipo_atividade_id) REFERENCES tipos_atividade (conta_id, id) ON DELETE SET NULL (tipo_atividade_id);

CREATE TABLE tipos_despesa (
  id          serial PRIMARY KEY,
  conta_id    integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  nome        text NOT NULL CHECK (length(nome) BETWEEN 1 AND 80),
  ativo       boolean NOT NULL DEFAULT true,
  ordem       integer NOT NULL DEFAULT 0,
  criado_em   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id)
);
CREATE UNIQUE INDEX tipos_despesa_nome ON tipos_despesa (conta_id, lower(nome));

CREATE TABLE despesas (
  id                  serial PRIMARY KEY,
  conta_id            integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  caso_id             integer NOT NULL,
  processo_id         integer,
  usuario_id          integer NOT NULL,                 -- quem teve a despesa
  data                date NOT NULL DEFAULT CURRENT_DATE,
  tipo_despesa_id     integer,
  descricao           text NOT NULL CHECK (length(descricao) BETWEEN 1 AND 2000),
  valor_centavos      integer NOT NULL CHECK (valor_centavos > 0),
  reembolsavel        boolean NOT NULL DEFAULT true,    -- cobrar do cliente na fatura
  pago_por            text NOT NULL DEFAULT 'escritorio' CHECK (pago_por IN ('escritorio', 'profissional')),
  reembolso_situacao  text CHECK (reembolso_situacao IS NULL OR reembolso_situacao IN ('pendente', 'pago')),
  reembolsado_em      timestamptz,
  reembolsado_por     integer,
  comprovante_id      integer,
  situacao            text NOT NULL DEFAULT 'aberto' CHECK (situacao IN ('aberto', 'aprovado', 'glosado', 'faturado')),
  revisao_motivo      text,
  revisado_por        integer,
  revisado_em         timestamptz,
  fatura_id           integer,
  criado_por          integer,
  criado_em           timestamptz NOT NULL DEFAULT now(),
  atualizado_em       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  -- reembolso ao profissional só existe quando foi ele quem pagou
  CHECK (pago_por = 'profissional' OR reembolso_situacao IS NULL),
  FOREIGN KEY (conta_id, caso_id) REFERENCES casos (conta_id, id),
  FOREIGN KEY (conta_id, processo_id) REFERENCES processos (conta_id, id) ON DELETE SET NULL (processo_id),
  FOREIGN KEY (conta_id, usuario_id) REFERENCES usuarios (conta_id, id),
  FOREIGN KEY (conta_id, tipo_despesa_id) REFERENCES tipos_despesa (conta_id, id) ON DELETE SET NULL (tipo_despesa_id),
  FOREIGN KEY (conta_id, comprovante_id) REFERENCES documentos_arquivos (conta_id, id) ON DELETE SET NULL (comprovante_id),
  FOREIGN KEY (conta_id, revisado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (revisado_por),
  FOREIGN KEY (conta_id, reembolsado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (reembolsado_por),
  FOREIGN KEY (conta_id, criado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (criado_por),
  FOREIGN KEY (conta_id, fatura_id) REFERENCES faturas (conta_id, id) ON DELETE SET NULL (fatura_id)
);
CREATE INDEX despesas_caso ON despesas (conta_id, caso_id, data DESC);
CREATE INDEX despesas_usuario ON despesas (conta_id, usuario_id, data DESC);
CREATE INDEX despesas_fatura ON despesas (conta_id, fatura_id) WHERE fatura_id IS NOT NULL;

ALTER TABLE faturas ADD COLUMN valor_despesas_centavos bigint NOT NULL DEFAULT 0;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['tipos_atividade', 'tipos_despesa'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY isolamento ON %I USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual())', t);
  END LOOP;
END $$;

-- despesa em processo restrito só aparece para quem vê o processo (igual às horas)
ALTER TABLE despesas ENABLE ROW LEVEL SECURITY;
ALTER TABLE despesas FORCE ROW LEVEL SECURITY;
CREATE POLICY isolamento ON despesas
  USING (conta_id = conta_atual() AND (processo_id IS NULL OR EXISTS (SELECT 1 FROM processos p WHERE p.id = despesas.processo_id)))
  WITH CHECK (conta_id = conta_atual());

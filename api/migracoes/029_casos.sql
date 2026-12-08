-- Casos (Issue #58, fase 1): agrupam o trabalho feito para um cliente.
-- Cliente → Caso → Processos (0..N) e, nas próximas fases, lançamentos de horas e cobrança.
-- Um processo pertence a no máximo um caso; processo sem caso continua válido.

CREATE TABLE casos (
  id              serial PRIMARY KEY,
  conta_id        integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  cliente_id      integer NOT NULL,
  titulo          text NOT NULL,
  codigo          text,                        -- número da pasta interno do escritório (opcional)
  area            text,                        -- trabalhista, cível, tributário, consultivo...
  responsavel_id  integer,
  situacao        text NOT NULL DEFAULT 'ativo' CHECK (situacao IN ('ativo', 'encerrado')),
  aberto_em       date NOT NULL DEFAULT CURRENT_DATE,
  encerrado_em    date,
  observacoes     text,
  criado_por      integer,
  criado_em       timestamptz NOT NULL DEFAULT now(),
  atualizado_em   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  CHECK (encerrado_em IS NULL OR encerrado_em >= aberto_em),
  FOREIGN KEY (conta_id, cliente_id) REFERENCES clientes (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, responsavel_id) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (responsavel_id),
  FOREIGN KEY (conta_id, criado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (criado_por)
);
CREATE INDEX casos_conta_cliente ON casos (conta_id, cliente_id);
CREATE UNIQUE INDEX casos_codigo ON casos (conta_id, lower(codigo)) WHERE codigo IS NOT NULL;

ALTER TABLE casos ENABLE ROW LEVEL SECURITY;
ALTER TABLE casos FORCE ROW LEVEL SECURITY;
CREATE POLICY isolamento ON casos USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual());

-- processo → caso (opcional). Apagar o caso solta o processo, não apaga.
ALTER TABLE processos ADD COLUMN caso_id integer;
ALTER TABLE processos ADD CONSTRAINT processos_caso_fk
  FOREIGN KEY (conta_id, caso_id) REFERENCES casos (conta_id, id) ON DELETE SET NULL (caso_id);
CREATE INDEX processos_caso ON processos (conta_id, caso_id) WHERE caso_id IS NOT NULL;

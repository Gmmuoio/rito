-- Atendimento / CRM de WhatsApp multiequipe: setores de atendimento, atribuição de responsável,
-- status aberta/resolvida, contador de não lidas e notas internas privadas da equipe.
-- Numerada 034 para não colidir com #38 (011–023), #55 (024), #48 (025–027), #54 (028), #59 (029–032) nem Conexões (033).

CREATE TABLE IF NOT EXISTS wa_setores (
  id          serial PRIMARY KEY,
  conta_id    integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  nome        text NOT NULL,
  cor         text NOT NULL DEFAULT '#4f46e5',
  descricao   text,
  ordem       integer NOT NULL DEFAULT 0,
  ativo       boolean NOT NULL DEFAULT true,
  criado_em   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS wa_setores_nome_idx ON wa_setores (conta_id, lower(nome));

ALTER TABLE wa_conversas
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'aberta' CHECK (status IN ('aberta', 'resolvida'));
ALTER TABLE wa_conversas
  ADD COLUMN IF NOT EXISTS resolvida_em timestamptz;
ALTER TABLE wa_conversas
  ADD COLUMN IF NOT EXISTS setor_id integer;
ALTER TABLE wa_conversas
  ADD COLUMN IF NOT EXISTS responsavel_id integer;
ALTER TABLE wa_conversas
  ADD COLUMN IF NOT EXISTS nao_lidas integer NOT NULL DEFAULT 0 CHECK (nao_lidas >= 0);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'wa_conversas_setor_fk') THEN
    ALTER TABLE wa_conversas ADD CONSTRAINT wa_conversas_setor_fk
      FOREIGN KEY (conta_id, setor_id) REFERENCES wa_setores (conta_id, id) ON DELETE SET NULL (setor_id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'wa_conversas_responsavel_fk') THEN
    ALTER TABLE wa_conversas ADD CONSTRAINT wa_conversas_responsavel_fk
      FOREIGN KEY (conta_id, responsavel_id) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (responsavel_id);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS wa_conversas_status_setor ON wa_conversas (conta_id, status, setor_id);

CREATE TABLE IF NOT EXISTS wa_notas_internas (
  id            serial PRIMARY KEY,
  conta_id      integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  conversa_id   integer NOT NULL,
  usuario_id    integer,
  texto         text NOT NULL,
  criado_em     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  FOREIGN KEY (conta_id, conversa_id) REFERENCES wa_conversas (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, usuario_id) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (usuario_id)
);
CREATE INDEX IF NOT EXISTS wa_notas_internas_conversa ON wa_notas_internas (conta_id, conversa_id, id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['wa_setores', 'wa_notas_internas'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'isolamento') THEN
      EXECUTE format('CREATE POLICY isolamento ON %I USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual())', t);
    END IF;
  END LOOP;
END $$;

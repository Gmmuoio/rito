-- Site do escritório (a landing): textos e fotos que o responsável preenche em Configurações › Site.
-- A landing lê pela rota pública /api/publico/site/:conta (só o que está aqui; nada de cliente nem processo).
CREATE TABLE IF NOT EXISTS site_escritorio (
  conta_id      integer PRIMARY KEY DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  dados         jsonb NOT NULL DEFAULT '{}'::jsonb,
  atualizado_em timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS site_fotos (
  conta_id      integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  slot          text NOT NULL CHECK (slot ~ '^foto-[1-7](-celular)?$'),
  tipo          text NOT NULL CHECK (tipo IN ('image/jpeg', 'image/png', 'image/webp')),
  dados         bytea NOT NULL CHECK (length(dados) <= 3145728),
  atualizado_em timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (conta_id, slot)
);
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['site_escritorio', 'site_fotos'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'isolamento') THEN
      EXECUTE format('CREATE POLICY isolamento ON %I USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual())', t);
    END IF;
  END LOOP;
END $$;

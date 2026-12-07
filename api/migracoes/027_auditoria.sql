-- Trilha de auditoria somente-inclusão (Issue #27).
-- Registra quem fez o quê e quando, com antes/depois. UPDATE e DELETE bloqueados no banco.

CREATE TABLE auditoria (
  id            bigserial PRIMARY KEY,
  conta_id      integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  usuario_id    integer,
  usuario_nome  text,
  acao          text NOT NULL,
  entidade      text NOT NULL,
  entidade_id   text,
  antes         jsonb,
  depois        jsonb,
  ip            text,
  criado_em     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX auditoria_conta_em ON auditoria (conta_id, criado_em DESC);

CREATE OR REPLACE FUNCTION bloquear_alteracao_auditoria() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'A trilha de auditoria é somente inclusão e não pode ser alterada ou apagada.';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_auditoria_somente_inclusao
  BEFORE UPDATE OR DELETE ON auditoria
  FOR EACH ROW EXECUTE FUNCTION bloquear_alteracao_auditoria();

ALTER TABLE auditoria ENABLE ROW LEVEL SECURITY;
ALTER TABLE auditoria FORCE ROW LEVEL SECURITY;
CREATE POLICY isolamento ON auditoria
  USING (conta_id = conta_atual())
  WITH CHECK (conta_id = conta_atual());

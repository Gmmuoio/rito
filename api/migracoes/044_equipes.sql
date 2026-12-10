-- Equipes do escritório (multi-equipe no painel inteiro, no espírito do Pulso):
-- os setores do atendimento (034: Recepção, Cível & Família, Trabalhista, Financeiro…) passam a valer
-- também para os processos. Quem é de cada equipe fica em equipe_membros; o processo ganha setor_id.
-- A equipe é um recorte de trabalho (filtro do Radar, de prazos e de processos), não uma permissão:
-- quem vê o quê continua sendo decidido por acesso_processos / processo_acessos (008).
-- Numerada 044 para não colidir com 040–043 das PRs abertas (#73, #74, #75).

CREATE TABLE IF NOT EXISTS equipe_membros (
  conta_id    integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  setor_id    integer NOT NULL,
  usuario_id  integer NOT NULL,
  criado_em   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (conta_id, setor_id, usuario_id),
  FOREIGN KEY (conta_id, setor_id) REFERENCES wa_setores (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, usuario_id) REFERENCES usuarios (conta_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS equipe_membros_usuario ON equipe_membros (conta_id, usuario_id);

ALTER TABLE processos ADD COLUMN IF NOT EXISTS setor_id integer;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'processos_setor_fk') THEN
    ALTER TABLE processos ADD CONSTRAINT processos_setor_fk
      FOREIGN KEY (conta_id, setor_id) REFERENCES wa_setores (conta_id, id) ON DELETE SET NULL (setor_id);
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS processos_setor ON processos (conta_id, setor_id);

ALTER TABLE equipe_membros ENABLE ROW LEVEL SECURITY;
ALTER TABLE equipe_membros FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'equipe_membros' AND policyname = 'isolamento') THEN
    CREATE POLICY isolamento ON equipe_membros USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual());
  END IF;
END $$;

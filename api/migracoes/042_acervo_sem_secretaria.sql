-- Acervo de jurisprudência (migração 040): a secretaria não lê nem grava, também no banco.
-- As rotas já barram quem não é do jurídico (exigirJuridico), mas a regra de 040 só pedia "ver o processo", e a
-- secretaria vê a linha do processo. Aqui a regra de cada tabela continua e ganha "e não é a secretaria", pelo papel do
-- usuário da requisição (rotina do servidor, sem usuário, segue igual). Independe da 029 da PR #38 (so_lista): vale em
-- qualquer ordem de merge.

CREATE OR REPLACE FUNCTION usuario_eh_secretaria() RETURNS boolean LANGUAGE sql STABLE AS
  $$ SELECT EXISTS (SELECT 1 FROM usuarios WHERE id = usuario_atual() AND papel = 'secretaria') $$;

DO $$
DECLARE t text; q text; c text;
BEGIN
  FOREACH t IN ARRAY ARRAY['acervo_decisoes', 'acervo_trechos'] LOOP
    SELECT qual, with_check INTO q, c FROM pg_policies WHERE tablename = t AND policyname = 'isolamento';
    IF q IS NULL THEN CONTINUE; END IF;
    EXECUTE format('ALTER POLICY isolamento ON %I USING ((%s) AND NOT usuario_eh_secretaria())', t, q);
    IF c IS NOT NULL THEN
      EXECUTE format('ALTER POLICY isolamento ON %I WITH CHECK ((%s) AND NOT usuario_eh_secretaria())', t, c);
    END IF;
  END LOOP;
END $$;

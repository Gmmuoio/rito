-- Revisão de segurança (RLS):
-- 1) ve_todos_processos() passa a ser "fail-closed": só é verdade com app.ve_todos = 'on'. Antes, sessão SEM usuário
--    (rotina do servidor) via tudo por omissão; agora a rotina precisa dizer que vê tudo (src/db.js já põe 'on' quando
--    não há usuário). Conexão que não passa por comConta não define nada e não vê processo nenhum.
-- 2) Secretaria: vê a LISTA de processos (número, tribunal, clientes), como as rotas mostram, e deixa de entrar com
--    "vê todos" (app.ve_todos = 'off', app.so_lista = 'on'; src/auth.js contextoProcessos). Prazos, movimentações e
--    intimações continuam visíveis para ela no banco porque o Radar mostra que existem (sem o conteúdo, cortado na
--    rota); o que nenhuma rota dela lê (partes e documentos do PJe) o banco passa a negar, mesmo que uma rota esqueça.
-- (Numerada 046: roda depois de todas as políticas criadas até a 045, em banco novo ou existente.)

CREATE OR REPLACE FUNCTION ve_todos_processos() RETURNS boolean LANGUAGE sql STABLE AS
  $$ SELECT coalesce(current_setting('app.ve_todos', true), '') = 'on' $$;

CREATE FUNCTION so_lista_processos() RETURNS boolean LANGUAGE sql STABLE AS
  $$ SELECT coalesce(current_setting('app.so_lista', true), '') = 'on' $$;

-- processos: quem está em "só a lista" enxerga a linha do processo (o conteúdo fica nas outras tabelas)
DO $$
DECLARE q text;
BEGIN
  SELECT qual INTO q FROM pg_policies WHERE tablename = 'processos' AND policyname = 'isolamento';
  EXECUTE format('ALTER POLICY isolamento ON processos USING ((%s) OR (conta_id = conta_atual() AND so_lista_processos()))', q);
END $$;

-- partes e documentos do PJe: somem para quem está em "só a lista" (a regra atual de cada tabela continua e ganha o "e")
DO $$
DECLARE t text; q text; c text;
BEGIN
  FOREACH t IN ARRAY ARRAY['processo_partes', 'processo_documentos'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'isolamento') THEN CONTINUE; END IF;
    SELECT qual, with_check INTO q, c FROM pg_policies WHERE tablename = t AND policyname = 'isolamento';
    EXECUTE format('ALTER POLICY isolamento ON %I USING ((%s) AND NOT so_lista_processos())', t, q);
    IF c IS NOT NULL THEN
      EXECUTE format('ALTER POLICY isolamento ON %I WITH CHECK ((%s) AND NOT so_lista_processos())', t, c);
    END IF;
  END LOOP;
END $$;

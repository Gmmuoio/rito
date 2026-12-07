-- Vários advogados e estagiários: quem vê quais processos.
--   • papel novo: estagiario (vê o conteúdo jurídico só dos processos liberados; não pratica atos de advogado);
--   • cada advogado/estagiário vê TODOS os processos ou só os SELECIONADOS pelo responsável do escritório;
--   • um advogado pode compartilhar um processo com outro advogado (os dois passam a ver).
-- A regra fica no banco (RLS): processo que a pessoa não pode ver some de toda consulta, e com ele as movimentações,
-- intimações, prazos, documentos e compromissos ligados a ele. Rotinas em segundo plano (sem usuário) veem tudo.

ALTER TABLE usuarios DROP CONSTRAINT IF EXISTS usuarios_papel_check;
ALTER TABLE usuarios ADD CONSTRAINT usuarios_papel_check CHECK (papel IN ('dono', 'advogado', 'estagiario', 'secretaria'));
ALTER TABLE usuarios ADD COLUMN acesso_processos text NOT NULL DEFAULT 'todos' CHECK (acesso_processos IN ('todos', 'selecionados'));

CREATE TABLE processo_acessos (
  conta_id        integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  processo_id     integer NOT NULL,
  usuario_id      integer NOT NULL,
  origem          text NOT NULL CHECK (origem IN ('selecao', 'compartilhado')), -- liberado pelo responsável · compartilhado por um advogado
  concedido_por   integer,
  mensagem        text,                    -- recado de quem compartilhou
  visto_em        timestamptz,             -- compartilhado e ainda não aberto: aparece no Radar de quem recebeu
  criado_em       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (processo_id, usuario_id),
  FOREIGN KEY (conta_id, processo_id) REFERENCES processos (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, usuario_id) REFERENCES usuarios (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, concedido_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (concedido_por)
);
CREATE INDEX processo_acessos_usuario ON processo_acessos (conta_id, usuario_id);

ALTER TABLE processo_acessos ENABLE ROW LEVEL SECURITY;
ALTER TABLE processo_acessos FORCE ROW LEVEL SECURITY;
CREATE POLICY isolamento ON processo_acessos USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual());

-- usuário da requisição (vazio = rotina do servidor) e se ele vê todos os processos
CREATE FUNCTION usuario_atual() RETURNS integer LANGUAGE sql STABLE AS
  $$ SELECT NULLIF(current_setting('app.usuario_id', true), '')::integer $$;
CREATE FUNCTION ve_todos_processos() RETURNS boolean LANGUAGE sql STABLE AS
  $$ SELECT usuario_atual() IS NULL OR coalesce(current_setting('app.ve_todos', true), '') = 'on' $$;

-- processos: visível se vê todos, se é o responsável ou se foi liberado/compartilhado
DROP POLICY isolamento ON processos;
CREATE POLICY isolamento ON processos
  USING (conta_id = conta_atual() AND (ve_todos_processos() OR responsavel_id = usuario_atual()
    OR EXISTS (SELECT 1 FROM processo_acessos a WHERE a.processo_id = processos.id AND a.usuario_id = usuario_atual())))
  WITH CHECK (conta_id = conta_atual());

-- o que pende de um processo segue a visibilidade dele (a subconsulta em processos já aplica a regra acima)
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['movimentacoes', 'processo_clientes'] LOOP
    EXECUTE format('DROP POLICY isolamento ON %I', t);
    EXECUTE format('CREATE POLICY isolamento ON %I USING (conta_id = conta_atual() AND EXISTS (SELECT 1 FROM processos p WHERE p.id = %I.processo_id)) WITH CHECK (conta_id = conta_atual())', t, t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['prazos', 'documentos_pendentes', 'compromissos', 'tarefas'] LOOP
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = t AND column_name = 'processo_id') THEN
      EXECUTE format('DROP POLICY isolamento ON %I', t);
      EXECUTE format('CREATE POLICY isolamento ON %I USING (conta_id = conta_atual() AND (processo_id IS NULL OR EXISTS (SELECT 1 FROM processos p WHERE p.id = %I.processo_id))) WITH CHECK (conta_id = conta_atual())', t, t);
    END IF;
  END LOOP;
END $$;

-- intimação sem processo cadastrado (veio pela OAB): só quem vê tudo ou o dono da OAB
DROP POLICY isolamento ON intimacoes;
CREATE POLICY isolamento ON intimacoes
  USING (conta_id = conta_atual() AND (
    (processo_id IS NOT NULL AND EXISTS (SELECT 1 FROM processos p WHERE p.id = intimacoes.processo_id))
    OR (processo_id IS NULL AND (ve_todos_processos() OR EXISTS (SELECT 1 FROM oabs_monitoradas o WHERE o.id = intimacoes.oab_id AND o.usuario_id = usuario_atual())))))
  WITH CHECK (conta_id = conta_atual());

-- Revisão de segurança e desempenho (dez/2026).

-- 1) Gravar exige ver: em tudo que pende de um processo, o WITH CHECK passa a repetir a regra de visibilidade do
--    USING. Antes, quem só vê "selecionados" conseguia gravar prazo, tarefa, vínculo de cliente etc. apontando para
--    um processo que não pode ver (a FK não passa pela RLS). Rotina do servidor (sem usuário) continua vendo tudo.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['movimentacoes', 'processo_clientes', 'processo_partes', 'processo_documentos'] LOOP
    EXECUTE format('DROP POLICY isolamento ON %I', t);
    EXECUTE format('CREATE POLICY isolamento ON %I USING (conta_id = conta_atual() AND EXISTS (SELECT 1 FROM processos p WHERE p.id = %I.processo_id)) WITH CHECK (conta_id = conta_atual() AND EXISTS (SELECT 1 FROM processos p WHERE p.id = %I.processo_id))', t, t, t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['prazos', 'documentos_pendentes', 'compromissos', 'tarefas', 'termo_aparicoes'] LOOP
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = t AND column_name = 'processo_id') THEN
      EXECUTE format('DROP POLICY isolamento ON %I', t);
      EXECUTE format('CREATE POLICY isolamento ON %I USING (conta_id = conta_atual() AND (processo_id IS NULL OR EXISTS (SELECT 1 FROM processos p WHERE p.id = %I.processo_id))) WITH CHECK (conta_id = conta_atual() AND (processo_id IS NULL OR EXISTS (SELECT 1 FROM processos p WHERE p.id = %I.processo_id)))', t, t, t);
    END IF;
  END LOOP;
END $$;

-- histórico de prazo segue o prazo (que segue o processo)
DROP POLICY isolamento ON prazos_historico;
CREATE POLICY isolamento ON prazos_historico
  USING (conta_id = conta_atual() AND EXISTS (SELECT 1 FROM prazos z WHERE z.id = prazos_historico.prazo_id))
  WITH CHECK (conta_id = conta_atual() AND EXISTS (SELECT 1 FROM prazos z WHERE z.id = prazos_historico.prazo_id));

-- liberações de processo: cada um vê as próprias e as que concedeu
DROP POLICY isolamento ON processo_acessos;
CREATE POLICY isolamento ON processo_acessos
  -- (sem consultar processos no USING: a política de processos já consulta esta tabela)
  USING (conta_id = conta_atual() AND (ve_todos_processos() OR usuario_id = usuario_atual() OR concedido_por = usuario_atual()))
  -- WITH CHECK não pode consultar processos (o Postgres acusa recursão); a rota de compartilhar confere a visibilidade
  WITH CHECK (conta_id = conta_atual());

-- 2) Coletor do token: computador, endereços, pedidos, registro e validações são do advogado. Quem vê todos os
--    processos (responsável, "todos") enxerga os de todos; ninguém grava em nome de outra pessoa.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['coletores', 'coletor_tribunais', 'coletas', 'validacoes_token'] LOOP
    EXECUTE format('DROP POLICY isolamento ON %I', t);
    EXECUTE format('CREATE POLICY isolamento ON %I USING (conta_id = conta_atual() AND (ve_todos_processos() OR usuario_id = usuario_atual())) WITH CHECK (conta_id = conta_atual() AND (usuario_atual() IS NULL OR usuario_id = usuario_atual()))', t);
  END LOOP;
END $$;
DROP POLICY isolamento ON coleta_itens;
CREATE POLICY isolamento ON coleta_itens
  USING (conta_id = conta_atual() AND EXISTS (SELECT 1 FROM coletas c WHERE c.id = coleta_itens.coleta_id))
  WITH CHECK (conta_id = conta_atual() AND EXISTS (SELECT 1 FROM coletas c WHERE c.id = coleta_itens.coleta_id));
DROP POLICY isolamento ON coleta_log;
CREATE POLICY isolamento ON coleta_log
  USING (conta_id = conta_atual() AND (ve_todos_processos() OR usuario_id = usuario_atual()))
  WITH CHECK (conta_id = conta_atual());

-- um pedido ativo por advogado (dois cliques ao mesmo tempo não criam duas coletas)
CREATE UNIQUE INDEX coletas_uma_ativa ON coletas (conta_id, usuario_id) WHERE status IN ('pendente', 'andamento');

-- 3) Tabelas globais: o app só lê (o src/migrar.js revoga a escrita das marcadas "somente-leitura")
COMMENT ON TABLE tribunais_sistemas IS 'somente-leitura: mapa tribunal → sistema, mantido por migração ou SQL do dono';
COMMENT ON TABLE schema_migracoes IS 'somente-leitura: registro das migrações aplicadas';
COMMENT ON TABLE calendarios_forenses IS 'somente-leitura: calendários forenses oficiais, mantidos por migração';

-- 4) Índices para as consultas por processo e para o ON DELETE das chaves estrangeiras
CREATE INDEX IF NOT EXISTS intimacoes_por_processo ON intimacoes (conta_id, processo_id) WHERE processo_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS intimacoes_por_oab ON intimacoes (conta_id, oab_id) WHERE oab_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS prazos_por_intimacao ON prazos (conta_id, intimacao_id) WHERE intimacao_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS prazos_por_movimentacao ON prazos (conta_id, movimentacao_id) WHERE movimentacao_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS tarefas_por_processo ON tarefas (conta_id, processo_id) WHERE processo_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS compromissos_por_processo ON compromissos (conta_id, processo_id) WHERE processo_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS compromissos_por_cliente ON compromissos (conta_id, cliente_id);
CREATE INDEX IF NOT EXISTS documentos_pendentes_por_cliente ON documentos_pendentes (conta_id, cliente_id);
CREATE INDEX IF NOT EXISTS coleta_itens_por_processo ON coleta_itens (conta_id, processo_id);
CREATE INDEX IF NOT EXISTS termo_aparicoes_por_processo ON termo_aparicoes (conta_id, processo_id) WHERE processo_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS webhook_entregas_por_webhook ON webhook_entregas (conta_id, webhook_id);
CREATE INDEX IF NOT EXISTS prazos_historico_por_prazo ON prazos_historico (conta_id, prazo_id);
-- sessões vencidas são apagadas pela limpeza periódica (src/auth.js)
CREATE INDEX IF NOT EXISTS sessoes_expira ON sessoes (expira_em);

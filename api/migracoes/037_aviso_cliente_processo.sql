-- Aviso automático ao cliente quando chega ato relevante no processo dele (src/cerebro.js), pela fila da secretaria:
-- mesmo horário permitido, limite por dia, pausa entre mensagens e conferência na hora de enviar.
--   tipo 'atualizacao' · processo_id · eventos (movimentações avisadas) · chave (não repete o mesmo aviso)
--   situacao 'revisao': o escritório escolheu revisar antes (fica esperando o advogado aprovar ou descartar)

ALTER TABLE wa_fila DROP CONSTRAINT IF EXISTS wa_fila_tipo_check;
ALTER TABLE wa_fila ADD CONSTRAINT wa_fila_tipo_check CHECK (tipo IN ('confirmacao', 'instrucoes', 'resposta', 'atualizacao'));
ALTER TABLE wa_fila DROP CONSTRAINT IF EXISTS wa_fila_situacao_check;
ALTER TABLE wa_fila ADD CONSTRAINT wa_fila_situacao_check CHECK (situacao IN ('pendente', 'enviada', 'cancelada', 'erro', 'revisao'));

ALTER TABLE wa_fila ADD COLUMN IF NOT EXISTS processo_id integer;
ALTER TABLE wa_fila ADD COLUMN IF NOT EXISTS eventos jsonb;
ALTER TABLE wa_fila ADD COLUMN IF NOT EXISTS chave text;
ALTER TABLE wa_fila ADD COLUMN IF NOT EXISTS revisado_por integer;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'wa_fila_processo_fk') THEN
    ALTER TABLE wa_fila ADD CONSTRAINT wa_fila_processo_fk FOREIGN KEY (conta_id, processo_id) REFERENCES processos (conta_id, id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'wa_fila_revisor_fk') THEN
    ALTER TABLE wa_fila ADD CONSTRAINT wa_fila_revisor_fk FOREIGN KEY (conta_id, revisado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (revisado_por);
  END IF;
END $$;

-- o mesmo conjunto de atos não vira dois avisos para o mesmo cliente
CREATE UNIQUE INDEX IF NOT EXISTS wa_fila_aviso_unico ON wa_fila (conta_id, processo_id, cliente_id, chave) WHERE tipo = 'atualizacao';
CREATE INDEX IF NOT EXISTS wa_fila_revisao ON wa_fila (conta_id, id) WHERE situacao = 'revisao';

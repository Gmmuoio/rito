-- Conversa que o assistente de atendimento (src/triagem.js) está conduzindo. Mesmo número de WhatsApp, mas fora das
-- filas da equipe: aparece em Assistente › Conversas e no filtro "Assistente" do WhatsApp. Volta para a fila quando o
-- assistente passa para a equipe, marca a reunião, ou alguém da equipe assume ou responde.
ALTER TABLE wa_conversas ADD COLUMN IF NOT EXISTS com_assistente boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS wa_conversas_assistente ON wa_conversas (conta_id) WHERE com_assistente;

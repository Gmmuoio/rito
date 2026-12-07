-- WhatsApp como secretária do escritório:
--   • consulta de processo pelo cliente: o escritório escolhe se TODOS os clientes podem, NENHUM ou só ALGUNS
--     (o advogado libera processo por processo, no vínculo processo ↔ cliente);
--   • agenda de atendimentos e audiências, com confirmação e instruções enviadas antes, por uma fila com horário
--     permitido e pausa entre mensagens (para o número não ser bloqueado).

-- configuração do WhatsApp do escritório (o padrão fica no código: src/secretaria.js)
ALTER TABLE wa_conexoes ADD COLUMN config jsonb NOT NULL DEFAULT '{}';

-- o advogado liga o processo ao cliente e escolhe se o cliente pode consultá-lo pelo WhatsApp (modo "alguns")
ALTER TABLE processo_clientes ADD COLUMN whatsapp_consulta boolean NOT NULL DEFAULT false;

-- a equipe respondeu: o assistente fica quieto nesta conversa até esta hora (como uma secretária que deixa o
-- advogado falar). Lembretes de agenda continuam valendo (1/2/SAIR).
ALTER TABLE wa_conversas ADD COLUMN pausado_ate timestamptz;

CREATE TABLE compromissos (
  id              serial PRIMARY KEY,
  conta_id        integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  tipo            text NOT NULL CHECK (tipo IN ('atendimento', 'audiencia', 'pericia', 'outro')),
  titulo          text,
  cliente_id      integer,
  processo_id     integer,
  responsavel_id  integer,
  inicio          timestamptz NOT NULL,
  modalidade      text NOT NULL DEFAULT 'presencial' CHECK (modalidade IN ('presencial', 'online', 'telefone')),
  local           text,                   -- endereço (presencial) ou link (online)
  observacoes     text,                   -- interno: não vai para o cliente
  instrucoes      text,                   -- extra para o cliente (ex.: "leve a carteira de trabalho")
  situacao        text NOT NULL DEFAULT 'agendado' CHECK (situacao IN ('agendado', 'confirmado', 'remarcar', 'cancelado', 'realizado')),
  confirmado_em   timestamptz,
  remarcar_em     timestamptz,            -- cliente pediu para remarcar: entra no Radar
  criado_por      integer,
  criado_em       timestamptz NOT NULL DEFAULT now(),
  atualizado_em   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  FOREIGN KEY (conta_id, cliente_id) REFERENCES clientes (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, processo_id) REFERENCES processos (conta_id, id) ON DELETE SET NULL (processo_id),
  FOREIGN KEY (conta_id, responsavel_id) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (responsavel_id),
  FOREIGN KEY (conta_id, criado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (criado_por)
);
CREATE INDEX compromissos_agenda ON compromissos (conta_id, inicio) WHERE situacao IN ('agendado', 'confirmado');

-- fila de mensagens automáticas
CREATE TABLE wa_fila (
  id              serial PRIMARY KEY,
  conta_id        integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  tipo            text NOT NULL CHECK (tipo IN ('confirmacao', 'instrucoes', 'resposta')),
  cliente_id      integer,
  compromisso_id  integer,
  jid             text NOT NULL,
  texto           text NOT NULL,
  situacao        text NOT NULL DEFAULT 'pendente' CHECK (situacao IN ('pendente', 'enviada', 'cancelada', 'erro')),
  tentativas      integer NOT NULL DEFAULT 0,
  erro            text,
  mensagem_id     integer,                -- a mensagem gravada na conversa, depois de enviada
  criado_em       timestamptz NOT NULL DEFAULT now(),
  enviada_em      timestamptz,
  UNIQUE (conta_id, id),
  FOREIGN KEY (conta_id, cliente_id) REFERENCES clientes (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, compromisso_id) REFERENCES compromissos (conta_id, id) ON DELETE CASCADE
);
-- um lembrete de cada tipo por compromisso (cancelado não conta: pode reenviar)
CREATE UNIQUE INDEX wa_fila_um_por_compromisso ON wa_fila (conta_id, compromisso_id, tipo) WHERE compromisso_id IS NOT NULL AND situacao <> 'cancelada';
CREATE INDEX wa_fila_pendentes ON wa_fila (conta_id, id) WHERE situacao = 'pendente';

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['compromissos', 'wa_fila'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY isolamento ON %I USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual())', t);
  END LOOP;
END $$;

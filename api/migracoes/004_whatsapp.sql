-- WhatsApp do escritório: conexão (login por QR), conversas, mensagens e o consentimento do cliente.
-- A IA só atende CLIENTE cadastrado que autorizou (whatsapp_autorizado) e só para informar o andamento dos próprios
-- processos. Número desconhecido vira lead e recebe só uma mensagem fixa (Provimento OAB 205/2021).

ALTER TABLE clientes
  ADD COLUMN whatsapp_autorizado boolean NOT NULL DEFAULT false,  -- LGPD: cliente aceitou receber pelo WhatsApp
  ADD COLUMN whatsapp_autorizado_em timestamptz;

-- uma conexão por escritório
CREATE TABLE wa_conexoes (
  conta_id        integer PRIMARY KEY DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  provedor        text NOT NULL DEFAULT 'simulador' CHECK (provedor IN ('simulador', 'qr')),
  situacao        text NOT NULL DEFAULT 'desconectado' CHECK (situacao IN ('desconectado', 'aguardando_qr', 'conectando', 'conectado')),
  numero          text,
  nome            text,
  conectado_em    timestamptz,
  ultimo_erro     text,
  ia_ligada       boolean NOT NULL DEFAULT true,   -- responder clientes automaticamente
  atualizado_em   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE wa_conversas (
  id                     serial PRIMARY KEY,
  conta_id               integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  jid                    text NOT NULL,      -- endereço do WhatsApp (5511...@s.whatsapp.net ou ...@lid)
  numero                 text,               -- só dígitos, quando o WhatsApp informa
  nome                   text,               -- nome que a pessoa usa no WhatsApp
  cliente_id             integer,
  lead_id                integer,
  ia_pausada             boolean NOT NULL DEFAULT false,  -- equipe assumiu a conversa
  aguardando_equipe_desde timestamptz,       -- pediu atendente / a IA não soube responder: entra no Radar
  ultima_entrada_em      timestamptz,
  ultima_saida_em        timestamptz,
  aviso_lead_em          timestamptz,        -- última mensagem fixa enviada a número desconhecido
  criado_em              timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  UNIQUE (conta_id, jid),
  FOREIGN KEY (conta_id, cliente_id) REFERENCES clientes (conta_id, id) ON DELETE SET NULL (cliente_id),
  FOREIGN KEY (conta_id, lead_id) REFERENCES leads (conta_id, id) ON DELETE SET NULL (lead_id)
);
CREATE INDEX wa_conversas_radar ON wa_conversas (conta_id) WHERE aguardando_equipe_desde IS NOT NULL;

CREATE TABLE wa_mensagens (
  id            serial PRIMARY KEY,
  conta_id      integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  conversa_id   integer NOT NULL,
  direcao       text NOT NULL CHECK (direcao IN ('entrada', 'saida')),
  autor         text NOT NULL CHECK (autor IN ('contato', 'ia', 'modelo', 'equipe', 'sistema')),
  usuario_id    integer,                     -- quem da equipe enviou
  texto         text NOT NULL,
  wa_id         text,                        -- id da mensagem no WhatsApp (evita gravar duas vezes)
  erro          text,                        -- falha no envio
  criado_em     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  FOREIGN KEY (conta_id, conversa_id) REFERENCES wa_conversas (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, usuario_id) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (usuario_id)
);
CREATE UNIQUE INDEX wa_mensagens_wa_id ON wa_mensagens (conta_id, wa_id) WHERE wa_id IS NOT NULL;
CREATE INDEX wa_mensagens_conversa ON wa_mensagens (conta_id, conversa_id, id);

ALTER TABLE leads ADD FOREIGN KEY (conta_id, wa_contato_id) REFERENCES wa_conversas (conta_id, id) ON DELETE SET NULL (wa_contato_id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['wa_conexoes', 'wa_conversas', 'wa_mensagens'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY isolamento ON %I USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual())', t);
  END LOOP;
END $$;

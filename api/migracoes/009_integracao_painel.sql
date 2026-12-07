-- Integração servidor-a-servidor com o painel do escritório (WhatsApp conectado no painel; o Rito decide as respostas).
--   • integracoes: chaves de integração por escritório (só o hash fica guardado; a chave aparece uma vez ao criar).
--     Sem RLS, como sessoes: é consultada antes de saber de qual escritório é a chamada.
--   • wa_saida: mensagens que o painel precisa enviar (respostas, lembretes e o que a equipe escreveu pelo Rito).

CREATE TABLE integracoes (
  id            serial PRIMARY KEY,
  conta_id      integer NOT NULL REFERENCES contas(id) ON DELETE CASCADE,
  nome          text NOT NULL,
  hash          text NOT NULL,              -- SHA-256 do segredo
  fim           text NOT NULL,              -- 4 últimos caracteres, para reconhecer na tela
  criado_por    integer REFERENCES usuarios(id) ON DELETE SET NULL,
  criado_em     timestamptz NOT NULL DEFAULT now(),
  ultimo_uso    timestamptz,
  revogada_em   timestamptz
);
CREATE INDEX integracoes_conta ON integracoes (conta_id);

CREATE TABLE wa_saida (
  id            serial PRIMARY KEY,
  conta_id      integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  jid           text NOT NULL,
  texto         text NOT NULL,
  mensagem_id   integer,                    -- a mensagem na conversa do Rito
  situacao      text NOT NULL DEFAULT 'pendente' CHECK (situacao IN ('pendente', 'enviada', 'erro')),
  entregue_em   timestamptz,                -- quando o painel pegou (se não confirmar em 2 min, volta para a fila)
  enviada_em    timestamptz,
  wa_id         text,
  erro          text,
  tentativas    integer NOT NULL DEFAULT 0,
  criado_em     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  FOREIGN KEY (conta_id, mensagem_id) REFERENCES wa_mensagens (conta_id, id) ON DELETE SET NULL (mensagem_id)
);
CREATE INDEX wa_saida_pendentes ON wa_saida (conta_id, id) WHERE situacao = 'pendente';
ALTER TABLE wa_saida ENABLE ROW LEVEL SECURITY;
ALTER TABLE wa_saida FORCE ROW LEVEL SECURITY;
CREATE POLICY isolamento ON wa_saida USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual());

ALTER TABLE wa_conexoes DROP CONSTRAINT IF EXISTS wa_conexoes_provedor_check;
ALTER TABLE wa_conexoes ADD CONSTRAINT wa_conexoes_provedor_check CHECK (provedor IN ('simulador', 'qr', 'painel'));

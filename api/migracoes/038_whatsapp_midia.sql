-- Mídia nas conversas do WhatsApp (áudio, imagem, vídeo e documento) enviada pela equipe (src/wa-midia.js).
-- O arquivo fica em disco (WA_MIDIA_PASTA, fora do Git, permissão 600); aqui ficam o tipo conferido pelos bytes, o
-- tamanho, o SHA-256 e o caminho. A mensagem da conversa aponta para a mídia (texto = legenda ou "[áudio]").

CREATE TABLE IF NOT EXISTS wa_midias (
  id           serial PRIMARY KEY,
  conta_id     integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  conversa_id  integer NOT NULL,
  tipo         text NOT NULL CHECK (tipo IN ('imagem', 'audio', 'video', 'documento')),
  mime         text NOT NULL,
  nome         text NOT NULL,
  tamanho      integer NOT NULL CHECK (tamanho > 0),
  sha256       text NOT NULL,
  caminho      text NOT NULL,
  voz          boolean NOT NULL DEFAULT false,      -- áudio gravado na hora (mensagem de voz)
  criado_por   integer,
  criado_em    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  FOREIGN KEY (conta_id, conversa_id) REFERENCES wa_conversas (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, criado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (criado_por)
);
CREATE INDEX IF NOT EXISTS wa_midias_conversa ON wa_midias (conta_id, conversa_id);

ALTER TABLE wa_midias ENABLE ROW LEVEL SECURITY;
ALTER TABLE wa_midias FORCE ROW LEVEL SECURITY;
CREATE POLICY isolamento ON wa_midias USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual());

ALTER TABLE wa_mensagens ADD COLUMN IF NOT EXISTS midia_id integer;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'wa_mensagens_midia_fk') THEN
    ALTER TABLE wa_mensagens ADD CONSTRAINT wa_mensagens_midia_fk FOREIGN KEY (conta_id, midia_id) REFERENCES wa_midias (conta_id, id) ON DELETE SET NULL (midia_id);
  END IF;
END $$;

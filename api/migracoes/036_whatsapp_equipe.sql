-- WhatsApp da equipe (como na GPI): um número do escritório para todos, cada mensagem sai assinada com o nome de quem
-- respondeu, a conversa pode ser puxada por quem vai atender, e respostas rápidas com variáveis.

-- assinatura "*Ana:* ..." nas mensagens da equipe (o responsável pode desligar)
ALTER TABLE wa_conexoes ADD COLUMN IF NOT EXISTS assinar_equipe boolean NOT NULL DEFAULT true;
-- as respostas padrão já foram criadas uma vez (apagar todas não faz elas voltarem)
ALTER TABLE wa_conexoes ADD COLUMN IF NOT EXISTS respostas_iniciadas boolean NOT NULL DEFAULT false;

-- quando a conversa foi puxada por quem está com ela (responsavel_id, da 034)
ALTER TABLE wa_conversas ADD COLUMN IF NOT EXISTS responsavel_desde timestamptz;

-- respostas rápidas: usuario_id vazio = do escritório (todos usam, só o responsável edita); preenchido = pessoal
CREATE TABLE IF NOT EXISTS wa_respostas_rapidas (
  id             serial PRIMARY KEY,
  conta_id       integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  usuario_id     integer,
  titulo         text NOT NULL CHECK (length(titulo) BETWEEN 1 AND 80),
  texto          text NOT NULL CHECK (length(texto) BETWEEN 1 AND 4000),
  categoria      text CHECK (categoria IS NULL OR length(categoria) <= 40),
  atalho         text CHECK (atalho IS NULL OR atalho ~ '^[a-z0-9_-]{1,30}$'),   -- digitado como /atalho
  usos           integer NOT NULL DEFAULT 0,
  ultimo_uso_em  timestamptz,
  criado_por     integer,
  criado_em      timestamptz NOT NULL DEFAULT now(),
  atualizado_em  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  FOREIGN KEY (conta_id, usuario_id) REFERENCES usuarios (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, criado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (criado_por)
);
-- o mesmo atalho não se repete entre as do escritório, nem entre as pessoais de uma pessoa
CREATE UNIQUE INDEX IF NOT EXISTS wa_respostas_atalho ON wa_respostas_rapidas (conta_id, COALESCE(usuario_id, 0), atalho) WHERE atalho IS NOT NULL;

ALTER TABLE wa_respostas_rapidas ENABLE ROW LEVEL SECURITY;
ALTER TABLE wa_respostas_rapidas FORCE ROW LEVEL SECURITY;
-- do escritório: todos veem; pessoal: só a própria pessoa (rotina do servidor, sem usuário, vê todas)
CREATE POLICY isolamento ON wa_respostas_rapidas
  USING (conta_id = conta_atual() AND (usuario_id IS NULL OR usuario_atual() IS NULL OR usuario_id = usuario_atual()))
  WITH CHECK (conta_id = conta_atual() AND (usuario_id IS NULL OR usuario_atual() IS NULL OR usuario_id = usuario_atual()));

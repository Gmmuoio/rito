-- Notificações (o sino do topo): são os itens do Radar. Aqui fica só o que cada pessoa já leu.
-- A chave é o item + a data dele ("prazo:12|2026-12-09"): se o mesmo item muda (nova movimentação), volta a notificar.
CREATE TABLE IF NOT EXISTS notificacoes_lidas (
  conta_id    integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  usuario_id  integer NOT NULL,
  chave       text NOT NULL CHECK (length(chave) <= 200),
  lida_em     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (conta_id, usuario_id, chave),
  FOREIGN KEY (conta_id, usuario_id) REFERENCES usuarios (conta_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS notificacoes_lidas_quando ON notificacoes_lidas (lida_em);

ALTER TABLE notificacoes_lidas ENABLE ROW LEVEL SECURITY;
ALTER TABLE notificacoes_lidas FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'notificacoes_lidas' AND policyname = 'isolamento') THEN
    CREATE POLICY isolamento ON notificacoes_lidas USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual());
  END IF;
END $$;

-- Minha conta: a pessoa troca os próprios dados (nome, e-mail, OAB, telefone e foto). A foto é pequena
-- (o painel reduz para 256 px antes de enviar) e fica como data URL de imagem; o servidor só aceita PNG, JPEG ou WebP.
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS telefone text CHECK (telefone IS NULL OR length(telefone) <= 30);
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS foto text CHECK (foto IS NULL OR length(foto) <= 400000);

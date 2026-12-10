-- Assistente de atendimento de novos contatos (src/triagem.js): configuração por escritório, a conversa de triagem
-- de cada contato e o funil dos leads (etapa, área, resumo, urgência e temperatura, só para a equipe).
-- Desligado por padrão (triagem_config.dados.ativo): sem ligar, o atendimento segue a regra de sempre.
CREATE TABLE IF NOT EXISTS triagem_config (
  conta_id      integer PRIMARY KEY DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  dados         jsonb NOT NULL DEFAULT '{}'::jsonb,
  atualizado_em timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS triagens (
  id             serial PRIMARY KEY,
  conta_id       integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  conversa_id    integer NOT NULL,
  lead_id        integer,
  etapa          text NOT NULL DEFAULT 'inicio' CHECK (etapa IN ('inicio', 'conversa', 'documentos', 'agendar', 'concluida', 'equipe')),
  area           text,
  estado         jsonb NOT NULL DEFAULT '{}'::jsonb,   -- o que foi entendido da conversa (respostas, fatos, relatos...)
  compromisso_id integer,
  urgente        boolean NOT NULL DEFAULT false,
  motivo_equipe  text,
  criado_em      timestamptz NOT NULL DEFAULT now(),
  atualizado_em  timestamptz NOT NULL DEFAULT now(),
  concluida_em   timestamptz,
  FOREIGN KEY (conta_id, lead_id) REFERENCES leads (conta_id, id) ON DELETE SET NULL (lead_id)
);
CREATE INDEX IF NOT EXISTS triagens_conversa ON triagens (conta_id, conversa_id, id DESC);

ALTER TABLE leads ADD COLUMN IF NOT EXISTS funil text NOT NULL DEFAULT 'novo';
ALTER TABLE leads DROP CONSTRAINT IF EXISTS leads_funil_check;
ALTER TABLE leads ADD CONSTRAINT leads_funil_check CHECK (funil IN ('novo', 'triagem', 'qualificado', 'reuniao', 'equipe', 'cliente', 'perdido'));
ALTER TABLE leads ADD COLUMN IF NOT EXISTS area text;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS resumo text;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS urgente boolean NOT NULL DEFAULT false;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS temperatura text;
ALTER TABLE leads DROP CONSTRAINT IF EXISTS leads_temperatura_check;
ALTER TABLE leads ADD CONSTRAINT leads_temperatura_check CHECK (temperatura IS NULL OR temperatura IN ('quente', 'morno', 'frio'));
ALTER TABLE leads ADD COLUMN IF NOT EXISTS temperatura_motivos jsonb;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS documentos_recebidos integer NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS leads_funil ON leads (conta_id, funil, ultima_entrada_em);

-- a reunião marcada pelo assistente fica ligada ao lead
ALTER TABLE compromissos ADD COLUMN IF NOT EXISTS lead_id integer;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['triagem_config', 'triagens'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'isolamento') THEN
      EXECUTE format('CREATE POLICY isolamento ON %I USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual())', t);
    END IF;
  END LOOP;
END $$;

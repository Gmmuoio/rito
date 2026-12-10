-- Meta (src/meta.js): um app da Meta por escritório para três coisas, pelas APIs oficiais (Graph API):
--   • Direct do Instagram (conta profissional ligada à página do Facebook) na mesma caixa da equipe do WhatsApp;
--   • Lead Ads (formulário de anúncio no Facebook/Instagram) virando lead no Rito, com campanha, anúncio e formulário;
--   • leitura do resultado das campanhas (gasto, leads, custo por lead) cruzada com quem virou cliente.
-- Token e App Secret ficam cifrados (contexto meta:conta:<id>); o webhook público tem token próprio por escritório.

CREATE TABLE IF NOT EXISTS meta_integracao (
  conta_id            integer PRIMARY KEY DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  app_secret_cifrado  text,
  token_cifrado       text,             -- token de usuário do sistema (ou de longa duração) do app da Meta
  verify_token        text,             -- conferido na verificação do webhook (GET hub.verify_token)
  webhook_token       text,             -- 48 hex, vai na URL do webhook
  pagina_id           text,
  pagina_nome         text,
  instagram_id        text,             -- conta profissional do Instagram ligada à página
  instagram_usuario   text,
  conta_anuncios_id   text,             -- act_123...
  instagram_ligado    boolean NOT NULL DEFAULT true,   -- Direct do Instagram entra na caixa da equipe
  leads_ligado        boolean NOT NULL DEFAULT true,   -- Lead Ads vira lead
  lead_whatsapp       boolean NOT NULL DEFAULT false,  -- manda a mensagem informativa no WhatsApp para o lead com telefone
  leads_buscados_em   timestamptz,      -- última busca de leads pela API (para quem não tem URL pública)
  atualizado_em       timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE meta_integracao ENABLE ROW LEVEL SECURITY;
ALTER TABLE meta_integracao FORCE ROW LEVEL SECURITY;
CREATE POLICY isolamento ON meta_integracao USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual());

-- token do webhook → escritório (global, sem RLS: o webhook chega sem login). Só o hash do token fica aqui.
CREATE TABLE IF NOT EXISTS meta_webhook_rotas (
  token_hash  text PRIMARY KEY,
  conta_id    integer NOT NULL UNIQUE REFERENCES contas(id) ON DELETE CASCADE
);

-- canal da conversa: o Instagram entra na mesma caixa (jid "ig:<id do Instagram>", sem telefone)
ALTER TABLE wa_conversas ADD COLUMN IF NOT EXISTS canal text NOT NULL DEFAULT 'whatsapp';
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'wa_conversas_canal_check') THEN
    ALTER TABLE wa_conversas ADD CONSTRAINT wa_conversas_canal_check CHECK (canal IN ('whatsapp', 'instagram'));
  END IF;
END $$;

-- leads de anúncio e do Instagram
ALTER TABLE leads DROP CONSTRAINT IF EXISTS leads_origem_check;
ALTER TABLE leads ADD CONSTRAINT leads_origem_check CHECK (origem IN ('site', 'whatsapp', 'indicacao', 'outro', 'meta_ads', 'instagram'));
ALTER TABLE leads ADD COLUMN IF NOT EXISTS meta_lead_id text;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS campanha_id text;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS campanha_nome text;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS anuncio_nome text;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS formulario_id text;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS plataforma text;      -- fb | ig (de onde veio o formulário)
ALTER TABLE leads ADD COLUMN IF NOT EXISTS respostas jsonb;      -- demais perguntas do formulário
CREATE UNIQUE INDEX IF NOT EXISTS leads_meta_lead ON leads (conta_id, meta_lead_id) WHERE meta_lead_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS leads_campanha ON leads (conta_id, campanha_id) WHERE campanha_id IS NOT NULL;

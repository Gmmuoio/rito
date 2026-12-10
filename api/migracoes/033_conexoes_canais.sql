-- Conexões multi-provedor do WhatsApp do escritório: catálogo de canais (Simulador, QR/Baileys,
-- API oficial da Meta, Evolution API, WAHA, Z-API e UAZAPI), credenciais cifradas e token de webhook.
-- Numerada 033 para não colidir com #38 (011–023), #55 (024), #48 (025–027), #54 (028) nem #59 (029–032).

ALTER TABLE wa_conexoes
  ADD COLUMN IF NOT EXISTS provedor_ativo text NOT NULL DEFAULT 'simulador'
    CHECK (provedor_ativo IN ('simulador', 'baileys', 'meta', 'evolution', 'waha', 'zapi', 'uazapi'));

ALTER TABLE wa_conexoes
  ADD COLUMN IF NOT EXISTS config_provedores jsonb NOT NULL DEFAULT '{}';

ALTER TABLE wa_conexoes
  ADD COLUMN IF NOT EXISTS webhook_token text;

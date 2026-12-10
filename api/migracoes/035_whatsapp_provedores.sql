-- WhatsApp por provedor de verdade (envio, status e recebimento pela Meta, Evolution, WAHA, Z-API, UAZAPI ou QR).
--
-- 1. provedor_ativo vazio = "o padrão do servidor" (WHATSAPP_PROVEDOR no .env). Antes, toda conta ficava em
--    'simulador' por padrão, e um servidor configurado com QR passaria a não enviar nada depois da 033.
-- 2. Rota do webhook público: a mensagem chega sem login, só com o token na URL. Esta tabela (sem RLS, como
--    integracoes) acha o escritório pelo SHA-256 do token; o token em si fica só em wa_conexoes.

ALTER TABLE wa_conexoes ALTER COLUMN provedor_ativo DROP DEFAULT;
ALTER TABLE wa_conexoes ALTER COLUMN provedor_ativo DROP NOT NULL;
UPDATE wa_conexoes SET provedor_ativo = NULL WHERE provedor_ativo = 'simulador' AND config_provedores = '{}'::jsonb;

CREATE TABLE IF NOT EXISTS wa_webhook_rotas (
  token_hash  text PRIMARY KEY,
  conta_id    integer NOT NULL UNIQUE REFERENCES contas(id) ON DELETE CASCADE,
  criado_em   timestamptz NOT NULL DEFAULT now()
);

-- tokens que já existiam (gerados pela tela de Conexões antes desta migração)
INSERT INTO wa_webhook_rotas (token_hash, conta_id)
  SELECT encode(sha256(convert_to(webhook_token, 'UTF8')), 'hex'), conta_id FROM wa_conexoes WHERE webhook_token IS NOT NULL
  ON CONFLICT DO NOTHING;

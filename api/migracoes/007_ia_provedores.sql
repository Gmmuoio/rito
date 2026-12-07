-- IA do assistente escolhida por escritório: Ollama (local, padrão), Claude API, ChatGPT API, Gemini API ou nenhuma.
-- { provedor, modelo, chave_cifrada (AES-256-GCM, src/segredos.js), chave_fim (4 últimos), aceite_nuvem, aceite_em, aceite_por }
ALTER TABLE wa_conexoes ADD COLUMN ia jsonb NOT NULL DEFAULT '{}';

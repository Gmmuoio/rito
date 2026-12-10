-- Peticionamento, segunda etapa (src/rotas-peticoes.js):
--   • a petição pode cumprir um prazo do processo: protocolada, o prazo vira "cumprido" na data do protocolo;
--   • quem assinou (titular e validade do certificado) fica registrado com o protocolo;
--   • cada PDF guarda o número de páginas e os avisos da conferência (sem texto pesquisável, já assinado...).

ALTER TABLE peticoes ADD COLUMN IF NOT EXISTS prazo_id integer;
ALTER TABLE peticoes ADD COLUMN IF NOT EXISTS assinante jsonb;
ALTER TABLE peticoes DROP CONSTRAINT IF EXISTS peticoes_prazo_fk;
ALTER TABLE peticoes ADD CONSTRAINT peticoes_prazo_fk FOREIGN KEY (conta_id, prazo_id) REFERENCES prazos (conta_id, id) ON DELETE SET NULL (prazo_id);
CREATE INDEX IF NOT EXISTS peticoes_fila ON peticoes (conta_id, situacao, id DESC);

ALTER TABLE peticao_arquivos ADD COLUMN IF NOT EXISTS paginas integer;
ALTER TABLE peticao_arquivos ADD COLUMN IF NOT EXISTS avisos text[] NOT NULL DEFAULT '{}';

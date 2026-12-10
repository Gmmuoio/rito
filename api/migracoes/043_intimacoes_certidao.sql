-- Certidão da comunicação (DJEN): o comprovante OFICIAL em PDF de cada intimação, da API pública do CNJ
-- (GET /api/v1/comunicacao/{hash}/certidao). Baixada sob demanda — quando alguém abre ou baixa a intimação —
-- e arquivada aqui para sempre: é a prova formal da publicação, útil para a contagem do prazo.
-- Não baixamos a certidão de toda comunicação (seria pesado no limite do DJEN e a maioria nunca precisa).
-- Segue a RLS de intimacoes (migracoes/003): fica só no escritório dono.
ALTER TABLE intimacoes
  ADD COLUMN certidao            bytea,          -- o PDF, tal como veio do CNJ (null = ainda não arquivada)
  ADD COLUMN certidao_mime       text,
  ADD COLUMN certidao_sha256     text,
  ADD COLUMN certidao_bytes      integer,
  ADD COLUMN certidao_baixada_em timestamptz,
  ADD COLUMN certidao_erro       text;           -- último erro ao tentar baixar (null = sem erro pendente)

-- Trava: uma vez arquivada, a certidão não é sobrescrita nem apagada (é prova). O resto da linha segue normal
-- (lida_em, cancelada, processo_id etc. continuam podendo mudar).
CREATE OR REPLACE FUNCTION proteger_certidao() RETURNS trigger AS $$
BEGIN
  IF OLD.certidao IS NOT NULL AND (
    NEW.certidao IS DISTINCT FROM OLD.certidao
    OR NEW.certidao_sha256 IS DISTINCT FROM OLD.certidao_sha256
    OR NEW.certidao_baixada_em IS DISTINCT FROM OLD.certidao_baixada_em
  ) THEN
    RAISE EXCEPTION 'Certidão arquivada não pode ser alterada.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_intimacoes_certidao BEFORE UPDATE ON intimacoes
  FOR EACH ROW EXECUTE FUNCTION proteger_certidao();

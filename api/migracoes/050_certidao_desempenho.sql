-- Revisão de desempenho da certidão do DJEN (migracoes/043).
--
-- 1) Hora do último erro DEFINITIVO ao baixar a certidão (404 do CNJ, arquivo grande demais): enquanto for recente, o
--    Rito responde com o erro guardado em vez de chamar o CNJ de novo a cada clique (src/intimacoes.js).
ALTER TABLE intimacoes ADD COLUMN IF NOT EXISTS certidao_erro_em timestamptz;

-- 2) A trava da certidão arquivada rodava em TODO UPDATE de intimacoes (inclusive o upsert de cada rodada do DJEN e o
--    "marcar como lida") e comparava o PDF inteiro (bytea, até MB) a cada linha. Agora:
--    • só dispara quando o UPDATE mexe numa coluna da certidão (UPDATE OF ...) E a certidão já está arquivada (WHEN);
--    • compara o que é barato: se o PDF continua lá, o sha256, a hora do arquivamento e o tamanho (octet_length lê o
--      tamanho do cabeçalho do valor, sem descomprimir). O bytea só é comparado nesse caso raro (alguém tentando
--      regravar a certidão), nunca nas atualizações do dia a dia.
CREATE OR REPLACE FUNCTION proteger_certidao() RETURNS trigger AS $$
BEGIN
  IF NEW.certidao IS NULL
    OR NEW.certidao_sha256 IS DISTINCT FROM OLD.certidao_sha256
    OR NEW.certidao_baixada_em IS DISTINCT FROM OLD.certidao_baixada_em
    OR octet_length(NEW.certidao) IS DISTINCT FROM octet_length(OLD.certidao)
    OR NEW.certidao IS DISTINCT FROM OLD.certidao
  THEN
    RAISE EXCEPTION 'Certidão arquivada não pode ser alterada.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_intimacoes_certidao ON intimacoes;
CREATE TRIGGER trg_intimacoes_certidao
  BEFORE UPDATE OF certidao, certidao_sha256, certidao_baixada_em, certidao_mime, certidao_bytes ON intimacoes
  FOR EACH ROW WHEN (OLD.certidao IS NOT NULL) EXECUTE FUNCTION proteger_certidao();

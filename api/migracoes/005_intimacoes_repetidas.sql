-- Intimações repetidas do DJEN (visto ao vivo em 06/12/2026, num processo do TJPI):
--   • a mesma decisão sai uma vez para cada parte/advogado, no mesmo dia, com ids diferentes e texto idêntico;
--   • a mesma decisão é republicada semanas depois, com o mesmo texto.
-- Agora cada texto de cada processo vira UMA intimação: a publicação mais recente (é a que conta para o prazo).
-- As outras ficam como cópias (principal_id), lidas e fora do Radar e das listas.

ALTER TABLE intimacoes
  ADD COLUMN chave_texto text,      -- md5(número do processo + texto normalizado)
  ADD COLUMN principal_id integer,  -- preenchido = cópia de outra intimação
  ADD FOREIGN KEY (conta_id, principal_id) REFERENCES intimacoes (conta_id, id) ON DELETE SET NULL (principal_id);
CREATE INDEX intimacoes_chave ON intimacoes (conta_id, chave_texto);
CREATE INDEX intimacoes_copias ON intimacoes (conta_id, principal_id) WHERE principal_id IS NOT NULL;

CREATE FUNCTION chave_intimacao(numero text, texto text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT md5(coalesce(numero, '') || '|' || btrim(regexp_replace(lower(coalesce(texto, '')), '\s+', ' ', 'g')))
$$;

-- Reagrupa as intimações com estas chaves. Roda com os direitos de quem chama: a RLS limita ao escritório atual.
CREATE FUNCTION agrupar_intimacoes(chaves text[]) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  -- principal = publicação mais recente do mesmo texto (empate: o maior id)
  WITH g AS (
    SELECT id, first_value(id) OVER (PARTITION BY conta_id, chave_texto ORDER BY data_disponibilizacao DESC, id DESC) AS principal
    FROM intimacoes WHERE chave_texto = ANY(chaves) AND NOT cancelada
  )
  UPDATE intimacoes i SET principal_id = NULLIF(g.principal, g.id)
  FROM g WHERE i.id = g.id AND i.principal_id IS DISTINCT FROM NULLIF(g.principal, g.id);

  -- cópia do MESMO dia que alguém da equipe já leu (outra parte/advogado) = a principal também já foi vista
  UPDATE intimacoes p SET lida_em = x.lida_em, lida_por = x.lida_por
  FROM (SELECT DISTINCT ON (c.principal_id) c.principal_id, c.lida_em, c.lida_por
        FROM intimacoes c JOIN intimacoes pr ON pr.id = c.principal_id
        WHERE c.chave_texto = ANY(chaves) AND c.lida_por IS NOT NULL AND c.data_disponibilizacao = pr.data_disponibilizacao
        ORDER BY c.principal_id, c.lida_em) x
  WHERE p.id = x.principal_id AND p.lida_em IS NULL;

  -- cópias nunca contam como novas
  UPDATE intimacoes SET lida_em = now() WHERE chave_texto = ANY(chaves) AND principal_id IS NOT NULL AND lida_em IS NULL;
END $$;

-- o que já está gravado
UPDATE intimacoes SET chave_texto = chave_intimacao(numero_limpo, texto);
SELECT agrupar_intimacoes(array_agg(DISTINCT chave_texto)) FROM intimacoes;

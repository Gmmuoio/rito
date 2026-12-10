-- Revisão de desempenho (integração sobre a #76).
-- A lista de processos ordena pelo número de movimentações NÃO vistas de cada processo (subconsulta por linha);
-- o índice parcial de 002 é só por escritório, então cada processo varria todas as suas movimentações.
CREATE INDEX IF NOT EXISTS movimentacoes_novas_processo ON movimentacoes (processo_id) WHERE vista_em IS NULL;

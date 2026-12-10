-- Revisão do MNI (PR #38): travas no banco, além das consultas.

-- 1) Credencial do PJe é PESSOAL: a RLS passa a isolar também por usuário (não só pelo filtro da consulta).
--    Rotina do servidor (sem usuário na sessão, usuario_atual() IS NULL) continua enxergando as do escritório.
DROP POLICY isolamento ON credenciais_mni;
CREATE POLICY isolamento ON credenciais_mni
  USING (conta_id = conta_atual() AND (usuario_atual() IS NULL OR usuario_id = usuario_atual()))
  WITH CHECK (conta_id = conta_atual() AND (usuario_atual() IS NULL OR usuario_id = usuario_atual()));

-- 2) Registro de acessos ao MNI é SÓ DE INCLUSÃO (issue #27): o papel do app lê e inclui, nunca altera nem apaga.
--    a) RLS: só há política de leitura e de inclusão (sem UPDATE/DELETE, nenhuma linha é alcançada);
--    b) permissão: src/migrar.js revoga UPDATE, DELETE e TRUNCATE do papel do app em toda tabela marcada com o
--       comentário "somente-inclusao" (o GRANT geral de cada migração não desfaz isso).
--    Quem é dono das tabelas (migração) continua podendo apagar, ex.: o escritório inteiro em ON DELETE CASCADE.
DROP POLICY isolamento ON mni_acessos;
CREATE POLICY leitura ON mni_acessos FOR SELECT USING (conta_id = conta_atual());
-- e o registro é de quem está na sessão: ninguém inclui acesso em nome de outra pessoa da equipe
CREATE POLICY inclusao ON mni_acessos FOR INSERT
  WITH CHECK (conta_id = conta_atual() AND (usuario_atual() IS NULL OR usuario_id = usuario_atual()));
COMMENT ON TABLE mni_acessos IS 'somente-inclusao: trilha de auditoria do MNI (quem consultou/baixou o quê e quando)';

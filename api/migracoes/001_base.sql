-- Rito: contas (escritórios), usuários e sessões.
-- Vários escritórios no mesmo banco. Cada tabela de dados tem conta_id e uma política de Row Level Security que só
-- libera as linhas da conta definida na conexão (app.conta_id). O usuário do banco da aplicação NÃO pode ser
-- superusuário nem dono das tabelas (senão a RLS não vale para ele).

-- conta da conexão atual; dá erro se não houver (melhor falhar do que mostrar dados de outro escritório)
CREATE FUNCTION conta_atual() RETURNS integer LANGUAGE sql STABLE AS
  $$ SELECT current_setting('app.conta_id')::integer $$;

-- ---------- sem RLS: acessadas só pelo módulo de autenticação ----------
CREATE TABLE contas (
  id            serial PRIMARY KEY,
  nome          text NOT NULL,
  ativo         boolean NOT NULL DEFAULT true,
  criado_em     timestamp(0) NOT NULL DEFAULT LOCALTIMESTAMP(0)
);

CREATE TABLE usuarios (
  id            serial PRIMARY KEY,
  conta_id      integer NOT NULL REFERENCES contas(id) ON DELETE CASCADE,
  nome          text NOT NULL,
  email         text NOT NULL,
  senha_hash    text NOT NULL,
  papel         text NOT NULL CHECK (papel IN ('dono', 'advogado', 'secretaria')),
  oab           text,                    -- ex.: "123456/SP" (aparece em documentos e na landing)
  ativo         boolean NOT NULL DEFAULT true,
  criado_em     timestamp(0) NOT NULL DEFAULT LOCALTIMESTAMP(0),
  ultimo_acesso timestamp(0)
);
CREATE UNIQUE INDEX usuarios_email ON usuarios (lower(email));
CREATE INDEX usuarios_conta ON usuarios (conta_id);

CREATE TABLE sessoes (
  id            text PRIMARY KEY,          -- SHA-256 do token do cookie (o token em si não fica no banco)
  usuario_id    integer NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  criado_em     timestamp(0) NOT NULL DEFAULT LOCALTIMESTAMP(0),
  expira_em     timestamp(0) NOT NULL,
  ip            text,
  agente        text
);
CREATE INDEX sessoes_usuario ON sessoes (usuario_id);

-- ---------- ajustes por escritório (com RLS) ----------
-- limites do Radar e outras preferências, em JSON: { "lead_horas_media": 2, ... }
CREATE TABLE ajustes (
  conta_id      integer PRIMARY KEY DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  dados         jsonb NOT NULL DEFAULT '{}',
  atualizado_em timestamp(0) NOT NULL DEFAULT LOCALTIMESTAMP(0)
);
ALTER TABLE ajustes ENABLE ROW LEVEL SECURITY;
ALTER TABLE ajustes FORCE ROW LEVEL SECURITY;
CREATE POLICY isolamento ON ajustes USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual());

-- Rito: intimações do DJEN (Diário de Justiça Eletrônico Nacional, CNJ).
-- Duas fontes de consulta: as OABs da equipe (pega intimação até de processo que ainda não está no Rito) e o número de
-- cada processo monitorado (o DJEN publica no dia; o DataJud pode levar semanas para ter um processo novo).
-- O texto é publicação oficial e pública, mas traz nomes de partes: fica só no escritório (RLS) e a secretaria não lê.

CREATE TABLE oabs_monitoradas (
  id                    serial PRIMARY KEY,
  conta_id              integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  usuario_id            integer,               -- advogado(a) da equipe dono(a) da inscrição
  numero                text NOT NULL,         -- só dígitos, sem zeros à esquerda
  uf                    text NOT NULL CHECK (uf ~ '^[A-Z]{2}$'),
  ativo                 boolean NOT NULL DEFAULT true,
  ultima_data           date,                  -- última data de disponibilização já consultada por completo
  consultado_em         timestamptz,
  proxima_consulta      timestamptz NOT NULL DEFAULT now(),
  falhas_seguidas       integer NOT NULL DEFAULT 0,
  ultimo_erro           text,
  criado_em             timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  UNIQUE (conta_id, numero, uf),
  FOREIGN KEY (conta_id, usuario_id) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (usuario_id)
);

-- consulta do DJEN por número de processo (independe do DataJud)
ALTER TABLE processos
  ADD COLUMN djen_consultado_em timestamptz,
  ADD COLUMN djen_proxima timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN djen_ultima_data date,
  ADD COLUMN djen_erro text;

CREATE TABLE intimacoes (
  id                    serial PRIMARY KEY,
  conta_id              integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  djen_id               bigint NOT NULL,       -- id da comunicação no DJEN
  hash                  text,
  numero_comunicacao    bigint,
  processo_id           integer,               -- ligado quando o número está cadastrado no escritório
  oab_id                integer,               -- por qual OAB chegou (null = pela consulta do processo)
  numero_limpo          text NOT NULL,         -- 20 dígitos
  numero_cnj            text,
  sigla_tribunal        text,
  tipo_comunicacao      text,                  -- Intimação, Citação, Lista de distribuição...
  tipo_documento        text,                  -- Decisão, Despacho, Sentença, Notificação...
  nome_orgao            text,
  nome_classe           text,
  meio                  text,
  data_disponibilizacao date NOT NULL,
  data_publicacao       date,                  -- 1º dia útil seguinte à disponibilização (Lei 11.419/2006, art. 4º, § 3º)
  texto                 text,
  link                  text,
  destinatarios         jsonb NOT NULL DEFAULT '[]',   -- [{ nome, polo }]
  advogados             jsonb NOT NULL DEFAULT '[]',   -- [{ nome, numero_oab, uf_oab }]
  cancelada             boolean NOT NULL DEFAULT false,
  lida_em               timestamptz,           -- null = nova (aparece no Radar)
  lida_por              integer,
  criado_em             timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  UNIQUE (conta_id, djen_id),
  FOREIGN KEY (conta_id, processo_id) REFERENCES processos (conta_id, id) ON DELETE SET NULL (processo_id),
  FOREIGN KEY (conta_id, oab_id) REFERENCES oabs_monitoradas (conta_id, id) ON DELETE SET NULL (oab_id),
  FOREIGN KEY (conta_id, lida_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (lida_por)
);
CREATE INDEX intimacoes_novas ON intimacoes (conta_id) WHERE lida_em IS NULL;
CREATE INDEX intimacoes_processo ON intimacoes (conta_id, numero_limpo, data_disponibilizacao DESC);

-- prazo criado a partir de uma intimação
ALTER TABLE prazos ADD COLUMN intimacao_id integer,
  ADD FOREIGN KEY (conta_id, intimacao_id) REFERENCES intimacoes (conta_id, id) ON DELETE SET NULL (intimacao_id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['oabs_monitoradas', 'intimacoes'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY isolamento ON %I USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual())', t);
  END LOOP;
END $$;

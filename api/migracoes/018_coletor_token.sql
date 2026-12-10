-- Coletor do token (certificado A3 no token USB, ou A1 instalado no Windows): um programa pequeno roda no computador
-- do advogado, onde o token está plugado, e faz a conexão com o MNI do PJe usando o certificado de lá. O Rito monta
-- as consultas e lê as respostas; a chave do certificado nunca sai do token.
--
-- Fluxo: o advogado pareia o computador (token de API com escopo "coletor", que só usa /api/coletor/agente/*),
-- aperta "Testar" ou "Coletar" no Rito, o coletor busca a tarefa, executa e devolve cada resultado. Tudo fica no log.

-- o escopo novo dos tokens de API
ALTER TABLE tokens_api DROP CONSTRAINT IF EXISTS tokens_api_escopo_check;
ALTER TABLE tokens_api ADD CONSTRAINT tokens_api_escopo_check CHECK (escopo IN ('leitura', 'escrita', 'coletor'));

-- cada computador pareado (um por token)
CREATE TABLE coletores (
  id               serial PRIMARY KEY,
  conta_id         integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  usuario_id       integer NOT NULL,
  token_id         integer NOT NULL UNIQUE REFERENCES tokens_api(id) ON DELETE CASCADE,
  nome             text NOT NULL,
  maquina          text,
  versao           text,
  certificado      jsonb,                  -- titular, CPF, emissor, validade, impressão (nunca a chave)
  ultimo_contato   timestamptz,
  revogado_em      timestamptz,
  criado_em        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  FOREIGN KEY (conta_id, usuario_id) REFERENCES usuarios (conta_id, id) ON DELETE CASCADE
);

-- endereço do MNI de cada tribunal para o coletor (sem senha: quem autentica é o certificado do token)
CREATE TABLE coletor_tribunais (
  id          serial PRIMARY KEY,
  conta_id    integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  usuario_id  integer NOT NULL,
  tribunal    text NOT NULL,
  endpoint    text NOT NULL,
  cpf         text,                        -- vazio: usa o CPF do certificado
  criado_em   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, usuario_id, tribunal),
  FOREIGN KEY (conta_id, usuario_id) REFERENCES usuarios (conta_id, id) ON DELETE CASCADE
);

-- cada pedido de teste ou de coleta
CREATE TABLE coletas (
  id             serial PRIMARY KEY,
  conta_id       integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  usuario_id     integer NOT NULL,
  coletor_id     integer,
  tipo           text NOT NULL CHECK (tipo IN ('teste', 'coleta')),
  status         text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'andamento', 'concluida', 'erro', 'cancelada')),
  total          integer NOT NULL DEFAULT 0,
  ok             integer NOT NULL DEFAULT 0,
  falhas         integer NOT NULL DEFAULT 0,
  resumo         text,
  criado_em      timestamptz NOT NULL DEFAULT now(),
  iniciado_em    timestamptz,
  atualizado_em  timestamptz NOT NULL DEFAULT now(),
  concluido_em   timestamptz,
  UNIQUE (conta_id, id),
  FOREIGN KEY (conta_id, usuario_id) REFERENCES usuarios (conta_id, id) ON DELETE CASCADE
);
CREATE INDEX coletas_fila ON coletas (conta_id, usuario_id, status, id);

-- os processos de uma coleta
CREATE TABLE coleta_itens (
  id           serial PRIMARY KEY,
  conta_id     integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  coleta_id    integer NOT NULL,
  processo_id  integer NOT NULL,
  tribunal     text NOT NULL,
  status       text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'ok', 'erro')),
  erro         text,
  duracao_ms   integer,
  concluido_em timestamptz,
  UNIQUE (conta_id, id),
  FOREIGN KEY (conta_id, coleta_id) REFERENCES coletas (conta_id, id) ON DELETE CASCADE
);
CREATE INDEX coleta_itens_coleta ON coleta_itens (conta_id, coleta_id);

-- o registro (log) de cada passo: do servidor e do coletor
CREATE TABLE coleta_log (
  id           bigserial PRIMARY KEY,
  conta_id     integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  coleta_id    integer,
  coletor_id   integer,
  usuario_id   integer,
  processo_id  integer,
  nivel        text NOT NULL CHECK (nivel IN ('info', 'ok', 'aviso', 'erro')),
  origem       text NOT NULL CHECK (origem IN ('servidor', 'coletor')),
  mensagem     text NOT NULL,
  em           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX coleta_log_conta ON coleta_log (conta_id, id DESC);
CREATE INDEX coleta_log_coleta ON coleta_log (conta_id, coleta_id, id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['coletores', 'coletor_tribunais', 'coletas', 'coleta_itens', 'coleta_log'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY isolamento ON %I USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual())', t);
  END LOOP;
END $$;

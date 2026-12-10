-- MNI (Modelo Nacional de Interoperabilidade, CNJ, versão 2.2.2) do PJe: consulta do processo com a credencial do
-- advogado (CPF + senha do PJe e, se o tribunal exigir, o certificado A1 em TLS mútuo).
-- Traz o que o DataJud e o DJEN não trazem: valor da causa, partes com CPF/CNPJ e a lista de documentos dos autos.
-- Os documentos não ficam guardados: são baixados na hora, sob pedido, e cada download fica registrado.

-- credencial de cada advogado em cada tribunal (pessoal: a senha e o certificado são dele)
CREATE TABLE credenciais_mni (
  id                 serial PRIMARY KEY,
  conta_id           integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  usuario_id         integer NOT NULL,
  tribunal           text NOT NULL,          -- índice do DataJud: tjmt, trt1, trf1...
  endpoint           text NOT NULL,          -- https://...jus.br/.../intercomunicacao
  cpf                text NOT NULL,
  senha_cifrada      text,                   -- senha do PJe (src/segredos.js)
  pfx_cifrado        text,                   -- certificado A1 (.pfx em base64, cifrado)
  pfx_senha_cifrada  text,
  certificado        jsonb,                  -- titular, emissor e validade (para a tela; nunca a chave)
  ultimo_uso         timestamptz,
  ultimo_erro        text,
  criado_em          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  UNIQUE (conta_id, usuario_id, tribunal),
  FOREIGN KEY (conta_id, usuario_id) REFERENCES usuarios (conta_id, id) ON DELETE CASCADE
);

ALTER TABLE processos
  ADD COLUMN IF NOT EXISTS valor_causa numeric(16, 2),
  ADD COLUMN competencia integer,
  ADD COLUMN codigo_localidade text,
  ADD COLUMN mni_consultado_em timestamptz,
  ADD COLUMN mni_erro text;

-- partes vindas do MNI (substituídas a cada consulta)
CREATE TABLE processo_partes (
  id            serial PRIMARY KEY,
  conta_id      integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  processo_id   integer NOT NULL,
  polo          text NOT NULL,               -- AT, PA, TC, FL, TJ, AD, VI (MNI)
  nome          text NOT NULL,
  tipo_pessoa   text,                        -- fisica, juridica, autoridade, orgaorepresentacao
  documento     text,                        -- CPF/CNPJ (só dígitos)
  advogados     jsonb NOT NULL DEFAULT '[]', -- [{ nome, oab, tipo }]
  UNIQUE (conta_id, id),
  FOREIGN KEY (conta_id, processo_id) REFERENCES processos (conta_id, id) ON DELETE CASCADE
);
CREATE INDEX processo_partes_processo ON processo_partes (conta_id, processo_id);

-- lista de documentos dos autos (só os metadados)
CREATE TABLE processo_documentos (
  id             serial PRIMARY KEY,
  conta_id       integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  processo_id    integer NOT NULL,
  id_documento   text NOT NULL,              -- idDocumento no tribunal
  tipo           text,
  descricao      text,
  data_hora      timestamptz,
  mimetype       text,
  nivel_sigilo   integer,
  vinculado_a    text,                       -- idDocumento do documento principal (anexos)
  UNIQUE (conta_id, id),
  UNIQUE (conta_id, processo_id, id_documento),
  FOREIGN KEY (conta_id, processo_id) REFERENCES processos (conta_id, id) ON DELETE CASCADE
);

-- cada consulta e cada download pelo MNI (quem, quando, o quê)
CREATE TABLE mni_acessos (
  id             serial PRIMARY KEY,
  conta_id       integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  usuario_id     integer,
  processo_id    integer,
  acao           text NOT NULL CHECK (acao IN ('consulta', 'documento', 'teste')),
  id_documento   text,
  ok             boolean NOT NULL,
  erro           text,
  criado_em      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX mni_acessos_conta ON mni_acessos (conta_id, criado_em DESC);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['credenciais_mni', 'mni_acessos'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY isolamento ON %I USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual())', t);
  END LOOP;
  -- partes e documentos seguem a visibilidade do processo (como as movimentações, migracoes/008)
  FOREACH t IN ARRAY ARRAY['processo_partes', 'processo_documentos'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY isolamento ON %I USING (conta_id = conta_atual() AND EXISTS (SELECT 1 FROM processos p WHERE p.id = %I.processo_id)) WITH CHECK (conta_id = conta_atual())', t, t);
  END LOOP;
END $$;

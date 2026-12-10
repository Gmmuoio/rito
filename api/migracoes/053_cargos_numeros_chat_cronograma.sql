-- Cargos, números de WhatsApp por equipe, chat da equipe e cronograma do processo (modelo do Zapflow, no Rito).
--
-- 1. cargos: o escritório cria os seus (Recepcionista, Estagiário, Financeiro...). Cada cargo tem um papel de base
--    (advogado | estagiario | secretaria: é o que a RLS de processos já entende) e, por cima dele, o que cada tela
--    pode: ver / criar / editar / apagar por módulo, ações especiais, alcance das conversas do WhatsApp e se vê
--    valores em R$. O cargo só RESTRINGE o papel, nunca amplia (src/cargos.js confere cada rota no servidor).
-- 2. wa_numeros: o escritório pode ter vários números. Cada um tem o próprio provedor, credenciais cifradas e token
--    de webhook, e atende as equipes ligadas a ele (wa_numero_setores). A conversa guarda por qual número chegou.
-- 3. chat_mensagens: a equipe conversando sem WhatsApp. Salas: escritorio, eq:<equipe>, dm:<a>:<b>. Texto cifrado.
-- 4. processo_etapas: cronograma do processo (etapas com duração, prevista, realizada e prometida ao cliente).

CREATE TABLE IF NOT EXISTS cargos (
  id            serial PRIMARY KEY,
  conta_id      integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  nome          text NOT NULL CHECK (length(nome) BETWEEN 1 AND 60),
  cor           text NOT NULL DEFAULT '#3f3f46' CHECK (cor ~ '^#[0-9a-fA-F]{6}$'),
  descricao     text CHECK (descricao IS NULL OR length(descricao) <= 300),
  papel_base    text NOT NULL CHECK (papel_base IN ('advogado', 'estagiario', 'secretaria')),
  nivel         integer NOT NULL DEFAULT 5 CHECK (nivel BETWEEN 2 AND 9),
  permissoes    jsonb NOT NULL DEFAULT '{}'::jsonb,
  criado_por    integer,
  criado_em     timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS cargos_nome_idx ON cargos (conta_id, lower(nome));

ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS cargo_id integer;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'usuarios_cargo_fk') THEN
    ALTER TABLE usuarios ADD CONSTRAINT usuarios_cargo_fk
      FOREIGN KEY (conta_id, cargo_id) REFERENCES cargos (conta_id, id) ON DELETE SET NULL (cargo_id);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS wa_numeros (
  id             serial PRIMARY KEY,
  conta_id       integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  nome           text NOT NULL CHECK (length(nome) BETWEEN 1 AND 60),
  cor            text NOT NULL DEFAULT '#3f3f46' CHECK (cor ~ '^#[0-9a-fA-F]{6}$'),
  telefone       text CHECK (telefone IS NULL OR telefone ~ '^[0-9]{8,15}$'),
  provedor       text NOT NULL DEFAULT 'simulador' CHECK (provedor IN ('simulador', 'meta', 'evolution', 'waha', 'zapi', 'uazapi')),
  config         jsonb NOT NULL DEFAULT '{}'::jsonb,   -- campos do provedor; os secretos só como *_cifrado
  webhook_token  text,
  ativo          boolean NOT NULL DEFAULT true,
  conectado      boolean NOT NULL DEFAULT false,
  criado_em      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS wa_numeros_nome_idx ON wa_numeros (conta_id, lower(nome));

CREATE TABLE IF NOT EXISTS wa_numero_setores (
  conta_id   integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  numero_id  integer NOT NULL,
  setor_id   integer NOT NULL,
  PRIMARY KEY (conta_id, numero_id, setor_id),
  FOREIGN KEY (conta_id, numero_id) REFERENCES wa_numeros (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, setor_id) REFERENCES wa_setores (conta_id, id) ON DELETE CASCADE
);

-- webhook de cada número: sem RLS (como wa_webhook_rotas), acha escritório e número pelo SHA-256 do token
CREATE TABLE IF NOT EXISTS wa_numero_rotas (
  token_hash  text PRIMARY KEY,
  conta_id    integer NOT NULL REFERENCES contas(id) ON DELETE CASCADE,
  numero_id   integer NOT NULL,
  criado_em   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, numero_id)
);

ALTER TABLE wa_conversas ADD COLUMN IF NOT EXISTS numero_id integer;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'wa_conversas_numero_fk') THEN
    ALTER TABLE wa_conversas ADD CONSTRAINT wa_conversas_numero_fk
      FOREIGN KEY (conta_id, numero_id) REFERENCES wa_numeros (conta_id, id) ON DELETE SET NULL (numero_id);
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS wa_conversas_numero ON wa_conversas (conta_id, numero_id);

CREATE TABLE IF NOT EXISTS chat_mensagens (
  id          bigserial PRIMARY KEY,
  conta_id    integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  sala        text NOT NULL CHECK (sala ~ '^(escritorio|eq:[0-9]+|dm:[0-9]+:[0-9]+)$'),
  autor_id    integer NOT NULL,
  texto       text NOT NULL,      -- cifrado (src/segredos.js, contexto chat:conta:<id>:<sala>)
  criado_em   timestamptz NOT NULL DEFAULT now(),
  apagada_em  timestamptz,
  FOREIGN KEY (conta_id, autor_id) REFERENCES usuarios (conta_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS chat_mensagens_sala ON chat_mensagens (conta_id, sala, id DESC);

CREATE TABLE IF NOT EXISTS chat_lidos (
  conta_id    integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  sala        text NOT NULL,
  usuario_id  integer NOT NULL,
  ultimo_id   bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (conta_id, sala, usuario_id),
  FOREIGN KEY (conta_id, usuario_id) REFERENCES usuarios (conta_id, id) ON DELETE CASCADE
);

ALTER TABLE processos ADD COLUMN IF NOT EXISTS cronograma_inicio date;
CREATE TABLE IF NOT EXISTS processo_etapas (
  id               serial PRIMARY KEY,
  conta_id         integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  processo_id      integer NOT NULL,
  ordem            integer NOT NULL DEFAULT 0,
  nome             text NOT NULL CHECK (length(nome) BETWEEN 1 AND 120),
  duracao_dias     integer NOT NULL DEFAULT 30 CHECK (duracao_dias BETWEEN 0 AND 3650),
  paralela         boolean NOT NULL DEFAULT false,
  data_planejada   date,      -- a do plano inicial: nunca muda depois de calculada
  data_prevista    date,      -- a esperada agora (recalculada)
  prevista_fixada  date,      -- mudada à mão (com motivo): empurra as seguintes
  data_realizada   date,
  data_prometida   date,      -- o que foi dito ao cliente
  status           text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'andamento', 'concluida')),
  motivo           text CHECK (motivo IS NULL OR length(motivo) <= 300),
  criado_em        timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (conta_id, processo_id) REFERENCES processos (conta_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS processo_etapas_proc ON processo_etapas (conta_id, processo_id, ordem);

-- isolamento por escritório (FORCE: nem o dono da tabela escapa)
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['cargos', 'wa_numeros', 'wa_numero_setores', 'chat_mensagens', 'chat_lidos'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'isolamento') THEN
      EXECUTE format('CREATE POLICY isolamento ON %I USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual())', t);
    END IF;
  END LOOP;
END $$;

-- etapas seguem o processo (quem não vê o processo não vê o cronograma) e somem para quem está em "só a lista"
ALTER TABLE processo_etapas ENABLE ROW LEVEL SECURITY;
ALTER TABLE processo_etapas FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'processo_etapas' AND policyname = 'isolamento') THEN
    CREATE POLICY isolamento ON processo_etapas
      USING (conta_id = conta_atual() AND NOT so_lista_processos() AND EXISTS (SELECT 1 FROM processos p WHERE p.id = processo_etapas.processo_id))
      WITH CHECK (conta_id = conta_atual() AND NOT so_lista_processos() AND EXISTS (SELECT 1 FROM processos p WHERE p.id = processo_etapas.processo_id));
  END IF;
END $$;

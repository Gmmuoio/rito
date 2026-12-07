-- Rito: dados do escritório (clientes, processos, movimentações, prazos, tarefas, leads, documentos pendentes).
-- Toda tabela tem conta_id + RLS. As chaves estrangeiras levam o conta_id junto (conta_id, x_id): assim nenhuma
-- linha consegue apontar para um cliente, processo ou usuário de OUTRO escritório (a FK não passa pela RLS).
-- Requer PostgreSQL 15+ (ON DELETE SET NULL com lista de colunas).

ALTER TABLE usuarios ADD CONSTRAINT usuarios_conta_id UNIQUE (conta_id, id);

-- ---------- clientes ----------
CREATE TABLE clientes (
  id              serial PRIMARY KEY,
  conta_id        integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  nome            text NOT NULL,
  tipo_pessoa     text NOT NULL DEFAULT 'PF' CHECK (tipo_pessoa IN ('PF', 'PJ')),
  cpf_cnpj        text,                      -- só dígitos
  telefone        text,
  email           text,
  endereco        text,
  observacoes     text,
  responsavel_id  integer,
  ativo           boolean NOT NULL DEFAULT true,
  criado_em       timestamptz NOT NULL DEFAULT now(),
  atualizado_em   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  UNIQUE (conta_id, cpf_cnpj),
  FOREIGN KEY (conta_id, responsavel_id) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (responsavel_id)
);
CREATE INDEX clientes_nome ON clientes (conta_id, lower(nome));

-- ---------- processos (monitorados pelo DataJud) ----------
CREATE TABLE processos (
  id                      serial PRIMARY KEY,
  conta_id                integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  numero_cnj              text NOT NULL,         -- formatado: NNNNNNN-DD.AAAA.J.TR.OOOO
  numero_limpo            text NOT NULL,         -- 20 dígitos (como o DataJud usa)
  tribunal                text,                  -- índice do DataJud: tjsp, trt2, trf3, stj...
  segmento                integer NOT NULL,      -- J do número CNJ
  classe                  text,
  assuntos                jsonb NOT NULL DEFAULT '[]',
  orgao_julgador          text,
  grau                    text,
  graus                   jsonb NOT NULL DEFAULT '[]',  -- um registro por grau/instância no DataJud
  data_ajuizamento        date,
  nivel_sigilo            integer,
  responsavel_id          integer,
  anotacoes               text,
  monitorar               boolean NOT NULL DEFAULT true,
  arquivado_em            timestamptz,
  encontrado              boolean,               -- null = ainda não consultado; false = DataJud não achou
  sincronizado_em         timestamptz,
  proxima_sincronizacao   timestamptz NOT NULL DEFAULT now(),
  falhas_seguidas         integer NOT NULL DEFAULT 0,
  ultimo_erro             text,
  datajud_atualizado_em   timestamptz,           -- dataHoraUltimaAtualizacao informada pelo DataJud
  criado_em               timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  UNIQUE (conta_id, numero_limpo),
  FOREIGN KEY (conta_id, responsavel_id) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (responsavel_id)
);
-- a rotina procura os que já podem ser consultados
CREATE INDEX processos_fila ON processos (proxima_sincronizacao) WHERE monitorar AND arquivado_em IS NULL;

CREATE TABLE processo_clientes (
  conta_id      integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  processo_id   integer NOT NULL,
  cliente_id    integer NOT NULL,
  polo          text NOT NULL DEFAULT 'ativo' CHECK (polo IN ('ativo', 'passivo', 'terceiro')),
  PRIMARY KEY (processo_id, cliente_id),
  FOREIGN KEY (conta_id, processo_id) REFERENCES processos (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, cliente_id) REFERENCES clientes (conta_id, id) ON DELETE CASCADE
);
CREATE INDEX processo_clientes_cliente ON processo_clientes (conta_id, cliente_id);

CREATE TABLE movimentacoes (
  id            serial PRIMARY KEY,
  conta_id      integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  processo_id   integer NOT NULL,
  grau          text,
  data_hora     timestamptz NOT NULL,
  codigo        integer,                 -- código da Tabela Processual Unificada (CNJ)
  nome          text NOT NULL,
  complementos  jsonb NOT NULL DEFAULT '[]',
  orgao         text,
  relevante     boolean NOT NULL DEFAULT false,
  impressao     text NOT NULL,           -- sha256 de grau+data_hora+codigo+nome+complementos: nunca entra duas vezes
  vista_em      timestamptz,             -- null = nova (aparece no Radar)
  vista_por     integer,
  criado_em     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  UNIQUE (processo_id, impressao),
  FOREIGN KEY (conta_id, processo_id) REFERENCES processos (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, vista_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (vista_por)
);
CREATE INDEX movimentacoes_linha ON movimentacoes (conta_id, processo_id, data_hora DESC);
CREATE INDEX movimentacoes_novas ON movimentacoes (conta_id) WHERE vista_em IS NULL;

-- ---------- prazos ----------
CREATE TABLE prazos (
  id               serial PRIMARY KEY,
  conta_id         integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  processo_id      integer,
  cliente_id       integer,
  movimentacao_id  integer,
  descricao        text NOT NULL,
  inicio           date,
  dias             integer CHECK (dias IS NULL OR dias BETWEEN 1 AND 3650),
  dias_uteis       boolean NOT NULL DEFAULT true,
  vencimento       date NOT NULL,
  situacao         text NOT NULL DEFAULT 'aberto' CHECK (situacao IN ('aberto', 'cumprido', 'perdido')),
  responsavel_id   integer,
  cumprido_em      timestamptz,
  cumprido_por     integer,
  criado_por       integer,
  criado_em        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  FOREIGN KEY (conta_id, processo_id) REFERENCES processos (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, cliente_id) REFERENCES clientes (conta_id, id) ON DELETE SET NULL (cliente_id),
  FOREIGN KEY (conta_id, movimentacao_id) REFERENCES movimentacoes (conta_id, id) ON DELETE SET NULL (movimentacao_id),
  FOREIGN KEY (conta_id, responsavel_id) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (responsavel_id),
  FOREIGN KEY (conta_id, cumprido_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (cumprido_por),
  FOREIGN KEY (conta_id, criado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (criado_por)
);
CREATE INDEX prazos_radar ON prazos (conta_id, situacao, vencimento);
CREATE INDEX prazos_processo ON prazos (conta_id, processo_id);

-- cada adiamento fica registrado, com o motivo e quem fez
CREATE TABLE prazos_historico (
  id                 serial PRIMARY KEY,
  conta_id           integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  prazo_id           integer NOT NULL,
  vencimento_antes   date NOT NULL,
  vencimento_depois  date NOT NULL,
  motivo             text NOT NULL,
  usuario_id         integer,
  em                 timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (conta_id, prazo_id) REFERENCES prazos (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, usuario_id) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (usuario_id)
);

-- ---------- tarefas ----------
CREATE TABLE tarefas (
  id              serial PRIMARY KEY,
  conta_id        integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  titulo          text NOT NULL,
  descricao       text,
  vencimento      date,
  responsavel_id  integer,
  cliente_id      integer,
  processo_id     integer,
  situacao        text NOT NULL DEFAULT 'aberta' CHECK (situacao IN ('aberta', 'concluida', 'cancelada')),
  concluida_em    timestamptz,
  criado_por      integer,
  criado_em       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  FOREIGN KEY (conta_id, responsavel_id) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (responsavel_id),
  FOREIGN KEY (conta_id, cliente_id) REFERENCES clientes (conta_id, id) ON DELETE SET NULL (cliente_id),
  FOREIGN KEY (conta_id, processo_id) REFERENCES processos (conta_id, id) ON DELETE SET NULL (processo_id),
  FOREIGN KEY (conta_id, criado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (criado_por)
);
CREATE INDEX tarefas_radar ON tarefas (conta_id, situacao, vencimento);

-- ---------- leads (formulário da landing, WhatsApp, indicação) ----------
CREATE TABLE leads (
  id                  serial PRIMARY KEY,
  conta_id            integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  nome                text,
  telefone            text,
  email               text,
  mensagem            text,
  origem              text NOT NULL DEFAULT 'site' CHECK (origem IN ('site', 'whatsapp', 'indicacao', 'outro')),
  wa_contato_id       integer,               -- contato do WhatsApp (quando o módulo de conversas estiver ligado)
  responsavel_id      integer,
  situacao            text NOT NULL DEFAULT 'novo' CHECK (situacao IN ('novo', 'em_atendimento', 'virou_cliente', 'arquivado')),
  ultima_entrada_em   timestamptz NOT NULL DEFAULT now(),  -- última mensagem DO lead
  ultima_resposta_em  timestamptz,                         -- última resposta da equipe
  cliente_id          integer,
  criado_em           timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  FOREIGN KEY (conta_id, responsavel_id) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (responsavel_id),
  FOREIGN KEY (conta_id, cliente_id) REFERENCES clientes (conta_id, id) ON DELETE SET NULL (cliente_id)
);
CREATE INDEX leads_radar ON leads (conta_id, situacao, ultima_entrada_em);

-- ---------- documentos pedidos ao cliente ----------
CREATE TABLE documentos_pendentes (
  id              serial PRIMARY KEY,
  conta_id        integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  cliente_id      integer NOT NULL,
  processo_id     integer,
  prazo_id        integer,
  descricao       text NOT NULL,           -- "RG", "comprovante de residência"...
  pedido_em       timestamptz NOT NULL DEFAULT now(),
  ate             date,
  situacao        text NOT NULL DEFAULT 'pendente' CHECK (situacao IN ('pendente', 'recebido', 'cancelado')),
  recebido_em     timestamptz,
  cobrado_em      timestamptz,
  vezes_cobrado   integer NOT NULL DEFAULT 0,
  criado_por      integer,
  UNIQUE (conta_id, id),
  FOREIGN KEY (conta_id, cliente_id) REFERENCES clientes (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, processo_id) REFERENCES processos (conta_id, id) ON DELETE SET NULL (processo_id),
  FOREIGN KEY (conta_id, prazo_id) REFERENCES prazos (conta_id, id) ON DELETE SET NULL (prazo_id),
  FOREIGN KEY (conta_id, criado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (criado_por)
);
CREATE INDEX documentos_pendentes_radar ON documentos_pendentes (conta_id, situacao, ate);

-- ---------- isolamento por escritório em todas as tabelas acima ----------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['clientes', 'processos', 'processo_clientes', 'movimentacoes', 'prazos', 'prazos_historico',
                           'tarefas', 'leads', 'documentos_pendentes'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY isolamento ON %I USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual())', t);
  END LOOP;
END $$;

-- O que faltava para a API do Rito ficar no nível de uma API jurídica comercial (referência: Escavador), usando só
-- fontes gratuitas e oficiais (DataJud e DJEN):
--   • capa do processo mais completa (códigos CNJ, sistema, formato);
--   • registro das consultas avulsas ao DJEN (quem consultou o quê, quando);
--   • monitoramento do nome de um CLIENTE no DJEN (avisa quando aparece num processo que o escritório não tem);
--   • webhooks assinados (avisos para outros sistemas);
--   • tokens de API pessoais (usar a API de outro sistema, servidor a servidor).

ALTER TABLE processos
  ADD COLUMN classe_codigo integer,
  ADD COLUMN sistema text,
  ADD COLUMN formato text;

-- consultas avulsas ao DJEN: ficam registradas (finalidade e responsabilidade, LGPD)
CREATE TABLE consultas_registro (
  id            serial PRIMARY KEY,
  conta_id      integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  usuario_id    integer,
  tipo          text NOT NULL CHECK (tipo IN ('oab', 'parte', 'processo')),
  termo         text NOT NULL,
  periodo_de    date,
  periodo_ate   date,
  resultados    integer,
  criado_em     timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (conta_id, usuario_id) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (usuario_id)
);
CREATE INDEX consultas_registro_conta ON consultas_registro (conta_id, criado_em DESC);

-- nome de cliente monitorado no DJEN ("novos processos do envolvido")
CREATE TABLE termos_monitorados (
  id                serial PRIMARY KEY,
  conta_id          integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  cliente_id        integer NOT NULL,      -- só nome de cliente do escritório (finalidade: proteger o cliente)
  termo             text NOT NULL,         -- nome exatamente como sai nas publicações
  ativo             boolean NOT NULL DEFAULT true,
  ultima_data       date,                  -- até quando já foi consultado
  proxima_consulta  timestamptz NOT NULL DEFAULT now(),
  consultado_em     timestamptz,
  falhas_seguidas   integer NOT NULL DEFAULT 0,
  ultimo_erro       text,
  criado_por        integer,
  criado_em         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  UNIQUE (conta_id, cliente_id, termo),
  FOREIGN KEY (conta_id, cliente_id) REFERENCES clientes (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, criado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (criado_por)
);

-- onde o nome apareceu: um registro por processo (sem guardar o texto da publicação)
CREATE TABLE termo_aparicoes (
  id                serial PRIMARY KEY,
  conta_id          integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  termo_id          integer NOT NULL,
  numero_limpo      text NOT NULL,
  numero_cnj        text,
  sigla_tribunal    text,
  polo              text,                  -- A (ativo) / P (passivo), como o DJEN informa
  primeira_data     date NOT NULL,
  ultima_data       date NOT NULL,
  publicacoes       integer NOT NULL DEFAULT 1,
  tipo_documento    text,
  processo_id       integer,               -- preenchido quando o processo já está (ou passa a estar) cadastrado
  vista_em          timestamptz,           -- null = nova (aparece no Radar, se o processo não está cadastrado)
  criado_em         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  UNIQUE (conta_id, termo_id, numero_limpo),
  FOREIGN KEY (conta_id, termo_id) REFERENCES termos_monitorados (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, processo_id) REFERENCES processos (conta_id, id) ON DELETE SET NULL (processo_id)
);

-- webhooks: o escritório recebe avisos em outro sistema (assinatura HMAC-SHA256 com segredo próprio)
CREATE TABLE webhooks (
  id              serial PRIMARY KEY,
  conta_id        integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  url             text NOT NULL,
  eventos         text[] NOT NULL,
  segredo_cifrado text NOT NULL,           -- src/segredos.js
  ativo           boolean NOT NULL DEFAULT true,
  falhas_seguidas integer NOT NULL DEFAULT 0,
  ultimo_erro     text,
  criado_por      integer,
  criado_em       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  FOREIGN KEY (conta_id, criado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (criado_por)
);
CREATE TABLE webhook_entregas (
  id                serial PRIMARY KEY,
  conta_id          integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  webhook_id        integer NOT NULL,
  evento            text NOT NULL,
  dados             jsonb NOT NULL,
  situacao          text NOT NULL DEFAULT 'pendente' CHECK (situacao IN ('pendente', 'entregue', 'erro')),
  tentativas        integer NOT NULL DEFAULT 0,
  proxima_tentativa timestamptz NOT NULL DEFAULT now(),
  resposta_status   integer,
  erro              text,
  entregue_em       timestamptz,
  criado_em         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  FOREIGN KEY (conta_id, webhook_id) REFERENCES webhooks (conta_id, id) ON DELETE CASCADE
);
CREATE INDEX webhook_entregas_fila ON webhook_entregas (proxima_tentativa) WHERE situacao = 'pendente';

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['consultas_registro', 'termos_monitorados', 'termo_aparicoes', 'webhooks', 'webhook_entregas'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY isolamento ON %I USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual())', t);
  END LOOP;
END $$;

-- tokens de API pessoais: agem como o usuário (com o papel e os processos dele). Sem RLS, como sessoes: é consultada
-- antes de saber quem é. Só o hash fica guardado.
CREATE TABLE tokens_api (
  id            serial PRIMARY KEY,
  conta_id      integer NOT NULL REFERENCES contas(id) ON DELETE CASCADE,
  usuario_id    integer NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  nome          text NOT NULL,
  hash          text NOT NULL,
  fim           text NOT NULL,
  escopo        text NOT NULL DEFAULT 'leitura' CHECK (escopo IN ('leitura', 'escrita')),
  expira_em     timestamptz,
  ultimo_uso    timestamptz,
  revogado_em   timestamptz,
  criado_em     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX tokens_api_usuario ON tokens_api (usuario_id);

-- Cobrança (Issue #58, fase 2): categorias profissionais, tabelas de honorários, regime de cobrança por caso
-- e permissões extras por usuário (aprovar horas, faturar, gerir cobrança).

-- ---------- categorias profissionais (customizáveis: "Advogado Sênior 4", "Estagiário 2º ano") ----------
CREATE TABLE categorias_profissionais (
  id            serial PRIMARY KEY,
  conta_id      integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  nome          text NOT NULL,
  cargo         text,                      -- agrupador opcional: "Advogado", "Estagiário"
  nivel         integer CHECK (nivel IS NULL OR nivel BETWEEN 0 AND 99),
  ordem         integer NOT NULL DEFAULT 0,
  ativa         boolean NOT NULL DEFAULT true,
  criado_em     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id)
);
CREATE UNIQUE INDEX categorias_profissionais_nome ON categorias_profissionais (conta_id, lower(nome));

-- ---------- por usuário: categoria e permissões extras ----------
-- aprovar_horas: só nos casos em que é responsável · aprovar_horas_todos: em todos os casos
-- faturar: gerar e emitir faturas · gerir_cobranca: categorias, tabelas e regime de cobrança dos casos
ALTER TABLE usuarios ADD COLUMN categoria_id integer;
ALTER TABLE usuarios ADD CONSTRAINT usuarios_categoria_fk
  FOREIGN KEY (conta_id, categoria_id) REFERENCES categorias_profissionais (conta_id, id) ON DELETE SET NULL (categoria_id);
ALTER TABLE usuarios ADD COLUMN permissoes_extras text[] NOT NULL DEFAULT '{}'
  CHECK (permissoes_extras <@ ARRAY['aprovar_horas', 'aprovar_horas_todos', 'faturar', 'gerir_cobranca']::text[]);

-- ---------- tabelas de honorários (valor da hora por categoria) ----------
CREATE TABLE tabelas_honorarios (
  id                serial PRIMARY KEY,
  conta_id          integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  nome              text NOT NULL,
  padrao            boolean NOT NULL DEFAULT false,  -- tabela do escritório quando o caso não indica outra
  vigencia_inicio   date,
  vigencia_fim      date,
  ativa             boolean NOT NULL DEFAULT true,
  observacoes       text,
  criado_em         timestamptz NOT NULL DEFAULT now(),
  atualizado_em     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  CHECK (vigencia_fim IS NULL OR vigencia_inicio IS NULL OR vigencia_fim >= vigencia_inicio)
);
CREATE UNIQUE INDEX tabelas_honorarios_uma_padrao ON tabelas_honorarios (conta_id) WHERE padrao;

CREATE TABLE tabelas_honorarios_itens (
  conta_id              integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  tabela_id             integer NOT NULL,
  categoria_id          integer NOT NULL,
  valor_hora_centavos   integer NOT NULL CHECK (valor_hora_centavos >= 0 AND valor_hora_centavos <= 100000000),
  PRIMARY KEY (tabela_id, categoria_id),
  FOREIGN KEY (conta_id, tabela_id) REFERENCES tabelas_honorarios (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, categoria_id) REFERENCES categorias_profissionais (conta_id, id) ON DELETE CASCADE
);

-- ---------- regime de cobrança do caso (um por caso; histórico na auditoria) ----------
CREATE TABLE casos_cobranca (
  caso_id                       integer PRIMARY KEY,
  conta_id                      integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  regime                        text NOT NULL CHECK (regime IN ('por_hora', 'fixo', 'por_processo')),
  tabela_id                     integer,               -- por_hora e excedente da franquia; vazio = tabela padrão
  teto_centavos                 integer CHECK (teto_centavos IS NULL OR teto_centavos > 0),
  teto_periodo                  text CHECK (teto_periodo IS NULL OR teto_periodo IN ('mensal', 'total')),
  valor_fixo_centavos           integer CHECK (valor_fixo_centavos IS NULL OR valor_fixo_centavos >= 0),
  periodicidade                 text CHECK (periodicidade IS NULL OR periodicidade IN ('mensal', 'unico')),
  franquia_minutos              integer CHECK (franquia_minutos IS NULL OR franquia_minutos > 0),
  valor_por_processo_centavos   integer CHECK (valor_por_processo_centavos IS NULL OR valor_por_processo_centavos >= 0),
  percentual_exito              numeric(5, 2) CHECK (percentual_exito IS NULL OR (percentual_exito >= 0 AND percentual_exito <= 100)),
  observacoes                   text,
  atualizado_em                 timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (conta_id, caso_id) REFERENCES casos (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, tabela_id) REFERENCES tabelas_honorarios (conta_id, id) ON DELETE SET NULL (tabela_id),
  CHECK ((teto_centavos IS NULL) = (teto_periodo IS NULL)),
  CHECK (regime <> 'fixo' OR (valor_fixo_centavos IS NOT NULL AND periodicidade IS NOT NULL)),
  CHECK (regime <> 'por_processo' OR valor_por_processo_centavos IS NOT NULL),
  CHECK (regime = 'fixo' OR franquia_minutos IS NULL),
  CHECK (regime = 'por_hora' OR teto_centavos IS NULL)
);

-- valor da hora de um profissional específico num caso (sobrepõe a tabela)
CREATE TABLE casos_valores_profissional (
  conta_id              integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  caso_id               integer NOT NULL,
  usuario_id            integer NOT NULL,
  valor_hora_centavos   integer NOT NULL CHECK (valor_hora_centavos >= 0 AND valor_hora_centavos <= 100000000),
  PRIMARY KEY (caso_id, usuario_id),
  FOREIGN KEY (conta_id, caso_id) REFERENCES casos (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, usuario_id) REFERENCES usuarios (conta_id, id) ON DELETE CASCADE
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['categorias_profissionais', 'tabelas_honorarios', 'tabelas_honorarios_itens', 'casos_cobranca', 'casos_valores_profissional'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY isolamento ON %I USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual())', t);
  END LOOP;
END $$;

-- Revisão de horas e faturas (Issue #58, fase 4).
-- Revisão: aprovar (com ajuste opcional de minutos cobrados) ou glosar, sempre com motivo quando reduz.
-- Fatura: por caso e período, numerada por escritório; ao emitir, as horas ficam "faturado" e a fatura vira
-- uma conta a receber em honorarios (modalidade própria 'fatura', descrição "Fatura nº N"). Cancelar devolve as horas.

-- ---------- honorarios: modalidade 'fatura' (separa o que veio do faturamento dos contratos manuais) ----------
ALTER TABLE honorarios DROP CONSTRAINT honorarios_modalidade_check;
ALTER TABLE honorarios ADD CONSTRAINT honorarios_modalidade_check CHECK (modalidade IN ('fixo', 'parcelado', 'exito', 'fatura'));

-- ---------- revisão nos lançamentos ----------
ALTER TABLE apontamentos ADD COLUMN minutos_faturados integer CHECK (minutos_faturados IS NULL OR (minutos_faturados >= 0 AND minutos_faturados <= minutos));
ALTER TABLE apontamentos ADD COLUMN revisao_motivo text;
ALTER TABLE apontamentos ADD COLUMN revisado_por integer;
ALTER TABLE apontamentos ADD COLUMN revisado_em timestamptz;
ALTER TABLE apontamentos ADD COLUMN fatura_id integer;
ALTER TABLE apontamentos ADD CONSTRAINT apontamentos_revisor_fk
  FOREIGN KEY (conta_id, revisado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (revisado_por);

-- ---------- por processo: cobrar todo mês ou uma vez por processo ----------
ALTER TABLE casos_cobranca ADD COLUMN periodicidade_processo text
  CHECK (periodicidade_processo IS NULL OR periodicidade_processo IN ('mensal', 'unico'));
ALTER TABLE casos_cobranca ADD CONSTRAINT casos_cobranca_periodicidade_processo
  CHECK (regime = 'por_processo' OR periodicidade_processo IS NULL);

-- ---------- faturas ----------
CREATE TABLE faturas (
  id                        serial PRIMARY KEY,
  conta_id                  integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  numero                    integer NOT NULL CHECK (numero > 0),
  caso_id                   integer NOT NULL,
  cliente_id                integer NOT NULL,
  periodo_de                date NOT NULL,
  periodo_ate               date NOT NULL,
  regime                    text NOT NULL,
  situacao                  text NOT NULL DEFAULT 'emitida' CHECK (situacao IN ('emitida', 'cancelada')),
  valor_horas_centavos      bigint NOT NULL DEFAULT 0,   -- horas faturáveis (já com o corte do teto)
  desconto_teto_centavos    bigint NOT NULL DEFAULT 0,   -- quanto o teto cortou
  valor_fixo_centavos       bigint NOT NULL DEFAULT 0,
  valor_excedente_centavos  bigint NOT NULL DEFAULT 0,   -- horas acima da franquia (regime fixo)
  valor_processos_centavos  bigint NOT NULL DEFAULT 0,
  valor_total_centavos      bigint NOT NULL CHECK (valor_total_centavos >= 0),
  detalhes                  jsonb NOT NULL DEFAULT '{}', -- memória de cálculo (meses, franquia, processos)
  honorario_id              integer,
  vencimento                date,
  observacoes               text,
  motivo_cancelamento       text,
  criado_por                integer,
  emitida_em                timestamptz NOT NULL DEFAULT now(),
  cancelada_em              timestamptz,
  UNIQUE (conta_id, id),
  UNIQUE (conta_id, numero),
  CHECK (periodo_ate >= periodo_de),
  FOREIGN KEY (conta_id, caso_id) REFERENCES casos (conta_id, id),
  FOREIGN KEY (conta_id, cliente_id) REFERENCES clientes (conta_id, id),
  FOREIGN KEY (conta_id, honorario_id) REFERENCES honorarios (conta_id, id) ON DELETE SET NULL (honorario_id),
  FOREIGN KEY (conta_id, criado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (criado_por)
);
CREATE INDEX faturas_caso ON faturas (conta_id, caso_id, periodo_de);

ALTER TABLE apontamentos ADD CONSTRAINT apontamentos_fatura_fk
  FOREIGN KEY (conta_id, fatura_id) REFERENCES faturas (conta_id, id) ON DELETE SET NULL (fatura_id);
CREATE INDEX apontamentos_fatura ON apontamentos (conta_id, fatura_id) WHERE fatura_id IS NOT NULL;

-- processos cobrados em cada fatura (competência = 1º dia do mês; NULL quando a cobrança é única)
CREATE TABLE faturas_processos (
  conta_id        integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  fatura_id       integer NOT NULL,
  processo_id     integer NOT NULL,
  competencia     date,
  valor_centavos  bigint NOT NULL CHECK (valor_centavos >= 0),
  FOREIGN KEY (conta_id, fatura_id) REFERENCES faturas (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, processo_id) REFERENCES processos (conta_id, id)
);
CREATE INDEX faturas_processos_processo ON faturas_processos (conta_id, processo_id);

-- ---------- configuração do faturamento por escritório ----------
-- unidade_minutos: todo lançamento é múltiplo dela (arredonda para cima). 1 = minuto exato (padrão).
CREATE TABLE faturamento_config (
  conta_id         integer PRIMARY KEY DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  unidade_minutos  integer NOT NULL DEFAULT 1 CHECK (unidade_minutos IN (1, 5, 10, 15)),
  atualizado_em    timestamptz NOT NULL DEFAULT now()
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['faturas', 'faturas_processos', 'faturamento_config'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY isolamento ON %I USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual())', t);
  END LOOP;
END $$;

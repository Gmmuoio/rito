-- Honorários (Issue #25): controle do combinado (fixo, parcelado ou êxito) e pagamentos recebidos.
-- Numerada 025 para não colidir com #38 (011–023) nem #47 (024).

CREATE TABLE honorarios (
  id                  serial PRIMARY KEY,
  conta_id            integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  cliente_id          integer NOT NULL,
  processo_id         integer,
  descricao           text NOT NULL,
  modalidade          text NOT NULL DEFAULT 'fixo' CHECK (modalidade IN ('fixo', 'parcelado', 'exito')),
  valor_total_centavos integer NOT NULL CHECK (valor_total_centavos >= 0),
  parcelas            integer NOT NULL DEFAULT 1 CHECK (parcelas >= 1 AND parcelas <= 120),
  percentual_exito    numeric(5, 2) CHECK (percentual_exito IS NULL OR (percentual_exito >= 0 AND percentual_exito <= 100)),
  vencimento          date,
  situacao            text NOT NULL DEFAULT 'aberto' CHECK (situacao IN ('aberto', 'quitado', 'cancelado')),
  observacoes         text,
  criado_por          integer,
  criado_em           timestamptz NOT NULL DEFAULT now(),
  atualizado_em       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  FOREIGN KEY (conta_id, cliente_id) REFERENCES clientes (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, processo_id) REFERENCES processos (conta_id, id) ON DELETE SET NULL (processo_id),
  FOREIGN KEY (conta_id, criado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (criado_por)
);
CREATE INDEX honorarios_conta_cliente ON honorarios (conta_id, cliente_id);

CREATE TABLE honorarios_pagamentos (
  id              serial PRIMARY KEY,
  conta_id        integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  honorario_id    integer NOT NULL,
  valor_centavos  integer NOT NULL CHECK (valor_centavos > 0),
  data_pagamento  date NOT NULL DEFAULT CURRENT_DATE,
  forma           text NOT NULL DEFAULT 'pix' CHECK (forma IN ('pix', 'transferencia', 'boleto', 'cartao', 'dinheiro', 'outro')),
  observacoes     text,
  criado_por      integer,
  criado_em       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  FOREIGN KEY (conta_id, honorario_id) REFERENCES honorarios (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, criado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (criado_por)
);
CREATE INDEX honorarios_pagamentos_contrato ON honorarios_pagamentos (conta_id, honorario_id, data_pagamento DESC);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['honorarios', 'honorarios_pagamentos'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY isolamento ON %I USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual())', t);
  END LOOP;
END $$;

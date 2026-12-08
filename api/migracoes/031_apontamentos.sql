-- Lançamento de horas (Issue #58, fase 3): tempo gasto em um caso (processo opcional).
-- O valor da hora é congelado no lançamento (mudança de tabela depois não altera horas já lançadas).
-- situacao: aberto → (fase 4) aprovado | glosado → faturado.

CREATE TABLE apontamentos (
  id                    serial PRIMARY KEY,
  conta_id              integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  caso_id               integer NOT NULL,
  processo_id           integer,
  usuario_id            integer NOT NULL,          -- quem trabalhou
  data                  date NOT NULL DEFAULT CURRENT_DATE,
  minutos               integer NOT NULL CHECK (minutos > 0 AND minutos <= 1440),
  descricao             text NOT NULL,
  faturavel             boolean NOT NULL DEFAULT true,
  valor_hora_centavos   integer CHECK (valor_hora_centavos IS NULL OR valor_hora_centavos >= 0),
  valor_origem          text,                      -- profissional_no_caso | tabela_do_caso | tabela_padrao | sem_categoria | sem_valor
  situacao              text NOT NULL DEFAULT 'aberto' CHECK (situacao IN ('aberto', 'aprovado', 'glosado', 'faturado')),
  criado_por            integer,
  criado_em             timestamptz NOT NULL DEFAULT now(),
  atualizado_em         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  FOREIGN KEY (conta_id, caso_id) REFERENCES casos (conta_id, id),                -- NO ACTION: histórico de horas segura o caso (conta apagada leva tudo)
  FOREIGN KEY (conta_id, processo_id) REFERENCES processos (conta_id, id) ON DELETE SET NULL (processo_id),
  FOREIGN KEY (conta_id, usuario_id) REFERENCES usuarios (conta_id, id),
  FOREIGN KEY (conta_id, criado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (criado_por)
);
CREATE INDEX apontamentos_caso ON apontamentos (conta_id, caso_id, data DESC);
CREATE INDEX apontamentos_usuario ON apontamentos (conta_id, usuario_id, data DESC);

-- isolamento por escritório + lançamento em processo restrito só aparece para quem vê o processo
ALTER TABLE apontamentos ENABLE ROW LEVEL SECURITY;
ALTER TABLE apontamentos FORCE ROW LEVEL SECURITY;
CREATE POLICY isolamento ON apontamentos
  USING (conta_id = conta_atual() AND (processo_id IS NULL OR EXISTS (SELECT 1 FROM processos p WHERE p.id = apontamentos.processo_id)))
  WITH CHECK (conta_id = conta_atual());

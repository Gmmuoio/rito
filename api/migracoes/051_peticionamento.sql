-- Peticionamento pelo Rito (src/peticionar.js e src/rotas-peticoes.js): a petição intermediária e os anexos (PDF)
-- ficam em rascunho; o advogado protocola com o certificado A1 dele, pelo MNI do tribunal (entregarManifestacaoProcessual),
-- e o protocolo e o recibo devolvidos pelo tribunal ficam guardados.
-- Situações: rascunho → enviando → protocolada | recusada (o tribunal respondeu que não aceitou; pode corrigir e
-- mandar de novo) | incerta (a conexão caiu depois do envio: só manda de novo quem conferir no PJe que não entrou).
-- Quem vê: quem vê o processo (mesma regra da RLS dos processos), nunca a secretaria.

CREATE TABLE IF NOT EXISTS peticoes (
  id              serial PRIMARY KEY,
  conta_id        integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  processo_id     integer NOT NULL,
  titulo          text NOT NULL CHECK (length(titulo) BETWEEN 1 AND 200),
  situacao        text NOT NULL DEFAULT 'rascunho' CHECK (situacao IN ('rascunho', 'enviando', 'protocolada', 'recusada', 'incerta')),
  criado_por      integer,
  protocolado_por integer,
  protocolo       text,
  data_protocolo  timestamptz,
  mensagem        text,
  recibo          bytea,
  tentativas      integer NOT NULL DEFAULT 0,
  enviado_em      timestamptz,
  criado_em       timestamptz NOT NULL DEFAULT now(),
  atualizado_em   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  FOREIGN KEY (conta_id, processo_id) REFERENCES processos (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, criado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (criado_por),
  FOREIGN KEY (conta_id, protocolado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (protocolado_por)
);
CREATE INDEX IF NOT EXISTS peticoes_processo ON peticoes (conta_id, processo_id, id DESC);

-- ordem 0 = a petição; 1..n = anexos (vão como documentos vinculados à petição)
CREATE TABLE IF NOT EXISTS peticao_arquivos (
  id              serial PRIMARY KEY,
  conta_id        integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  peticao_id      integer NOT NULL,
  ordem           integer NOT NULL CHECK (ordem BETWEEN 0 AND 30),
  nome            text NOT NULL CHECK (length(nome) BETWEEN 1 AND 200),
  descricao       text NOT NULL CHECK (length(descricao) BETWEEN 1 AND 200),
  tipo_documento  text NOT NULL CHECK (tipo_documento ~ '^[0-9A-Za-z._-]{1,20}$'),
  mimetype        text NOT NULL DEFAULT 'application/pdf' CHECK (mimetype = 'application/pdf'),
  tamanho         integer NOT NULL,
  sha256          text NOT NULL,
  conteudo        bytea NOT NULL,
  UNIQUE (conta_id, peticao_id, ordem),
  FOREIGN KEY (conta_id, peticao_id) REFERENCES peticoes (conta_id, id) ON DELETE CASCADE
);

ALTER TABLE peticoes ENABLE ROW LEVEL SECURITY;
ALTER TABLE peticoes FORCE ROW LEVEL SECURITY;
CREATE POLICY isolamento ON peticoes
  USING (conta_id = conta_atual() AND NOT usuario_eh_secretaria() AND EXISTS (SELECT 1 FROM processos p WHERE p.id = peticoes.processo_id))
  WITH CHECK (conta_id = conta_atual() AND NOT usuario_eh_secretaria() AND EXISTS (SELECT 1 FROM processos p WHERE p.id = peticoes.processo_id));

ALTER TABLE peticao_arquivos ENABLE ROW LEVEL SECURITY;
ALTER TABLE peticao_arquivos FORCE ROW LEVEL SECURITY;
CREATE POLICY isolamento ON peticao_arquivos
  USING (conta_id = conta_atual() AND EXISTS (SELECT 1 FROM peticoes x WHERE x.id = peticao_arquivos.peticao_id))
  WITH CHECK (conta_id = conta_atual() AND EXISTS (SELECT 1 FROM peticoes x WHERE x.id = peticao_arquivos.peticao_id));


-- o protocolo entra no registro de acessos ao MNI
ALTER TABLE mni_acessos DROP CONSTRAINT IF EXISTS mni_acessos_acao_check;
ALTER TABLE mni_acessos ADD CONSTRAINT mni_acessos_acao_check CHECK (acao IN ('consulta', 'documento', 'teste', 'peticao'));

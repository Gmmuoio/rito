-- Acervo de jurisprudência do escritório (src/acervo.js): sentenças, acórdãos e decisões dos processos do escritório
-- (baixados pelo MNI) ou enviados pelo advogado (PDF/texto de outra fonte), guardados com o texto limpo para busca e
-- para a IA responder citando a decisão e a página.
-- Só atos do juízo (nada de petição ou documento das partes), nunca de processo ou documento em sigilo, com CPF/CNPJ
-- mascarados no texto. Quem vê: o escritório, e a decisão ligada a processo só quem vê o processo (mesma regra da RLS).

CREATE TABLE IF NOT EXISTS acervo_decisoes (
  id             serial PRIMARY KEY,
  conta_id       integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  processo_id    integer,
  numero_cnj     text,
  tribunal       text,
  orgao          text,
  classe         text,
  tipo           text NOT NULL CHECK (tipo IN ('sentenca', 'acordao', 'decisao', 'despacho', 'outro')),
  data           date,
  titulo         text NOT NULL CHECK (length(titulo) BETWEEN 1 AND 300),
  id_documento   text,
  -- resultado lido do dispositivo ("julgo procedente", "nego provimento"...); o advogado pode corrigir
  resultado      text CHECK (resultado IN ('procedente', 'parcialmente_procedente', 'improcedente', 'extinto', 'homologado',
                   'provido', 'parcialmente_provido', 'nao_provido', 'outro')),
  ementa         text,
  ementa_fonte   text CHECK (ementa_fonte IN ('documento', 'ia', 'dispositivo', 'manual')),
  temas          text[] NOT NULL DEFAULT '{}',
  notas          text,
  paginas        integer NOT NULL DEFAULT 1,
  texto          text NOT NULL,
  fonte          text NOT NULL CHECK (fonte IN ('mni', 'arquivo', 'texto')),
  sha256         text NOT NULL,
  adicionado_por integer,
  criado_em      timestamptz NOT NULL DEFAULT now(),
  atualizado_em  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  UNIQUE (conta_id, sha256),
  FOREIGN KEY (conta_id, processo_id) REFERENCES processos (conta_id, id) ON DELETE SET NULL (processo_id),
  FOREIGN KEY (conta_id, adicionado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (adicionado_por)
);
CREATE UNIQUE INDEX IF NOT EXISTS acervo_decisoes_documento ON acervo_decisoes (conta_id, processo_id, id_documento)
  WHERE processo_id IS NOT NULL AND id_documento IS NOT NULL;
CREATE INDEX IF NOT EXISTS acervo_decisoes_lista ON acervo_decisoes (conta_id, data DESC NULLS LAST, id DESC);

-- trechos (por página) com o vetor de busca: config "simple" sobre o texto SEM acento (feito no Node), e a consulta usa
-- prefixos ("dano:*" acha "danos"), o que dispensa a extensão unaccent
CREATE TABLE IF NOT EXISTS acervo_trechos (
  id          serial PRIMARY KEY,
  conta_id    integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  decisao_id  integer NOT NULL,
  pagina      integer NOT NULL,
  ordem       integer NOT NULL,
  texto       text NOT NULL,
  busca       tsvector NOT NULL,
  FOREIGN KEY (conta_id, decisao_id) REFERENCES acervo_decisoes (conta_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS acervo_trechos_busca ON acervo_trechos USING gin (busca);
CREATE INDEX IF NOT EXISTS acervo_trechos_decisao ON acervo_trechos (conta_id, decisao_id, ordem);

ALTER TABLE acervo_decisoes ENABLE ROW LEVEL SECURITY;
ALTER TABLE acervo_decisoes FORCE ROW LEVEL SECURITY;
CREATE POLICY isolamento ON acervo_decisoes
  USING (conta_id = conta_atual() AND (processo_id IS NULL OR EXISTS (SELECT 1 FROM processos p WHERE p.id = acervo_decisoes.processo_id)))
  WITH CHECK (conta_id = conta_atual());

ALTER TABLE acervo_trechos ENABLE ROW LEVEL SECURITY;
ALTER TABLE acervo_trechos FORCE ROW LEVEL SECURITY;
CREATE POLICY isolamento ON acervo_trechos
  USING (conta_id = conta_atual() AND EXISTS (SELECT 1 FROM acervo_decisoes d WHERE d.id = acervo_trechos.decisao_id))
  WITH CHECK (conta_id = conta_atual());

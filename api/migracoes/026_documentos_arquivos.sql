-- Documentos privados do cliente e do processo com adendos imutáveis (Issue #24).
-- Documento assinado nunca é sobrescrito nem excluído: correção entra como adendo ligado ao original.
-- RLS segue 008_equipe_acessos.sql: se o documento pertence a um processo, só quem vê o processo vê o documento.

CREATE TABLE documentos_arquivos (
  id                serial PRIMARY KEY,
  conta_id          integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  cliente_id        integer,
  processo_id       integer,
  documento_pai_id  integer,
  titulo            text NOT NULL,
  nome_arquivo      text NOT NULL,
  mime              text NOT NULL,
  tamanho_bytes     integer NOT NULL CHECK (tamanho_bytes > 0),
  sha256            text NOT NULL,
  caminho_disco     text NOT NULL,
  assinado          boolean NOT NULL DEFAULT false,
  observacoes       text,
  criado_por        integer,
  criado_em         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  FOREIGN KEY (conta_id, cliente_id) REFERENCES clientes (conta_id, id) ON DELETE SET NULL (cliente_id),
  FOREIGN KEY (conta_id, processo_id) REFERENCES processos (conta_id, id) ON DELETE SET NULL (processo_id),
  FOREIGN KEY (conta_id, documento_pai_id) REFERENCES documentos_arquivos (conta_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (conta_id, criado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (criado_por)
);
CREATE INDEX documentos_arquivos_conta ON documentos_arquivos (conta_id, criado_em DESC);
CREATE INDEX documentos_arquivos_pai ON documentos_arquivos (conta_id, documento_pai_id);

-- Trava no banco: conteúdo/metadados de documento assinado ou adendo não podem ser alterados nem excluídos,
-- mas permite SET NULL automático de FK (cliente_id/processo_id/criado_por) e remoção em cascata da conta.
CREATE OR REPLACE FUNCTION proteger_documento_imutavel() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF (OLD.assinado OR OLD.documento_pai_id IS NOT NULL) AND EXISTS (SELECT 1 FROM contas WHERE id = OLD.conta_id) THEN
      RAISE EXCEPTION 'Documento assinado ou adendo não pode ser excluído.';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF (OLD.assinado OR OLD.documento_pai_id IS NOT NULL) AND (
      NEW.titulo IS DISTINCT FROM OLD.titulo
      OR NEW.nome_arquivo IS DISTINCT FROM OLD.nome_arquivo
      OR NEW.mime IS DISTINCT FROM OLD.mime
      OR NEW.tamanho_bytes IS DISTINCT FROM OLD.tamanho_bytes
      OR NEW.sha256 IS DISTINCT FROM OLD.sha256
      OR NEW.caminho_disco IS DISTINCT FROM OLD.caminho_disco
      OR NEW.assinado IS DISTINCT FROM OLD.assinado
      OR NEW.documento_pai_id IS DISTINCT FROM OLD.documento_pai_id
    ) THEN
      RAISE EXCEPTION 'Documento assinado ou adendo não pode ser alterado; envie um novo adendo.';
    END IF;
    RETURN NEW;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_documentos_arquivos_imutavel
  BEFORE UPDATE OR DELETE ON documentos_arquivos
  FOR EACH ROW EXECUTE FUNCTION proteger_documento_imutavel();

ALTER TABLE documentos_arquivos ENABLE ROW LEVEL SECURITY;
ALTER TABLE documentos_arquivos FORCE ROW LEVEL SECURITY;
CREATE POLICY isolamento ON documentos_arquivos
  USING (conta_id = conta_atual() AND (processo_id IS NULL OR EXISTS (SELECT 1 FROM processos p WHERE p.id = documentos_arquivos.processo_id)))
  WITH CHECK (conta_id = conta_atual());

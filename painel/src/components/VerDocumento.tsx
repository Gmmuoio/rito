import { useEffect, useState } from 'react';
import { Download, FileText } from 'lucide-react';
import { arquivosApi } from '../lib/api';
import { Modal } from '../ui/kit';

// Só mostra dentro do painel o que é seguro: PDF e imagem. O blob é recriado com o tipo
// fixo, então um arquivo HTML/SVG disfarçado nunca roda na origem do painel.
const VISIVEL: Record<string, string> = {
  'application/pdf': 'application/pdf',
  'image/png': 'image/png',
  'image/jpeg': 'image/jpeg',
  'image/webp': 'image/webp',
};

export function podeVer(mime?: string | null) {
  return !!mime && mime in VISIVEL;
}

export function VerDocumento({ doc, onFechar }: {
  doc: { id: number; titulo: string; nome_arquivo: string; mime: string };
  onFechar: () => void;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const tipo = VISIVEL[doc.mime];

  useEffect(() => {
    if (!tipo) return;
    let feito: string | null = null;
    fetch(arquivosApi.urlDownload(doc.id), { credentials: 'include' })
      .then(async (r) => {
        if (!r.ok) throw new Error();
        const bruto = await r.arrayBuffer();
        feito = URL.createObjectURL(new Blob([bruto], { type: tipo }));
        setUrl(feito);
      })
      .catch(() => setErro('Não deu para abrir o arquivo.'));
    return () => { if (feito) URL.revokeObjectURL(feito); };
  }, [doc.id, tipo]);

  return (
    <Modal titulo={doc.titulo} sub={doc.nome_arquivo} onFechar={onFechar} largura={980}
      rodape={<a className="k-botao k-botao-escuro" href={arquivosApi.urlDownload(doc.id)}><Download className="w-4 h-4" /> Baixar</a>}>
      <div className="k-visor">
        {!tipo ? (
          <div className="k-vazio"><FileText className="w-8 h-8" strokeWidth={1.5} /><b>Esse tipo de arquivo não abre aqui</b>Baixe para ver no seu computador.</div>
        ) : erro ? (
          <div className="k-vazio"><b>{erro}</b></div>
        ) : !url ? (
          <div className="k-vazio">Abrindo…</div>
        ) : tipo === 'application/pdf' ? (
          <iframe title={doc.titulo} src={url} />
        ) : (
          <img src={url} alt={doc.titulo} />
        )}
      </div>
    </Modal>
  );
}

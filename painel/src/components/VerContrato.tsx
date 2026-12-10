import { useEffect, useState } from 'react';
import { Eye, FileText } from 'lucide-react';
import { arquivosApi, type DocumentoArquivo, type Honorario } from '../lib/api';
import { dataBr, Modal, Pilula, reais } from '../ui/kit';
import { podeVer, VerDocumento } from './VerDocumento';

const MODALIDADE: Record<Honorario['modalidade'], string> = { fixo: 'Fixo', parcelado: 'Parcelado', exito: 'Êxito', fatura: 'Fatura' };

// Ficha do contrato de honorários + o arquivo assinado (quando está no cofre do cliente).
export function VerContrato({ contrato: h, onFechar }: { contrato: Honorario; onFechar: () => void }) {
  const [arquivos, setArquivos] = useState<DocumentoArquivo[] | null>(null);
  const [vendo, setVendo] = useState<DocumentoArquivo | null>(null);

  useEffect(() => {
    arquivosApi.listar(h.cliente_id)
      .then((r) => {
        const todos = r.documentos.filter((d) => !d.documento_pai_id);
        const doContrato = todos.filter((d) => /contrato|honor/i.test(d.titulo + ' ' + d.nome_arquivo));
        setArquivos(doContrato.length ? doContrato : todos.filter((d) => h.processo_id && d.processo_id === h.processo_id));
      })
      .catch(() => setArquivos([]));
  }, [h.cliente_id, h.processo_id]);

  const pct = h.valor_total_centavos ? Math.min(100, Math.round((h.recebido_centavos / h.valor_total_centavos) * 100)) : 0;
  const linhas: Array<[string, string]> = [
    ['Cliente', h.cliente_nome || '—'],
    ['Processo', h.numero_cnj || 'sem processo'],
    ['Modalidade', MODALIDADE[h.modalidade] + (h.modalidade === 'parcelado' ? ` · ${h.parcelas}x` : '') + (h.percentual_exito ? ` · ${h.percentual_exito}% no êxito` : '')],
    ['Vencimento', h.vencimento ? dataBr(h.vencimento) : '—'],
    ['Pagamentos', String(h.pagamentos_qtd)],
    ['Criado em', dataBr(h.criado_em)],
  ];

  return (
    <>
      <Modal titulo={h.descricao} sub="Contrato de honorários" onFechar={onFechar} largura={620}>
        <div className="space-y-4">
          <div className="k-contrato-topo">
            <div>
              <span className="k-suave text-[13px]">Combinado</span>
              <div className="text-[28px] tracking-[-0.03em] tabular-nums">{reais(h.valor_total_centavos)}</div>
            </div>
            {h.situacao === 'quitado' ? <Pilula tom="ok">Quitado</Pilula> : h.situacao === 'cancelado' ? <Pilula tom="suave">Cancelado</Pilula> : h.atrasado ? <Pilula tom="urgente">Atrasado</Pilula> : <Pilula>Em aberto</Pilula>}
          </div>
          <div>
            <div className="flex justify-between text-[13px] mb-1.5"><span>Recebido {reais(h.recebido_centavos)}</span><span className="k-suave">falta {reais(h.em_aberto_centavos)}</span></div>
            <div className="k-rank-trilho"><i style={{ width: `${pct}%` }} data-tom={h.atrasado ? 'urgente' : undefined} /></div>
          </div>
          <dl className="k-ficha">
            {linhas.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
          </dl>
          {h.observacoes && <p className="text-[13.5px] rounded-2xl bg-[var(--k-campo)] p-3.5">{h.observacoes}</p>}
          <div>
            <div className="text-[13px] k-suave mb-2">Arquivo do contrato</div>
            {arquivos === null ? <div className="k-suave text-[13px]">Procurando…</div>
              : !arquivos.length ? <div className="k-suave text-[13px]">Nenhum arquivo no cofre do cliente. Suba em Clientes → Documentos.</div>
              : (
                <div className="space-y-2">
                  {arquivos.map((d) => (
                    <div key={d.id} className="k-contrato-arq">
                      <FileText className="w-4 h-4 shrink-0" strokeWidth={1.7} />
                      <span className="flex-1 min-w-0 truncate">{d.titulo}</span>
                      {podeVer(d.mime)
                        ? <button type="button" className="sl-btn-escuro sl-btn-mini" onClick={() => setVendo(d)}><Eye className="w-3.5 h-3.5" /> Ver</button>
                        : <a className="sl-btn-escuro sl-btn-mini" href={arquivosApi.urlDownload(d.id)}>Baixar</a>}
                    </div>
                  ))}
                </div>
              )}
          </div>
        </div>
      </Modal>
      {vendo && <VerDocumento doc={vendo} onFechar={() => setVendo(null)} />}
    </>
  );
}

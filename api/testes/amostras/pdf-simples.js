// PDF mínimo e válido para os testes (texto fictício), sem dependência.
/** PDF mínimo e válido: uma página por item de `paginas`, cada linha com Helvetica (WinAnsi, aceita acento) */
export function montarPdf(paginas) {
  const esc = (s) => s.replace(/[\\()]/g, (c) => `\\${c}`);
  const objs = [];
  const add = (s) => { objs.push(s); return objs.length; };
  const fonte = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const idsPaginas = [];
  const raiz = 2 + paginas.length * 2 + 1; // reservado depois
  for (const linhas of paginas) {
    const conteudo = ['BT', '/F1 11 Tf', '14 TL', '50 800 Td', ...linhas.map((l) => `(${esc(l)}) Tj T*`), 'ET'].join('\n');
    const bytes = Buffer.from(conteudo, 'latin1');
    const c = add(`<< /Length ${bytes.length} >>\nstream\n${conteudo}\nendstream`);
    idsPaginas.push(add(`<< /Type /Page /Parent PAGES 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${fonte} 0 R >> >> /Contents ${c} 0 R >>`));
  }
  const pages = add(`<< /Type /Pages /Kids [${idsPaginas.map((i) => `${i} 0 R`).join(' ')}] /Count ${idsPaginas.length} >>`);
  const catalogo = add(`<< /Type /Catalog /Pages ${pages} 0 R >>`);
  void raiz;
  let pdf = '%PDF-1.4\n';
  const offsets = [];
  objs.forEach((o, i) => {
    offsets.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += `${i + 1} 0 obj\n${o.replace('PAGES', String(pages))}\nendobj\n`;
  });
  const xref = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  pdf += `trailer\n<< /Size ${objs.length + 1} /Root ${catalogo} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}


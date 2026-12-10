/**
 * PEÇAS — ferramentas do editor que trabalham direto na folha (contenteditable): campos {{...}}, imagens, localizar e
 * substituir, contagem de palavras e data por extenso. Nada aqui transforma texto em HTML.
 */

// ---------------------------------------------------------------- campos {{...}}
const CAMPO_GLOBAL = /\{\{\s*([a-z_]+(?:\.[a-z_]+)?)\s*\}\}/g;

/** Nome amigável do campo (o que aparece para o advogado no lugar de "processo.vara"). */
export const ROTULOS_CAMPOS: Record<string, string> = {
  'cliente.nome': 'Nome do cliente',
  'cliente.documento': 'CPF/CNPJ do cliente',
  'cliente.cpf': 'CPF do cliente',
  'cliente.endereco': 'Endereço do cliente',
  'cliente.qualificacao': 'Qualificação do cliente',
  'cliente.email': 'E-mail do cliente',
  'cliente.telefone': 'Telefone do cliente',
  'processo.numero': 'Número do processo',
  'processo.vara': 'Vara / juízo',
  'processo.tribunal': 'Tribunal',
  'processo.classe': 'Classe processual',
  'processo.assunto': 'Assunto',
  'processo.comarca': 'Comarca',
  'escritorio.nome': 'Nome do escritório',
  'escritorio.cidade': 'Cidade do escritório',
  'advogado.nome': 'Nome do advogado',
  'advogado.oab': 'OAB do advogado',
  'parte_contraria': 'Parte contrária',
  'valor_causa': 'Valor da causa',
  'data': 'Data',
  'data_extenso': 'Data por extenso',
};
export function rotuloCampo(chave: string): string {
  if (ROTULOS_CAMPOS[chave]) return ROTULOS_CAMPOS[chave];
  const t = chave.replace(/[._]/g, ' ').trim();
  return t.charAt(0).toUpperCase() + t.slice(1);
}
/** Campos para o menu "Inserir campo" (os que o Rito sabe preencher e os mais comuns de preencher à mão). */
export const CAMPOS_COMUNS = [
  'cliente.nome', 'cliente.documento', 'cliente.endereco', 'processo.numero', 'processo.vara', 'processo.comarca',
  'parte_contraria', 'valor_causa', 'escritorio.cidade', 'advogado.nome', 'advogado.oab',
];

const textos = (raiz: Node): Text[] => {
  const w = document.createTreeWalker(raiz, NodeFilter.SHOW_TEXT);
  const out: Text[] = [];
  while (w.nextNode()) out.push(w.currentNode as Text);
  return out;
};

/** Campos ainda sem valor na folha, na ordem em que aparecem, com quantas vezes cada um aparece. */
export function camposNaFolha(folha: HTMLElement): Array<{ chave: string; vezes: number }> {
  const conta = new Map<string, number>();
  for (const m of (folha.textContent ?? '').matchAll(CAMPO_GLOBAL)) conta.set(m[1], (conta.get(m[1]) ?? 0) + 1);
  return [...conta].map(([chave, vezes]) => ({ chave, vezes }));
}

/** Valor de campo já preenchido: fica marcado (span.preenchido) para poder ser trocado de novo depois. */
export function spanPreenchido(chave: string, valor: string): HTMLElement {
  const s = document.createElement('span');
  s.className = 'preenchido';
  s.dataset.campo = chave;
  // inteiro: o texto digitado logo depois não entra no campo (e "Trocar" não apagaria o que veio depois)
  s.contentEditable = 'false';
  s.textContent = valor;
  return s;
}

/** Troca todas as ocorrências do campo {{chave}} pelo valor, marcado como preenchido. Devolve quantas trocou. */
export function substituirCampo(folha: HTMLElement, chave: string, valor: string): number {
  const re = new RegExp(`\\{\\{\\s*${chave.replace(/\./g, '\\.')}\\s*\\}\\}`, 'g');
  let n = 0;
  for (const no of textos(folha)) {
    const texto = no.nodeValue ?? '';
    if (!texto || !re.test(texto)) continue;
    re.lastIndex = 0;
    const partes: Node[] = [];
    let resto = 0;
    for (const m of texto.matchAll(re)) {
      if (m.index! > resto) partes.push(document.createTextNode(texto.slice(resto, m.index)));
      partes.push(spanPreenchido(chave, valor));
      resto = m.index! + m[0].length;
      n++;
    }
    if (resto < texto.length) partes.push(document.createTextNode(texto.slice(resto)));
    const pai = no.parentElement;
    // o destaque amarelo inteiro vira o valor (sem deixar um <mark> vazio em volta)
    if (pai?.tagName === 'MARK' && pai.classList.contains('preencher') && pai.childNodes.length === 1) pai.replaceWith(...partes);
    else no.replaceWith(...partes);
  }
  return n;
}

/** Campos já preenchidos na folha: valor atual (o primeiro) e em quantos lugares. */
export function camposPreenchidos(folha: HTMLElement): Array<{ chave: string; valor: string; vezes: number }> {
  const mapa = new Map<string, { valor: string; vezes: number }>();
  for (const s of Array.from(folha.querySelectorAll<HTMLElement>('span.preenchido[data-campo]'))) {
    const chave = s.dataset.campo!;
    const atual = mapa.get(chave);
    if (atual) atual.vezes++; else mapa.set(chave, { valor: (s.textContent ?? '').trim(), vezes: 1 });
  }
  return [...mapa].map(([chave, v]) => ({ chave, ...v }));
}

/** Troca o valor de um campo já preenchido em todos os lugares. Devolve quantos trocou. */
export function trocarPreenchido(folha: HTMLElement, chave: string, valor: string): number {
  const spans = Array.from(folha.querySelectorAll<HTMLElement>('span.preenchido[data-campo]')).filter((s) => s.dataset.campo === chave);
  for (const s of spans) s.textContent = valor;
  return spans.length;
}
export const preenchidoDoCampo = (folha: HTMLElement, chave: string): HTMLElement | null =>
  Array.from(folha.querySelectorAll<HTMLElement>('span.preenchido[data-campo]')).find((s) => s.dataset.campo === chave) ?? null;

// ---------------------------------------------------------------- padrão dos valores
// Mesmo padrão do preenchimento automático (api/src/pecas.js valoresDosCampos): partes (cliente e parte contrária) e
// vara em CAIXA ALTA; advogado, cidade, comarca e endereço com iniciais maiúsculas; número CNJ, CPF/CNPJ, OAB e valor
// com máscara. Valor digitado com maiúsculas e minúsculas misturadas é respeitado (ex.: "McDonald's"), salvo nos
// campos em caixa alta.
const MINUSCULAS = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'em', 'na', 'no', 'nas', 'nos', 'a', 'o', 'à', 'ao', 'aos', 'às', 'para', 'por', 'com', 'sob']);
const SIGLAS = new Set(['ltda', 'me', 'epp', 'eireli', 'sa', 's.a.', 's/a', 'cpf', 'cnpj', 'oab', 'inss', 'cef', 'ii', 'iii', 'iv', 'vi', 'vii', 'viii', 'ix', 'xi', 'xii', 'uf', 'jef', 'trf', 'tjsp', 'tst', 'trt']);
const UFS = new Set('ac al ap am ba ce df es go ma mt ms mg pa pb pr pe pi rj rn rs ro rr sc sp se to'.split(' '));

export function iniciaisMaiusculas(valor: string): string {
  return valor.toLocaleLowerCase('pt-BR').split(/(\s+|-|\/)/).map((p, i) => {
    if (!p.trim() || p === '-' || p === '/') return p;
    if (SIGLAS.has(p) || (UFS.has(p) && i > 0)) return p.toLocaleUpperCase('pt-BR');
    if (i > 0 && MINUSCULAS.has(p)) return p;
    // d'Ávila, nº, 1ª: primeira letra de verdade em maiúscula
    return p.replace(/^(d'|º|ª|\d+[ºª]?)?(\p{L})/u, (_m, pre = '', l) => `${pre}${l.toLocaleUpperCase('pt-BR')}`);
  }).join('');
}
const soLetrasIguais = (v: string) => v === v.toLocaleLowerCase('pt-BR') || v === v.toLocaleUpperCase('pt-BR');

export function padronizarCampo(chave: string, bruto: string): string {
  const v = bruto.replace(/\s+/g, ' ').trim();
  if (!v) return v;
  const digitos = v.replace(/\D/g, '');
  switch (chave) {
    case 'cliente.nome': case 'parte_contraria': case 'processo.vara':
      return v.toLocaleUpperCase('pt-BR');
    case 'processo.numero':
      return digitos.length === 20 ? `${digitos.slice(0, 7)}-${digitos.slice(7, 9)}.${digitos.slice(9, 13)}.${digitos.slice(13, 14)}.${digitos.slice(14, 16)}.${digitos.slice(16)}` : v;
    case 'cliente.documento': case 'cliente.cpf':
      if (digitos.length === 11 && digitos.length === v.replace(/[\s.\-/]/g, '').length) return `${digitos.slice(0, 3)}.${digitos.slice(3, 6)}.${digitos.slice(6, 9)}-${digitos.slice(9)}`;
      if (digitos.length === 14 && digitos.length === v.replace(/[\s.\-/]/g, '').length) return `${digitos.slice(0, 2)}.${digitos.slice(2, 5)}.${digitos.slice(5, 8)}/${digitos.slice(8, 12)}-${digitos.slice(12)}`;
      return v;
    case 'advogado.oab': {
      // "sp123456", "123456/sp", "SP 123.456" → "SP 123.456"
      const m = v.match(/^(?:oab\s*[/-]?\s*)?([a-z]{2})\s*[-/ nº°]*\s*([\d.]+)\s*([a-z])?$/i) || v.match(/^([\d.]+)\s*([a-z])?\s*[-/ ]\s*([a-z]{2})$/i);
      if (!m) return v.toLocaleUpperCase('pt-BR');
      const [uf, num, letra] = /^[a-z]/i.test(m[1]) ? [m[1], m[2], m[3]] : [m[3], m[1], m[2]];
      if (!UFS.has(uf.toLowerCase())) return v.toLocaleUpperCase('pt-BR');
      const n = num.replace(/\D/g, '').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
      return `${uf.toUpperCase()} ${n}${letra ? `-${letra.toUpperCase()}` : ''}`;
    }
    case 'valor_causa': {
      const num = Number(v.replace(/[R$\s.]/g, '').replace(',', '.'));
      return /^[R$\s\d.,]+$/.test(v) && Number.isFinite(num) ? num.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : v;
    }
    case 'cliente.email':
      return v.toLowerCase();
    default:
      // nomes de pessoa e de lugar: iniciais maiúsculas quando veio tudo minúsculo ou tudo maiúsculo
      if (/(^|\.)(nome|cidade|comarca|endereco|profissao|estado_civil|nacionalidade)$/.test(chave) && soLetrasIguais(v)) return iniciaisMaiusculas(v);
      return v;
  }
}

/** Marca (destaque amarelo) de um campo, para rolar até ele. */
export function marcaDoCampo(folha: HTMLElement, chave: string): HTMLElement | null {
  const re = new RegExp(`^\\{\\{\\s*${chave.replace(/\./g, '\\.')}\\s*\\}\\}$`);
  return Array.from(folha.querySelectorAll<HTMLElement>('mark.preencher')).find((m) => re.test(m.textContent ?? '')) ?? null;
}
export const chaveDaMarca = (m: Element): string | null => /^\{\{\s*([a-z_]+(?:\.[a-z_]+)?)\s*\}\}$/.exec(m.textContent ?? '')?.[1] ?? null;

/** Texto "{{chave}}" pronto para inserir na folha (o editor destaca depois de salvar/recarregar; aqui já vai marcado). */
export function marcaNova(chave: string): HTMLElement {
  const m = document.createElement('mark');
  m.className = 'preencher';
  m.textContent = `{{${chave}}}`;
  return m;
}

// ---------------------------------------------------------------- imagens
export const LIMITE_IMAGEM = 1.4 * 1024 * 1024; // a API aceita até 1,5 MB por imagem
const LADO_MAXIMO = 1800;

const lerArquivo = (f: Blob) => new Promise<string>((ok, erro) => {
  const r = new FileReader();
  r.onload = () => ok(String(r.result));
  r.onerror = () => erro(new Error('Não foi possível ler a imagem.'));
  r.readAsDataURL(f);
});
const carregar = (src: string) => new Promise<HTMLImageElement>((ok, erro) => {
  const i = new Image();
  i.onload = () => ok(i);
  i.onerror = () => erro(new Error('O arquivo não é uma imagem que o navegador consiga abrir.'));
  i.src = src;
});
const bytesDoDataUrl = (d: string) => Math.floor(((d.length - d.indexOf(',') - 1) * 3) / 4);

/**
 * Prepara a imagem para a peça: aceita PNG, JPEG, WEBP ou GIF do computador ou da área de transferência e devolve um
 * data URL PNG ou JPEG (o que a API e o Word aceitam), reduzido até caber no limite. Foto vira JPEG; desenho com
 * transparência continua PNG se couber.
 */
export async function prepararImagem(arquivo: Blob): Promise<string> {
  if (!/^image\/(png|jpeg|webp|gif)$/.test(arquivo.type)) throw new Error('Use uma imagem PNG, JPEG, WEBP ou GIF.');
  if (arquivo.size > 25 * 1024 * 1024) throw new Error('Imagem grande demais (máximo 25 MB antes de reduzir).');
  const original = await lerArquivo(arquivo);
  const img = await carregar(original);
  if (arquivo.type === 'image/jpeg' || arquivo.type === 'image/png') {
    if (bytesDoDataUrl(original) <= LIMITE_IMAGEM && Math.max(img.naturalWidth, img.naturalHeight) <= LADO_MAXIMO) return original;
  }
  let lado = Math.min(LADO_MAXIMO, Math.max(img.naturalWidth, img.naturalHeight));
  for (let tentativa = 0; tentativa < 6; tentativa++) {
    const escala = lado / Math.max(img.naturalWidth, img.naturalHeight);
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.naturalWidth * escala));
    c.height = Math.max(1, Math.round(img.naturalHeight * escala));
    const ctx = c.getContext('2d');
    if (!ctx) throw new Error('O navegador não conseguiu preparar a imagem.');
    if (arquivo.type !== 'image/png') { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); }
    ctx.drawImage(img, 0, 0, c.width, c.height);
    const png = arquivo.type === 'image/png' ? c.toDataURL('image/png') : '';
    const saida = png && bytesDoDataUrl(png) <= LIMITE_IMAGEM ? png : c.toDataURL('image/jpeg', 0.85);
    if (bytesDoDataUrl(saida) <= LIMITE_IMAGEM) return saida;
    lado = Math.round(lado * 0.75);
  }
  throw new Error('Não foi possível reduzir a imagem para menos de 1,5 MB.');
}

// ---------------------------------------------------------------- localizar e substituir
const escaparRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Ocorrências do termo nos textos da folha (não atravessa formatação: "a<b>b</b>" não casa com "ab"). */
export function localizar(folha: HTMLElement, termo: string, diferenciar = false): Range[] {
  if (!termo) return [];
  const re = new RegExp(escaparRe(termo), diferenciar ? 'g' : 'gi');
  const out: Range[] = [];
  for (const no of textos(folha)) {
    if (no.parentElement?.closest('figure.imagem img')) continue;
    for (const m of (no.nodeValue ?? '').matchAll(re)) {
      const r = document.createRange();
      r.setStart(no, m.index ?? 0);
      r.setEnd(no, (m.index ?? 0) + m[0].length);
      out.push(r);
    }
  }
  return out;
}
/** Substitui todas as ocorrências. Devolve quantas. */
export function substituirTodos(folha: HTMLElement, termo: string, por: string, diferenciar = false): number {
  if (!termo) return 0;
  const re = new RegExp(escaparRe(termo), diferenciar ? 'g' : 'gi');
  let n = 0;
  for (const no of textos(folha)) {
    if (!no.nodeValue || !re.test(no.nodeValue)) continue;
    re.lastIndex = 0;
    no.nodeValue = no.nodeValue.replace(re, () => { n++; return por; });
  }
  return n;
}

// ---------------------------------------------------------------- números da peça
export function contagem(folha: HTMLElement): { palavras: number; caracteres: number } {
  const t = Array.from(folha.children).filter((e) => !e.classList.contains('quebra')).map((e) => (e as HTMLElement).innerText ?? e.textContent ?? '').join('\n');
  return { palavras: (t.match(/[\p{L}\p{N}]+(?:[-'’][\p{L}\p{N}]+)*/gu) ?? []).length, caracteres: t.replace(/\s/g, '').length };
}

const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
export function dataPorExtenso(d = new Date()): string {
  const dia = d.getDate();
  return `${dia === 1 ? '1º' : dia} de ${MESES[d.getMonth()]} de ${d.getFullYear()}`;
}

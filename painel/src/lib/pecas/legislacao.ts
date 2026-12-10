/**
 * PEÇAS — legislação no editor (aba "Leis"): busca no acervo do Jurídico Open (/api/legislacao da API do Rito) e citação do artigo na folha como citação longa ABNT, com a referência no fim.
 * Nada aqui vira HTML a partir do texto da lei: tudo entra na folha como nós de texto.
 */
export type ResultadoLei = {
  caminho: string; titulo: string | null; tipo: string | null; numero: string | null; data: string | null;
  versao: string | null; compilada: boolean; revogada: boolean | null; fonte: string | null;
  artigo: string | null; referencia: string; trecho: string;
  situacao?: string | null;
  // só na jurisprudência: o enunciado/tese pronto para inserir e o tribunal
  tribunal?: string | null; enunciado?: string; enunciado_truncado?: boolean; sem_tese?: boolean;
};
export type EscopoBusca = 'leis' | 'jurisprudencia';
export const TRIBUNAIS = ['stf', 'stj', 'tst', 'tnu', 'trf4'] as const;
export type Tribunal = (typeof TRIBUNAIS)[number];
export type BuscaLeis = { resultados: ResultadoLei[]; atalho: string | null; aviso?: string };
export type Ocorrencia = { linhas: [number, number] | null; secao: string | null; texto: string; truncado: boolean };
export type ArtigoLei = { referencia: string; ocorrencias: Ocorrencia[] };

/** O trecho vem com o termo achado entre \u0002 e \u0003; separa em partes para destacar com <mark>. */
export function partesDoTrecho(trecho: string): Array<{ texto: string; destaque: boolean }> {
  const out: Array<{ texto: string; destaque: boolean }> = [];
  for (const [i, parte] of (trecho ?? "").split(/[\u0002\u0003]/).entries()) if (parte) out.push({ texto: parte, destaque: i % 2 === 1 });
  return out;
}

export const nomeLei = (r: Pick<ResultadoLei, "titulo" | "tipo" | "numero" | "caminho">) =>
  r.titulo || [r.tipo, r.numero && `nº ${r.numero}`].filter(Boolean).join(" ") || r.caminho;

/** Linha de detalhes: tipo, data, se o texto é compilado ou original, e se está marcada como revogada. */
export function detalhesLei(r: ResultadoLei): string {
  if (r.tribunal || r.enunciado !== undefined) {
    const sit = r.sem_tese ? "ainda sem tese (questão afetada)" : r.situacao && /cancelad|revogad|superad|sem efic/i.test(r.situacao) ? `${r.situacao.toLowerCase()}` : null;
    return [r.tribunal, r.tipo, r.data, sit, r.revogada === true ? "cancelada/revogada" : null].filter(Boolean).join(" · ");
  }
  const versao = r.compilada ? "texto compilado (com alterações)" : /original/i.test(r.versao ?? "") ? "texto original (sem alterações posteriores)" : null;
  return [r.tipo, r.data, versao, r.revogada === true ? "marcada como revogada" : null].filter(Boolean).join(" · ");
}

/** Só links http(s) viram "Fonte oficial". */
export const fonteSegura = (u: string | null) => (u && /^https?:\/\//i.test(u) ? u : null);

/** Endereço da busca (a API valida e limita tudo de novo). */
export function urlBusca(q: string, vigentes: boolean, { escopo, tribunal, limite = 15 }: { escopo?: EscopoBusca; tribunal?: Tribunal | null; limite?: number } = {}): string {
  const p = new URLSearchParams({ q: q.trim(), limite: String(limite) });
  if (vigentes) p.set("vigentes", "1");
  if (escopo) p.set("escopo", escopo);
  if (escopo === "jurisprudencia" && tribunal) p.set("tribunal", tribunal);
  return `/api/legislacao/busca?${p}`;
}
export const urlArtigo = (caminho: string, numero: string) =>
  `/api/legislacao/artigo?${new URLSearchParams({ norma: caminho, numero })}`;

/**
 * Monta a citação longa (blockquote: recuo de 4 cm e fonte menor pela formatação do escritório) com a referência no
 * fim, e um parágrafo vazio depois para continuar escrevendo. Insere depois de `alvo` (o bloco onde estava o
 * cursor) ou no fim da folha. Devolve o parágrafo novo.
 */
export function inserirCitacao(folha: HTMLElement, alvo: HTMLElement | null, texto: string, referencia: string): HTMLParagraphElement {
  const q = document.createElement("blockquote");
  (texto ?? "").replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n").trim().split("\n").forEach((linha, i) => {
    if (i) q.appendChild(document.createElement("br"));
    if (linha) q.appendChild(document.createTextNode(linha));
  });
  q.appendChild(document.createTextNode(` ${referencia}`));
  const p = document.createElement("p");
  p.appendChild(document.createElement("br"));
  if (alvo && alvo.parentNode === folha) alvo.after(q, p); else folha.append(q, p);
  return p;
}

// ---------------------------------------------------------------- conferência das citações da peça
export type NivelConferencia = "ok" | "atencao" | "erro" | "conferir";
export type CitacaoConferida = {
  bloco: number; blocos: number[]; vezes: number; trecho: string; tipo: string;
  nivel: NivelConferencia; codigo: string; mensagem: string; referencia?: string; artigo?: string;
  texto?: string; truncado?: boolean; trecho_confere?: boolean | null; opcoes?: string[];
  norma?: { caminho: string; titulo: string | null; fonte: string | null; compilada: boolean; revogada: boolean | null } | null;
};
export type Conferencia = { citacoes: CitacaoConferida[]; resumo: Record<NivelConferencia, number>; aviso: string };

export const NIVEIS: Record<NivelConferencia, string> = { erro: "Erro", atencao: "Atenção", conferir: "Conferir", ok: "Confere" };
const ORDEM: Record<NivelConferencia, number> = { erro: 0, atencao: 1, conferir: 2, ok: 3 };
/** O mais grave primeiro; no mesmo nível, na ordem da peça. */
export const ordenarConferencia = (cs: CitacaoConferida[]) => [...cs].sort((a, b) => ORDEM[a.nivel] - ORDEM[b.nivel] || a.bloco - b.bloco);

/** Blocos da folha (sem as quebras de página) na ordem em que aparecem: o índice é o `bloco` da resposta. */
export const blocosDaFolha = (folha: HTMLElement) => Array.from(folha.children).filter((e): e is HTMLElement => e instanceof HTMLElement && !e.classList.contains("quebra"));
/** O que vai para a conferência: o texto de cada bloco e se é citação longa. */
export const textoParaConferir = (folha: HTMLElement) =>
  blocosDaFolha(folha).map((e) => ({ texto: e.innerText ?? e.textContent ?? "", citacao: e.tagName === "BLOCKQUOTE" }));

/** Acha o trecho dentro do bloco (espaços e quebras de linha não precisam bater). Devolve o Range ou null. */
export function rangeDoTrecho(folha: HTMLElement, bloco: number, trecho: string): Range | null {
  const alvo = blocosDaFolha(folha)[bloco];
  if (!alvo) return null;
  const nos: Array<[Text, number]> = [];
  let todo = "";
  const w = document.createTreeWalker(alvo, NodeFilter.SHOW_TEXT);
  while (w.nextNode()) { nos.push([w.currentNode as Text, todo.length]); todo += (w.currentNode as Text).nodeValue ?? ""; }
  const partes = trecho.trim().split(/\s+/).filter(Boolean).map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (!partes.length || !nos.length) return null;
  const m = new RegExp(partes.join("\\s*")).exec(todo);
  if (!m) return null;
  const ponto = (i: number): [Text, number] => { let k = nos.length - 1; while (k > 0 && nos[k][1] > i) k--; return [nos[k][0], i - nos[k][1]]; };
  const r = document.createRange();
  r.setStart(...ponto(m.index));
  r.setEnd(...ponto(m.index + m[0].length));
  return r;
}

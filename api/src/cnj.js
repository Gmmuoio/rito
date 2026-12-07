// Número único de processo do CNJ (Resolução CNJ 65/2008): NNNNNNN-DD.AAAA.J.TR.OOOO
//   NNNNNNN sequencial · DD dígito verificador (módulo 97) · AAAA ano · J segmento · TR tribunal · OOOO origem
// O próprio número diz em qual índice do DataJud o processo está (J + TR).

// TR da Justiça Estadual e Eleitoral: as UFs em ordem alfabética do nome do estado (01 = Acre ... 27 = Tocantins)
const UFS = ['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI',
  'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SE', 'SP', 'TO'];

export const SEGMENTOS = {
  1: 'Supremo Tribunal Federal', 2: 'Conselho Nacional de Justiça', 3: 'Superior Tribunal de Justiça',
  4: 'Justiça Federal', 5: 'Justiça do Trabalho', 6: 'Justiça Eleitoral', 7: 'Justiça Militar da União',
  8: 'Justiça Estadual', 9: 'Justiça Militar Estadual',
};

export const soDigitos = (v) => String(v ?? '').replace(/\D/g, '');

// dígito verificador esperado para as partes do número (ISO 7064, módulo 97)
export function digitoVerificador(n, ano, j, tr, origem) {
  const resto = BigInt(`${n}${ano}${j}${tr}${origem}00`) % 97n;
  return String(98n - resto).padStart(2, '0');
}

// Lê e confere um número (com ou sem pontuação). Devolve as partes ou { erro }.
export function lerNumeroCnj(entrada) {
  const d = soDigitos(entrada);
  if (d.length !== 20) return { erro: 'O número do processo precisa ter 20 dígitos (formato NNNNNNN-DD.AAAA.J.TR.OOOO).' };
  const partes = { n: d.slice(0, 7), dv: d.slice(7, 9), ano: d.slice(9, 13), j: d.slice(13, 14), tr: d.slice(14, 16), origem: d.slice(16, 20) };
  if (digitoVerificador(partes.n, partes.ano, partes.j, partes.tr, partes.origem) !== partes.dv) {
    return { erro: 'Número de processo inválido: o dígito verificador não confere. Confira se foi digitado certo.' };
  }
  const segmento = Number(partes.j);
  if (!SEGMENTOS[segmento]) return { erro: 'Número de processo inválido: segmento da Justiça desconhecido.' };
  return {
    limpo: d,
    formatado: `${partes.n}-${partes.dv}.${partes.ano}.${partes.j}.${partes.tr}.${partes.origem}`,
    segmento,
    tr: partes.tr,
    ano: Number(partes.ano),
    tribunal: indiceDataJud(segmento, partes.tr),
  };
}

// Índice (alias) do DataJud para o segmento + tribunal. null = tribunal que a API pública não cobre (STF, CNJ).
// Lista oficial: https://datajud-wiki.cnj.jus.br/api-publica/endpoints (conferida em 06/12/2026)
export function indiceDataJud(segmento, tr) {
  const t = Number(tr);
  const uf = UFS[t - 1];
  switch (Number(segmento)) {
    case 3: return 'stj';
    case 4: return t >= 1 && t <= 6 ? `trf${t}` : null;
    case 5: return t === 0 ? 'tst' : t >= 1 && t <= 24 ? `trt${t}` : null;
    case 6: return t === 0 ? 'tse' : uf ? (uf === 'DF' ? 'tre-dft' : `tre-${uf.toLowerCase()}`) : null;
    case 7: return 'stm';
    case 8: return uf ? (uf === 'DF' ? 'tjdft' : `tj${uf.toLowerCase()}`) : null;
    case 9: return { 13: 'tjmmg', 21: 'tjmrs', 26: 'tjmsp' }[t] || null;
    default: return null; // 1 = STF e 2 = CNJ não estão na API pública
  }
}

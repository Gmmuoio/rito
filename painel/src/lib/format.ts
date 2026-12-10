// "Hoje" no fuso do ESCRITÓRIO (o mesmo da API), não no do navegador: num computador em UTC ou de quem viaja, depois
// das 21h "vence hoje" e "atrasado" mudavam de dia. O Radar informa o fuso (definirFusoEscritorio).
let fusoEscritorio = 'America/Sao_Paulo';
export function definirFusoEscritorio(fuso: string | null | undefined) {
  if (!fuso) return;
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: fuso });
    fusoEscritorio = fuso;
  } catch {
    /* fuso inválido: mantém o anterior */
  }
}
export function hojeIso(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: fusoEscritorio, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

export function somarDiasIso(iso: string, dias: number): string {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + dias));
  return dt.toISOString().slice(0, 10);
}

export function diffDiasIso(alvoIso: string, baseIso = hojeIso()): number {
  const a = Date.parse(`${alvoIso.slice(0, 10)}T12:00:00Z`);
  const b = Date.parse(`${baseIso.slice(0, 10)}T12:00:00Z`);
  return Math.round((a - b) / 86400000);
}

export function formatarDataCurta(iso?: string | null): string {
  if (!iso) return '—';
  const s = iso.slice(0, 10);
  const [y, m, d] = s.split('-');
  if (!y || !m || !d) return iso;
  return `${d}/${m}/${y}`;
}

export function formatarDataDiaMes(iso?: string | null): string {
  if (!iso) return '—';
  const [, m, d] = iso.slice(0, 10).split('-');
  if (!m || !d) return iso;
  const meses = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  return `${d} ${meses[Number(m) - 1] ?? m}`;
}

export function formatarRelativoPrazo(vencimento: string): { texto: string; tom: 'critico' | 'alerta' | 'normal' } {
  const diff = diffDiasIso(vencimento);
  if (diff < 0) return { texto: `Atrasado ${Math.abs(diff)}d`, tom: 'critico' };
  if (diff === 0) return { texto: 'Vence hoje', tom: 'critico' };
  if (diff === 1) return { texto: 'Vence amanhã', tom: 'alerta' };
  if (diff <= 3) return { texto: `Em ${diff} dias`, tom: 'alerta' };
  return { texto: `Em ${diff} dias`, tom: 'normal' };
}

export function formatarCpfCnpj(doc?: string | null): string {
  if (!doc) return '—';
  const alnum = doc.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (/^\d{11}$/.test(alnum)) return alnum.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
  if (/^[A-Z0-9]{12}\d{2}$/.test(alnum)) {
    return `${alnum.slice(0, 2)}.${alnum.slice(2, 5)}.${alnum.slice(5, 8)}/${alnum.slice(8, 12)}-${alnum.slice(12, 14)}`;
  }
  return doc;
}

export function iniciais(nome?: string | null): string {
  if (!nome) return '??';
  // ignora o que vem entre parênteses ("(teste)"), pontuação e números: "Aline Ferraz (teste)" → "AF"
  const limpo = nome.replace(/\([^)]*\)/g, ' ').replace(/[^\p{L}\s]/gu, ' ');
  const partes = limpo.trim().split(/\s+/).filter(Boolean);
  if (!partes.length) return nome.trim().slice(0, 2).toUpperCase() || '??';
  if (partes.length === 1) return partes[0].slice(0, 2).toUpperCase();
  return `${partes[0][0]}${partes[partes.length - 1][0]}`.toUpperCase();
}

// paleta travada: grafite neutro (nada de roxo/rosa/azul); tons quentes e frios bem discretos
const TONS_AVATAR = [
  'bg-[#efede8] text-[#3a3631]',
  'bg-[#e9ebee] text-[#2f343c]',
  'bg-[#f1ece6] text-[#5a4636]',
  'bg-[#e8ece9] text-[#33413a]',
  'bg-[#ecebeb] text-[#45403f]',
  'bg-[#f0ede6] text-[#4b4436]',
];

export function tomAvatar(seed: string | number): string {
  const s = String(seed);
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return TONS_AVATAR[h % TONS_AVATAR.length];
}

export function primeiroNome(nome?: string | null): string {
  if (!nome) return '';
  return nome.trim().split(/\s+/)[0] || nome;
}

export function saudacao(): string {
  const h = new Date().getHours();
  if (h < 12) return 'Bom dia';
  if (h < 18) return 'Boa tarde';
  return 'Boa noite';
}

/**
 * Converte string monetária em reais para centavos inteiros.
 * Aceita formato brasileiro ("1.500,50") e ponto decimal ("1500.50"); retorna null se inválido.
 */
export function parseReaisParaCentavos(valorStr: string): number | null {
  const limpo = valorStr.trim().replace(/^R\$\s*/i, '').replace(/\s+/g, '');
  if (!limpo || /[^\d.,+-]/.test(limpo) || limpo.startsWith('-')) return null;
  const semMais = limpo.startsWith('+') ? limpo.slice(1) : limpo;
  if (!semMais || /[+-]/.test(semMais)) return null;

  const temVirgula = semMais.includes(',');
  const temPonto = semMais.includes('.');
  let normalizado: string;

  if (temVirgula && temPonto) {
    if (semMais.lastIndexOf(',') > semMais.lastIndexOf('.')) {
      if (!/^\d{1,3}(\.\d{3})*,\d{1,2}$/.test(semMais)) return null;
      normalizado = semMais.replace(/\./g, '').replace(',', '.');
    } else {
      if (!/^\d{1,3}(,\d{3})*\.\d{1,2}$/.test(semMais)) return null;
      normalizado = semMais.replace(/,/g, '');
    }
  } else if (temVirgula) {
    if (!/^\d+(,\d{1,2})?$/.test(semMais)) return null;
    normalizado = semMais.replace(',', '.');
  } else if (temPonto) {
    if (/^\d+\.\d{1,2}$/.test(semMais)) {
      normalizado = semMais;
    } else if (/^\d{1,3}(\.\d{3})+$/.test(semMais)) {
      normalizado = semMais.replace(/\./g, '');
    } else {
      return null;
    }
  } else {
    if (!/^\d+$/.test(semMais)) return null;
    normalizado = semMais;
  }

  const num = Number(normalizado);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num * 100);
}

/** Formata centavos para pré-preenchimento de input monetário em pt-BR sem perder casas decimais. */
export function formatarCentavosInput(centavos: number): string {
  const seguro = Math.max(0, Math.round(centavos));
  const fixo = (seguro / 100).toFixed(2);
  return fixo.endsWith('.00') ? fixo.slice(0, -3) : fixo.replace('.', ',');
}

/** Sugere valor de parcela em centavos sem ultrapassar o saldo em aberto do contrato. */
export function sugerirPagamentoCentavos(emAbertoCentavos: number, parcelas = 1): number {
  if (emAbertoCentavos <= 0) return 0;
  const qtdParcelas = Math.max(1, parcelas);
  if (qtdParcelas === 1) return emAbertoCentavos;
  return Math.min(emAbertoCentavos, Math.max(1, Math.round(emAbertoCentavos / qtdParcelas)));
}

/** Gera todas as células semanais completas (28, 35 ou 42 dias) para cobrir o mês inteiro sem cortar os dias finais. */
export function gradeCalendarioMes(
  ano: number,
  mesZeroBased: number,
): Array<{ iso: string; dia: number; mesAtual: boolean }> {
  const primeiro = new Date(Date.UTC(ano, mesZeroBased, 1));
  const inicioSemana = primeiro.getUTCDay();
  const diasNoMes = new Date(Date.UTC(ano, mesZeroBased + 1, 0)).getUTCDate();
  const totalCelulas = Math.ceil((inicioSemana + diasNoMes) / 7) * 7;
  const inicioGrade = new Date(Date.UTC(ano, mesZeroBased, 1 - inicioSemana));
  return Array.from({ length: totalCelulas }, (_, i) => {
    const dt = new Date(inicioGrade.getTime() + i * 86400000);
    return {
      iso: dt.toISOString().slice(0, 10),
      dia: dt.getUTCDate(),
      mesAtual: dt.getUTCMonth() === mesZeroBased,
    };
  });
}

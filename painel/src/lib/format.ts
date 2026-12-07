export function hojeIso(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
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
  const d = doc.replace(/\D/g, '');
  if (d.length === 11) return d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
  if (d.length === 14) return d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5');
  return doc;
}

export function iniciais(nome?: string | null): string {
  if (!nome) return '??';
  const partes = nome.trim().split(/\s+/).filter(Boolean);
  if (partes.length === 1) return partes[0].slice(0, 2).toUpperCase();
  return `${partes[0][0]}${partes[partes.length - 1][0]}`.toUpperCase();
}

const TONS_AVATAR = [
  'bg-[#f8eadc] text-[#9a4a33]',
  'bg-[#dde9fb] text-[#28538e]',
  'bg-[#eae5fb] text-[#543a9e]',
  'bg-[#dff2ea] text-[#1e6a52]',
  'bg-[#fde8e8] text-[#9b2c2c]',
  'bg-[#fef3c7] text-[#92400e]',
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

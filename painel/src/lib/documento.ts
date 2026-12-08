export type TipoPessoa = 'PF' | 'PJ';

export function apenasDigitos(valor: string): string {
  return valor.replace(/\D/g, '');
}

export function cpfValido(valor: string): boolean {
  const c = apenasDigitos(valor);
  if (!/^\d{11}$/.test(c) || /^(\d)\1+$/.test(c)) return false;
  const dv = (n: number) => {
    let soma = 0;
    for (let i = 0; i < n; i++) soma += Number(c[i]) * (n + 1 - i);
    const resto = (soma * 10) % 11;
    return resto === 10 ? 0 : resto;
  };
  return dv(9) === Number(c[9]) && dv(10) === Number(c[10]);
}

export function cnpjValido(valor: string): boolean {
  const c = apenasDigitos(valor);
  if (!/^\d{14}$/.test(c) || /^(\d)\1+$/.test(c)) return false;
  const dv = (n: number) => {
    const pesos =
      n === 12
        ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
        : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const soma = pesos.reduce((acc, p, i) => acc + p * Number(c[i]), 0);
    const resto = soma % 11;
    return resto < 2 ? 0 : 11 - resto;
  };
  return dv(12) === Number(c[12]) && dv(13) === Number(c[13]);
}

export function documentoValido(valor: string, tipo: TipoPessoa): boolean {
  const d = apenasDigitos(valor);
  if (!d) return true; // campo opcional
  return tipo === 'PJ' ? cnpjValido(d) : cpfValido(d);
}

export function emailValido(valor: string): boolean {
  const v = valor.trim();
  if (!v) return true; // campo opcional no cadastro de cliente
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v);
}

export function mascaraCpfCnpj(valor: string, tipo: TipoPessoa): string {
  const max = tipo === 'PJ' ? 14 : 11;
  const d = apenasDigitos(valor).slice(0, max);
  if (tipo === 'PJ') {
    return d
      .replace(/^(\d{2})(\d)/, '$1.$2')
      .replace(/^(\d{2})\.(\d{3})(\d)/, '$1.$2.$3')
      .replace(/\.(\d{3})(\d)/, '.$1/$2')
      .replace(/(\d{4})(\d)/, '$1-$2');
  }
  return d
    .replace(/^(\d{3})(\d)/, '$1.$2')
    .replace(/^(\d{3})\.(\d{3})(\d)/, '$1.$2.$3')
    .replace(/\.(\d{3})(\d)/, '.$1-$2');
}

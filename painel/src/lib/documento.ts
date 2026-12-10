export type TipoPessoa = 'PF' | 'PJ';

export function apenasDigitos(valor: string): string {
  return valor.replace(/\D/g, '');
}

export function limparDocumento(valor: string, tipo: TipoPessoa): string {
  return tipo === 'PJ' ? valor.toUpperCase().replace(/[^A-Z0-9]/g, '') : apenasDigitos(valor);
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
  const c = limparDocumento(valor, 'PJ');
  if (!/^[A-Z0-9]{12}\d{2}$/.test(c) || /^([A-Z0-9])\1+$/.test(c)) return false;
  const dv = (n: number) => {
    const pesos =
      n === 12
        ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
        : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const soma = pesos.reduce((acc, p, i) => acc + p * (c.charCodeAt(i) - 48), 0);
    const resto = soma % 11;
    return resto < 2 ? 0 : 11 - resto;
  };
  return dv(12) === Number(c[12]) && dv(13) === Number(c[13]);
}

export function documentoValido(valor: string, tipo: TipoPessoa): boolean {
  if (!valor.trim()) return true; // campo opcional
  const d = limparDocumento(valor, tipo);
  return tipo === 'PJ' ? cnpjValido(d) : cpfValido(d);
}

export function emailValido(valor: string): boolean {
  const v = valor.trim();
  if (!v) return true; // campo opcional no cadastro de cliente
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v);
}

export function mascaraCpfCnpj(valor: string, tipo: TipoPessoa): string {
  if (tipo === 'PJ') {
    const bruto = limparDocumento(valor, 'PJ').slice(0, 14);
    const c = bruto.slice(0, 12) + bruto.slice(12).replace(/\D/g, '');
    let out = c.slice(0, 2);
    if (c.length > 2) out += '.' + c.slice(2, 5);
    if (c.length > 5) out += '.' + c.slice(5, 8);
    if (c.length > 8) out += '/' + c.slice(8, 12);
    if (c.length > 12) out += '-' + c.slice(12, 14);
    return out;
  }
  const d = apenasDigitos(valor).slice(0, 11);
  return d
    .replace(/^(\d{3})(\d)/, '$1.$2')
    .replace(/^(\d{3})\.(\d{3})(\d)/, '$1.$2.$3')
    .replace(/\.(\d{3})(\d)/, '.$1-$2');
}

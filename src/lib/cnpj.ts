export function soDigitos(v: string | null | undefined): string {
  return (v ?? '').replace(/\D/g, '');
}

/** Validação por dígito verificador (RF-01). */
export function cnpjValido(v: string): boolean {
  const c = soDigitos(v);
  if (c.length !== 14 || /^(\d)\1{13}$/.test(c)) return false;
  const calc = (base: string, pesos: number[]) => {
    const s = pesos.reduce((acc, p, i) => acc + Number(base[i]) * p, 0);
    const r = s % 11;
    return r < 2 ? 0 : 11 - r;
  };
  const d1 = calc(c, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  const d2 = calc(c, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  return d1 === Number(c[12]) && d2 === Number(c[13]);
}

export function formataCnpj(v: string | null | undefined): string {
  const c = soDigitos(v);
  if (c.length !== 14) return v ?? '';
  return `${c.slice(0, 2)}.${c.slice(2, 5)}.${c.slice(5, 8)}/${c.slice(8, 12)}-${c.slice(12)}`;
}

/** RNF-11: CPF mascarado, exceto para Administrador e Auditor. */
export function mascaraCpf(cpf: string | null | undefined, verCompleto: boolean): string {
  const c = soDigitos(cpf);
  if (c.length !== 11) return '';
  if (verCompleto) return `${c.slice(0, 3)}.${c.slice(3, 6)}.${c.slice(6, 9)}-${c.slice(9)}`;
  return `***.${c.slice(3, 6)}.***-**`;
}

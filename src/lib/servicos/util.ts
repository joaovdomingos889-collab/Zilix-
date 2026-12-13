import { PoolClient } from 'pg';

export const ABERTAS = ['AGUARDANDO_1', 'AGUARDANDO_2', 'TERMO_PENDENTE', 'ATIVA', 'EM_ATRASO'];

export const NOME_SITUACAO_CUSTODIA: Record<string, string> = {
  AGUARDANDO_1: 'Aguarda 1ª alçada',
  AGUARDANDO_2: 'Aguarda 2ª alçada',
  TERMO_PENDENTE: 'Termo pendente',
  ATIVA: 'Ativa',
  EM_ATRASO: 'Em atraso',
  DEVOLVIDA: 'Devolvida',
  NEGADA: 'Negada',
  RECUSADA: 'Termo recusado',
};

export const NOME_SITUACAO_CERT: Record<string, string> = {
  ATIVO: 'Ativo',
  A_VENCER: 'A vencer',
  VENCIDO: 'Vencido',
  REVOGADO: 'Revogado',
  SUBSTITUIDO: 'Substituído',
};

/** Data de hoje no fuso de São Paulo (RNF-15). */
export function hojeSP(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
}

export function br(d: string | Date | null | undefined): string {
  if (!d) return '';
  if (d instanceof Date) {
    return new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }).format(d);
  }
  const [y, m, dd] = d.slice(0, 10).split('-');
  return `${dd}/${m}/${y}`;
}

export function addDias(d: string, n: number): string {
  const t = new Date(d + 'T12:00:00Z');
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
}

export function diffDias(a: string, b: string): number {
  return Math.round((Date.parse(a + 'T12:00:00Z') - Date.parse(b + 'T12:00:00Z')) / 864e5);
}

/** Dias úteis entre duas datas (exclui sábados, domingos e cert_feriado). */
export async function diasUteisEntre(c: PoolClient, de: string, ate: string): Promise<number> {
  const r = await c.query(
    `select count(*)::int n from generate_series($1::date + 1, $2::date, '1 day') d
      where extract(isodow from d) < 6 and d::date not in (select data from cert_feriado)`,
    [de, ate],
  );
  return r.rows[0].n;
}

export async function parametro<T = any>(c: PoolClient, chave: string, padrao: T): Promise<T> {
  const r = await c.query('select valor from cert_parametro where chave=$1', [chave]);
  return r.rows[0]?.valor ?? padrao;
}

export function txt(v: FormDataEntryValue | null): string | null {
  const s = (v ?? '').toString().trim();
  return s === '' ? null : s;
}
export function num(v: FormDataEntryValue | null): number | null {
  const s = txt(v);
  if (s == null) return null;
  const n = Number(s.replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}
export function int(v: FormDataEntryValue | null): number | null {
  const s = txt(v);
  return s == null ? null : parseInt(s, 10);
}

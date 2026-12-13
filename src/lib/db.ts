import { Pool, PoolClient } from 'pg';

const globalForPool = globalThis as unknown as { __certPool?: Pool };

export const pool =
  globalForPool.__certPool ??
  new Pool({ connectionString: process.env.DATABASE_URL, max: Number(process.env.PG_POOL_MAX || 10) });
if (process.env.NODE_ENV !== 'production') globalForPool.__certPool = pool;

// Datas vêm como texto 'YYYY-MM-DD' (sem conversão de fuso).
import { types } from 'pg';
types.setTypeParser(1082, (v) => v);
types.setTypeParser(1700, (v) => (v === null ? null : Number(v)));
types.setTypeParser(20, (v) => Number(v));

export type Ctx = { usuarioId: number | null; ip?: string | null; finalidade?: string | null };

/** Erro de regra de negócio levantado pelo banco (raise exception ... errcode P0001). */
export class RegraError extends Error {}

/**
 * Executa fn numa transação com o contexto do usuário gravado
 * para os triggers de auditoria (usuário, IP).
 */
export async function tx<T>(ctx: Ctx, fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('begin');
    await c.query(
      "select set_config('app.usuario_id', $1, true), set_config('app.ip', $2, true)",
      [ctx.usuarioId == null ? '' : String(ctx.usuarioId), ctx.ip ?? ''],
    );
    const r = await fn(c);
    await c.query('commit');
    return r;
  } catch (e: any) {
    await c.query('rollback').catch(() => {});
    throw traduzErro(e);
  } finally {
    c.release();
  }
}

export async function q<T = any>(sql: string, params: any[] = []): Promise<T[]> {
  const r = await pool.query(sql, params);
  return r.rows as T[];
}

export function traduzErro(e: any): Error {
  if (e instanceof RegraError) return e;
  if (e?.code === 'P0001') return new RegraError(e.message);
  if (e?.code === '23505') {
    const m: Record<string, string> = {
      cert_certificado_serie_vigente: 'Já existe certificado vigente com este número de série (RF-07).',
      cert_custodia_a3_unica: 'Este certificado A3 já tem uma custódia em aberto (RN-02).',
      cert_custodia_a1_equip: 'Este certificado A1 já tem custódia em aberto neste equipamento.',
      cert_empresa_cnpj_key: 'Já existe empresa cadastrada com este CNPJ.',
      cert_midia_numero_serie_key: 'Já existe mídia com este número de série.',
      cert_aprovacao_custodia_id_alcada_key: 'Esta alçada já foi decidida.',
    };
    return new RegraError(m[e.constraint] ?? 'Registro duplicado.');
  }
  if (e?.code === '23514') {
    const m: Record<string, string> = {
      cert_empresa_cnpj_check: 'CNPJ inválido.',
      cert_custodia_check: 'Custódia temporária exige data prevista de devolução (RN-05).',
      cert_aprovacao_justificativa_check: 'A decisão exige justificativa (RF-19).',
    };
    return new RegraError(m[e.constraint] ?? `Dado inválido (${e.constraint}).`);
  }
  return e;
}

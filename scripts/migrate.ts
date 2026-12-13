/**
 * Aplica as migrações SQL de db/migrations em ordem.
 * Uso: npm run db:migrate            (todas)
 *      SKIP_ZILIX_STUB=1 npm run db:migrate   (no banco real do Zilix, sem o stub)
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';

async function main() {
  const c = new Client({ connectionString: process.env.DATABASE_URL });
  await c.connect();
  await c.query(`create table if not exists cert_schema_migrations(
    nome text primary key, aplicada_em timestamptz not null default now())`);
  const dir = join(process.cwd(), 'db', 'migrations');
  const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  for (const f of files) {
    if (f.includes('zilix_stub') && process.env.SKIP_ZILIX_STUB) continue;
    const done = await c.query('select 1 from cert_schema_migrations where nome=$1', [f]);
    if (done.rowCount) continue;
    process.stdout.write(`aplicando ${f}... `);
    await c.query('begin');
    try {
      await c.query(readFileSync(join(dir, f), 'utf8'));
      await c.query('insert into cert_schema_migrations(nome) values($1)', [f]);
      await c.query('commit');
      console.log('ok');
    } catch (e) {
      await c.query('rollback');
      throw e;
    }
  }
  await c.end();
}

main().catch((e) => { console.error(e); process.exit(1); });

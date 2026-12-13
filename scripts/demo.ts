/**
 * MODO DEMONSTRAÇÃO — para ver o módulo funcionando sem instalar o PostgreSQL.
 *   npm install
 *   npm run demo        → abre em http://localhost:3000
 *
 * Usa um PostgreSQL embutido (PGlite), com os dados guardados na pasta .demo/
 * Pessoas e empresas são fictícias; login por lista de usuários; assinatura simulada.
 * Para começar do zero: apague a pasta .demo/ e rode de novo.
 * NÃO usar em produção.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { gerarPfx, dia } from '../tests/helpers';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

const PORTA_BANCO = 54329;
const pasta = join(process.cwd(), '.demo');

async function main() {
  const novo = !existsSync(join(pasta, 'banco'));
  mkdirSync(pasta, { recursive: true });
  const db = await PGlite.create(join(pasta, 'banco'));
  const server = new PGLiteSocketServer({ db, port: PORTA_BANCO, host: '127.0.0.1' });
  await server.start();
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    DATABASE_URL: `postgres://postgres@127.0.0.1:${PORTA_BANCO}/postgres?sslmode=disable`,
    PG_POOL_MAX: '1', AUTH_MODE: 'dev', DOCUSIGN_MODE: 'simulado',
    STORAGE_DIR: join(pasta, 'arquivos'), APP_URL: 'http://localhost:3000', NODE_ENV: 'development' as const,
  };
  if (novo) {
    console.log('Preparando o banco de demonstração (só na primeira vez)...');
    // assíncrono: este processo também atende o banco embutido e não pode ficar bloqueado
    await new Promise<void>((ok, falha) => {
      const p = spawn('npx', ['tsx', 'scripts/seed-dev.ts'], { env, stdio: 'inherit', shell: process.platform === 'win32' });
      p.on('exit', (c) => (c === 0 ? ok() : falha(new Error('falha ao preparar o banco'))));
    });
  }
  const certs = join(pasta, 'certificados-de-teste');
  if (!existsSync(certs)) {
    // Certificados FALSOS, autoassinados, só para experimentar o upload. Senha de todos: 1234
    mkdirSync(certs, { recursive: true });
    const lista = [
      ['serbom-matriz-vence-em-25-dias.pfx', 'SERBOM ARMAZENS GERAIS LTDA', '11222333000181', 'a11', -340, 25],
      ['serbom-filial-vsa.pfx', 'SERBOM ARMAZENS GERAIS LTDA FILIAL VSA', '11222333000262', 'a12', -30, 335],
      ['serbom-empreendimentos-vence-em-65-dias.pfx', 'SERBOM EMPREENDIMENTOS LTDA', '34028316000103', 'a13', -300, 65],
    ] as const;
    for (const [nome, razao, cnpj, serial, ini, fim] of lista)
      writeFileSync(join(certs, nome), gerarPfx({ razao, cnpj, serial, inicio: dia(ini), fim: dia(fim), senha: '1234' }));
    console.log(`Certificados de teste (falsos, senha 1234) em: ${certs}`);
  }
  console.log('\n  Abra no navegador:  http://localhost:3000\n  (para parar: Ctrl+C)\n');
  const app = spawn('npx', ['next', 'dev', '-p', '3000'], { env, stdio: 'inherit', shell: process.platform === 'win32' });
  const parar = async () => { app.kill(); await server.stop(); await db.close(); process.exit(0); };
  process.on('SIGINT', parar); process.on('SIGTERM', parar);
  app.on('exit', parar);
}
main().catch((e) => { console.error(e); process.exit(1); });

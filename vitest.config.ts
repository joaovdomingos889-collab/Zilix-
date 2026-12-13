import { defineConfig } from 'vitest/config';
import { resolve } from 'node:path';
export default defineConfig({
  resolve: { alias: { '@': resolve(__dirname, 'src') } },
  test: {
    testTimeout: 60000, hookTimeout: 120000, fileParallelism: false,
    env: {
      DATABASE_URL: process.env.DATABASE_URL_TEST ?? 'postgres://zilix:zilix@localhost:5432/zilix_test?host=/tmp',
      DOCUSIGN_MODE: 'simulado', STORAGE_DIR: '/tmp/zilix-cert-test-storage', NODE_ENV: 'test', TZ: 'America/Sao_Paulo',
    },
  },
});

/**
 * Carga inicial das empresas do Grupo a partir de planilha (RF-03), pela linha de comando.
 *   npm run import:empresas -- caminho/empresas.xlsx            (só pré-visualiza)
 *   npm run import:empresas -- caminho/empresas.xlsx --confirmar (grava, se não houver erro)
 * A mesma importação existe na tela Empresas > Importar planilha.
 */
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { confirmarImportacaoEmpresas, lerPlanilhaEmpresas } from '../src/lib/servicos/empresas';
import { pool } from '../src/lib/db';

async function main() {
  const arq = process.argv[2];
  if (!arq) throw new Error('Informe o arquivo .xlsx ou .csv');
  const linhas = await lerPlanilhaEmpresas(readFileSync(arq), basename(arq));
  for (const l of linhas) console.log(`linha ${l.linha}\t${l.cnpj}\t${l.tipo}\t${l.razao_social}\t${l.erros.length ? 'ERRO: ' + l.erros.join(' ') : 'ok'}`);
  const erros = linhas.filter((l) => l.erros.length).length;
  console.log(`\n${linhas.length} linha(s), ${erros} com erro.`);
  if (!process.argv.includes('--confirmar')) { console.log('Pré-visualização apenas. Use --confirmar para gravar.'); return; }
  if (erros) throw new Error('Corrija os erros antes de confirmar.');
  console.log(`${await confirmarImportacaoEmpresas({ usuarioId: null, ip: null }, linhas)} empresa(s) importada(s).`);
}
main().catch((e) => { console.error(e.message ?? e); process.exitCode = 1; }).finally(() => pool.end());

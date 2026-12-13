/**
 * Rotina diária (RF-21 a RF-25, RNF-17). Agende uma vez por dia, ex. às 06:00 de São Paulo:
 *   CRON_TZ=America/Sao_Paulo
 *   0 6 * * *  cd /opt/zilix-certificados && npm run rotina:diaria >> /var/log/zilix-cert-rotina.log 2>&1
 * É idempotente: rodar de novo no mesmo dia não duplica alertas.
 */
import { rotinaDiaria } from '../src/lib/servicos/alertas';
import { pool } from '../src/lib/db';

rotinaDiaria()
  .then((r) => { console.log(new Date().toISOString(), 'rotina diária ok', JSON.stringify(r)); })
  .catch((e) => { console.error(new Date().toISOString(), 'rotina diária FALHOU', e); process.exitCode = 1; })
  .finally(() => pool.end());

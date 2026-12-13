/**
 * Prepara um banco de DESENVOLVIMENTO com pessoas fictícias e 3 empresas de exemplo.
 * Os certificados reais são cadastrados depois, pela tela (upload do .pfx/.cer ou importação em lote).
 */
import { Client } from 'pg';
import { resetBanco, seedBase } from './seed-base';

async function main() {
  if (process.env.NODE_ENV === 'production') throw new Error('seed-dev não roda em produção');
  const url = process.env.DATABASE_URL!;
  await resetBanco(url);
  const c = new Client({ connectionString: url });
  await c.connect();
  await seedBase(c);
  await c.query(`
    insert into cert_empresa(razao_social, nome_fantasia, cnpj, tipo, unidade, regime_tributario) values
      ('Serbom Armazéns Gerais LTDA (exemplo)','Serbom','11222333000181','MATRIZ','Ceagesp','Lucro Real');
    insert into cert_empresa(razao_social, nome_fantasia, cnpj, tipo, matriz_id, unidade, regime_tributario) values
      ('Serbom Armazéns Gerais LTDA — Filial VSA (exemplo)','Serbom VSA','11222333000262','FILIAL',1,'Anhanguera/VSA','Lucro Real'),
      ('Serbom Empreendimentos LTDA (exemplo)','Serbom Emp.','34028316000103','MATRIZ',null,'Ceagesp','Lucro Presumido');
    update cert_empresa set matriz_id = null where tipo = 'MATRIZ';
    insert into cert_feriado(data, descricao) values
      ('2026-12-25','Natal'),('2027-01-01','Confraternização Universal'),('2027-01-25','Aniversário de São Paulo');
  `);
  await c.end();
  console.log('Banco de desenvolvimento pronto (sem certificados — cadastre pela tela).');
}
main().catch((e) => { console.error(e); process.exit(1); });

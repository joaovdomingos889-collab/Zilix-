/**
 * Dados de EXEMPLO para desenvolvimento e testes (pessoas fictícias do stub do Zilix).
 * Não rodar em produção: em produção pessoas, departamentos e equipamentos vêm do Zilix
 * e os perfis são atribuídos na tela "Usuários e perfis".
 */
import { Client } from 'pg';

export async function seedBase(c: Client) {
  await c.query(`
    insert into zilix_departamento(id, nome, unidade) values
      (1,'T.I. / Inovação','Ceagesp'),(2,'Contábil','Ceagesp'),(3,'Fiscal','Anhanguera/VSA'),
      (4,'Diretoria Financeira','Ceagesp'),(5,'Controladoria','Ceagesp'),(6,'Financeiro','Anhanguera/VSA');
    insert into zilix_colaborador(id, nome, matricula, cpf, email, departamento_id, unidade, cargo, situacao) values
      (1,'Ana Admin (T.I.)','1001','11144477735','ana.ti@serbom.com.br',1,'Ceagesp','Analista de T.I.','ATIVO'),
      (2,'Gustavo Gestor (Contábil)','1002','52998224725','gustavo.contabil@serbom.com.br',2,'Ceagesp','Coordenador Contábil','ATIVO'),
      (3,'Diana Diretora','1003','15350946056','diana.diretoria@serbom.com.br',4,'Ceagesp','Diretora Financeira','ATIVO'),
      (4,'Sérgio Suplente','1004','71428793860','sergio.diretoria@serbom.com.br',4,'Ceagesp','Gerente Financeiro','ATIVO'),
      (5,'Aurélio Auditor','1005','82312645003','aurelio.controladoria@serbom.com.br',5,'Ceagesp','Controller','ATIVO'),
      (6,'João Custodiante (Fiscal)','1006','46511868090','joao.fiscal@serbom.com.br',3,'Anhanguera/VSA','Analista Fiscal','ATIVO'),
      (7,'Maria Fiscal','1007','39053344705','maria.fiscal@serbom.com.br',3,'Anhanguera/VSA','Analista Fiscal','ATIVO'),
      (8,'Fernanda Financeiro','1008','24843803483','fernanda.financeiro@serbom.com.br',6,'Anhanguera/VSA','Gerente Financeira','ATIVO');
    update zilix_departamento set responsavel_id = case id when 1 then 1 when 2 then 2 when 3 then 7 when 4 then 3 when 5 then 5 when 6 then 8 end;
    insert into zilix_equipamento(id, patrimonio, hostname, tipo, usuario_principal_id, unidade) values
      (1,'PAT-0101','FIS-NB-01','Notebook',6,'Anhanguera/VSA'),
      (2,'PAT-0102','FIS-DT-02','Desktop',7,'Anhanguera/VSA'),
      (3,'PAT-0201','CTB-DT-01','Desktop',2,'Ceagesp');
    select setval('zilix_departamento_id_seq', 10), setval('zilix_colaborador_id_seq', 20), setval('zilix_equipamento_id_seq', 10);
    insert into cert_perfil_usuario(pessoa_id, perfil, suplente_de) values
      (1,'ADMIN',null),(2,'GESTOR',null),(3,'APROVADOR_FINAL',null),(4,'SOLICITANTE',3),(5,'AUDITOR',null);
  `);
}

export async function resetBanco(url: string) {
  const { spawn } = await import('node:child_process');
  const c = new Client({ connectionString: url });
  await c.connect();
  await c.query('drop schema public cascade; create schema public;');
  await c.end();
  await new Promise<void>((ok, falha) => {
    const p = spawn('npx', ['tsx', 'scripts/migrate.ts'], { env: { ...process.env, DATABASE_URL: url }, stdio: 'pipe', shell: process.platform === 'win32' });
    let err = ''; p.stderr?.on('data', (d) => (err += d));
    p.on('exit', (c) => (c === 0 ? ok() : falha(new Error(err || 'falha na migração'))));
  });
}

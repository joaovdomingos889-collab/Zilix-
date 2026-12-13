/**
 * Roteiro de UAT da especificação (UAT-01 a UAT-18) executado de ponta a ponta
 * sobre o banco e os serviços. UAT-19 (celular) e UAT-20 (localizar em <30 s)
 * são de interface e ficam no roteiro manual do README.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { existsSync, readdirSync } from 'node:fs';
import ExcelJS from 'exceljs';
import { PDFDocument } from 'pdf-lib';
import { pool, q, RegraError, tx } from '../src/lib/db';
import type { Usuario } from '../src/lib/auth';
import { pode } from '../src/lib/perms';
import { salvarEmpresa, lerPlanilhaEmpresas, confirmarImportacaoEmpresas } from '../src/lib/servicos/empresas';
import { criarCertificado, editarCertificado, excluirCertificado, importarLote, lerArquivo, listarCertificados, revogarCertificado } from '../src/lib/servicos/certificados';
import { decidirAlcada, detalheCustodia, processarEventoAssinatura, registrarDevolucao, registrarEntrega, transferir } from '../src/lib/servicos/custodias';
import { rotinaDiaria } from '../src/lib/servicos/alertas';
import { caixaDev } from '../src/lib/servicos/infra';
import { COLUNAS_CERT, exportarExcel, exportarPdf, relatorioCertificados, trilhaCertificado } from '../src/lib/servicos/relatorios';
import { dia, gerarPfx, prepararBanco } from './helpers';
import { addDias, hojeSP } from '../src/lib/servicos/util';

const U = (id: number, perfis: any[]): Usuario => ({ id, nome: `u${id}`, email: '', departamento_id: null, perfis, mfa: true });
const ADMIN = U(1, ['ADMIN']), GESTOR = U(2, ['GESTOR']), DIRETORA = U(3, ['APROVADOR_FINAL']);
const SUPLENTE = U(4, ['SOLICITANTE', 'CUSTODIANTE']), AUDITOR = U(5, ['AUDITOR']);
const JOAO = U(6, ['SOLICITANTE', 'CUSTODIANTE']), MARIA = U(7, ['SOLICITANTE', 'CUSTODIANTE']);
const ctx = (u: Usuario) => ({ usuarioId: u.id, ip: '10.0.0.1' });

let certA3 = 0, certA1 = 0, custA3 = 0;

async function entregaCompleta(certId: number, pessoa: number, extra: any = {}) {
  const id = await registrarEntrega(ctx(GESTOR), { certificado_id: certId, pessoa_id: pessoa, tipo: 'PERMANENTE', ...extra });
  await decidirAlcada(ctx(GESTOR), GESTOR, id, 1, true, 'Necessidade confirmada pelo Fiscal');
  await decidirAlcada(ctx(DIRETORA), DIRETORA, id, 2, true, 'Autorizado');
  return id;
}

beforeAll(async () => {
  await prepararBanco();
});

describe('Cadastros (Módulo 1)', () => {
  it('UAT-01: rejeita CNPJ inválido com mensagem clara', async () => {
    await expect(salvarEmpresa(ctx(ADMIN), { razao_social: 'X', cnpj: '11.222.333/0001-82', tipo: 'MATRIZ' }))
      .rejects.toThrow(/CNPJ .* inválido/);
    // a trava também existe no banco
    await expect(q(`insert into cert_empresa(razao_social,cnpj,tipo) values('X','11222333000182','MATRIZ')`)).rejects.toThrow();
  });

  it('UAT-01b: rejeita CNPJ duplicado', async () => {
    await expect(salvarEmpresa(ctx(ADMIN), { razao_social: 'Dup', cnpj: '11222333000181', tipo: 'MATRIZ' }))
      .rejects.toThrow(/Já existe empresa/);
  });

  it('UAT-02: importa planilha com pré-visualização e lista erros antes de confirmar', async () => {
    const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('Empresas');
    ws.addRow(['razao_social', 'cnpj', 'tipo', 'cnpj_matriz', 'unidade']);
    ws.addRow(['Serbom Empreendimentos', '34.028.316/0001-03', 'Matriz', '', 'Ceagesp']);
    ws.addRow(['Serbom Emp. Filial', '34028316000294', 'Filial', '34028316000103', 'Anhanguera/VSA']);
    ws.addRow(['CNPJ ruim', '12345678000100', 'Matriz', '', 'Ceagesp']);
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    const linhas = await lerPlanilhaEmpresas(buf, 'empresas.xlsx');
    expect(linhas).toHaveLength(3);
    expect(linhas[2].erros.join()).toMatch(/inválido/);
    await expect(confirmarImportacaoEmpresas(ctx(ADMIN), linhas)).rejects.toThrow(/Corrija/);
    const n = await confirmarImportacaoEmpresas(ctx(ADMIN), linhas.slice(0, 2));
    expect(n).toBe(2);
    const [f] = await q(`select e.matriz_id, m.cnpj from cert_empresa e join cert_empresa m on m.id=e.matriz_id where e.cnpj='34028316000294'`);
    expect(f.cnpj).toBe('34028316000103'); // RF-02 hierarquia
  });
});

describe('Certificados (Módulo 2)', () => {
  it('UAT-03: lê .pfx real, preenche os campos e não grava o arquivo', () => {
    const antes = existsSync(process.env.STORAGE_DIR!) ? readdirSync(process.env.STORAGE_DIR!, { recursive: true }).length : 0;
    const buf = gerarPfx({ razao: 'SERBOM ARMAZENS GERAIS LTDA', cnpj: '11222333000181', serial: '0a1b2c3d', inicio: dia(-10), fim: dia(355), senha: 's3nh@' });
    const m = lerArquivo(buf, 'serbom.pfx', 's3nh@');
    expect(m).toMatchObject({ titular: 'SERBOM ARMAZENS GERAIS LTDA', cnpjTitular: '11222333000181', acEmissora: 'AC TESTE SERBOM v5', numeroSerie: '0A1B2C3D' });
    expect(m.validade).toBe(addDias(hojeSP(), 355));
    expect(buf.every((b) => b === 0)).toBe(true); // conteúdo apagado da memória
    const depois = existsSync(process.env.STORAGE_DIR!) ? readdirSync(process.env.STORAGE_DIR!, { recursive: true }).length : 0;
    expect(depois).toBe(antes);
    expect(() => lerArquivo(gerarPfx({ razao: 'X', cnpj: '11222333000181', serial: '01', inicio: dia(0), fim: dia(1), senha: 'a' }), 'x.pfx', 'errada'))
      .toThrow(/Senha incorreta/);
  });

  it('cadastra A3 com mídia e A1', async () => {
    certA3 = await criarCertificado(ctx(GESTOR), {
      empresa_id: 1, tipo: 'A3', titular: 'SERBOM ARMAZENS GERAIS LTDA', cnpj_titular: '11222333000181', ac_emissora: 'AC SOLUTI',
      numero_serie: 'A3SERIE01', emissao: hojeSP(), validade: addDias(hojeSP(), 700), custo: 450,
      midia: { tipo: 'TOKEN', fabricante: 'SafeNet', numero_serie: 'TK-0001' },
    });
    certA1 = await criarCertificado(ctx(GESTOR), {
      empresa_id: 2, tipo: 'A1', titular: 'SERBOM FILIAL VSA', ac_emissora: 'AC CERTISIGN', numero_serie: 'A1SERIE01',
      validade: addDias(hojeSP(), 200), custo: 190,
    });
    expect(certA3).toBeGreaterThan(0);
  });

  it('UAT-04: bloqueia segundo cadastro com o mesmo número de série, apontando o primeiro', async () => {
    await expect(criarCertificado(ctx(GESTOR), { empresa_id: 1, tipo: 'A1', titular: 'X', ac_emissora: 'AC', numero_serie: 'a3serie01', validade: addDias(hojeSP(), 10) }))
      .rejects.toThrow(new RegExp(`#${certA3}`));
  });

  it('RF-09: importação em lote informa sucesso, duplicidade e falha por arquivo', async () => {
    const ok = gerarPfx({ razao: 'SERBOM FILIAL VSA', cnpj: '11222333000262', serial: 'beef01', inicio: dia(-1), fim: dia(364), senha: 'x' });
    const ok2 = gerarPfx({ razao: 'SERBOM FILIAL VSA', cnpj: '11222333000262', serial: 'beef01', inicio: dia(-1), fim: dia(364), senha: 'x' });
    const fora = gerarPfx({ razao: 'OUTRA', cnpj: '34028316000375', serial: 'beef02', inicio: dia(-1), fim: dia(364), senha: 'x' });
    const r = await importarLote(ctx(GESTOR), [
      { nome: 'a.pfx', buf: ok }, { nome: 'b.pfx', buf: ok2 }, { nome: 'c.pfx', buf: fora }, { nome: 'd.txt', buf: Buffer.from('x') },
    ], 'x', null);
    expect(r.map((x) => x.status)).toEqual(['SUCESSO', 'DUPLICADO', 'FALHA', 'FALHA']);
  });
});

describe('Custódia (Módulo 3)', () => {
  it('RF-11/RN-06: aprovador não pode ser o custodiante; 2ª alçada só depois da 1ª', async () => {
    const id = await registrarEntrega(ctx(GESTOR), { certificado_id: certA1, pessoa_id: 2, equipamento_id: 3, tipo: 'PERMANENTE' });
    await expect(decidirAlcada(ctx(GESTOR), GESTOR, id, 1, true, 'ok ok')).rejects.toThrow(/RN-06/);
    await expect(decidirAlcada(ctx(DIRETORA), DIRETORA, id, 2, true, 'ok ok')).rejects.toThrow(/2ª alçada/);
    await expect(decidirAlcada(ctx(GESTOR), GESTOR, id, 1, false, '')).rejects.toThrow(/justificativa/);
  });

  it('UAT-05: entrega de token A3 gera termo em PDF numerado com os dados corretos', async () => {
    custA3 = await entregaCompleta(certA3, 6, { midia_id: (await q('select id from cert_midia where numero_serie=$1', ['TK-0001']))[0].id, finalidade: 'Transmissão SPED' });
    const { custodia } = (await detalheCustodia(custA3))!;
    expect(custodia.situacao).toBe('TERMO_PENDENTE');
    expect(custodia.termo_numero).toBeGreaterThan(0);
    const [t] = await q('select * from cert_termo where custodia_id=$1', [custA3]);
    expect(t.texto).toContain('João Custodiante');
    expect(t.texto).toContain('11.222.333/0001-81');
    expect(t.texto).toContain('TK-0001');
    expect(t.envelope_id).toMatch(/^SIM-/);
    expect(existsSync(`${process.env.STORAGE_DIR}/termos/gerados/termo-${t.numero}.pdf`)).toBe(true);
    expect(caixaDev.some((m) => m.para.includes('joao.fiscal@serbom.com.br'))).toBe(true);
  });

  it('UAT-06: antes da assinatura a custódia fica pendente e não pode ser ativada', async () => {
    await expect(tx(ctx(ADMIN), (c) => c.query(`update cert_custodia set situacao='ATIVA' where id=$1`, [custA3]))).rejects.toThrow(/RN-04/);
    expect((await detalheCustodia(custA3))!.custodia.situacao).toBe('TERMO_PENDENTE');
  });

  it('UAT-07: assinatura ativa a custódia e anexa o documento assinado com hash', async () => {
    const [t] = await q('select * from cert_termo where custodia_id=$1', [custA3]);
    const pdf = Buffer.from(await (await PDFDocument.create()).save());
    await processarEventoAssinatura(t.envelope_id, 'ASSINADO', { assinado: pdf, conclusao: pdf });
    const { custodia } = (await detalheCustodia(custA3))!;
    expect(custodia.situacao).toBe('ATIVA');
    expect(custodia.arquivo_assinado).toBeTruthy();
    expect(custodia.hash_sha256).toMatch(/^[0-9a-f]{64}$/);
    expect((await q('select situacao from cert_midia where numero_serie=$1', ['TK-0001']))[0].situacao).toBe('EM_USO');
  });

  it('UAT-08: bloqueia entregar o mesmo token A3 a uma segunda pessoa, apontando a custódia ativa', async () => {
    await expect(registrarEntrega(ctx(GESTOR), { certificado_id: certA3, pessoa_id: 7, tipo: 'PERMANENTE', midia_id: 1 }))
      .rejects.toThrow(new RegExp(`#${custA3}`));
  });

  it('UAT-10: bloqueia desligar colaborador com custódia aberta', async () => {
    await expect(tx(ctx(ADMIN), (c) => c.query(`update zilix_colaborador set situacao='DESLIGADO' where id=6`))).rejects.toThrow(/RN-07/);
  });

  it('RN-15: mudança de departamento gera pendência de revisão, sem transferir', async () => {
    await tx(ctx(ADMIN), (c) => c.query('update zilix_colaborador set departamento_id=6 where id=6'));
    const { custodia } = (await detalheCustodia(custA3))!;
    expect(custodia.revisao_pendente).toBe(true);
    expect(custodia.pessoa_id).toBe(6);
    await tx(ctx(ADMIN), (c) => c.query('update zilix_colaborador set departamento_id=3 where id=6'));
  });

  it('UAT-09: devolução devolve a mídia ao estoque e encerra a custódia com data', async () => {
    await registrarDevolucao(ctx(GESTOR), custA3, { condicao: 'Em perfeito estado', recebedor_id: 1 });
    const { custodia } = (await detalheCustodia(custA3))!;
    expect(custodia.situacao).toBe('DEVOLVIDA');
    expect(custodia.devolucao_efetiva).toBe(hojeSP());
    expect((await q('select situacao from cert_midia where numero_serie=$1', ['TK-0001']))[0].situacao).toBe('ESTOQUE');
    // agora o desligamento é permitido
    await tx(ctx(ADMIN), (c) => c.query(`update zilix_colaborador set situacao='DESLIGADO' where id=6`));
    await tx(ctx(ADMIN), (c) => c.query(`update zilix_colaborador set situacao='ATIVO' where id=6`));
  });

  it('RF-15: transferência gera devolução e nova entrega encadeadas, com novo termo', async () => {
    const c1 = await entregaCompleta(certA3, 7, { midia_id: 1 });
    const [t] = await q('select envelope_id from cert_termo where custodia_id=$1', [c1]);
    await processarEventoAssinatura(t.envelope_id, 'ASSINADO');
    const c2 = await transferir(ctx(GESTOR), c1, { pessoa_id: 6, tipo: 'TEMPORARIA', devolucao_prevista: addDias(hojeSP(), 5) }, 1);
    const d = (await detalheCustodia(c2))!;
    expect(d.custodia.custodia_anterior_id).toBe(c1);
    expect(d.custodia.situacao).toBe('AGUARDANDO_1');
    expect((await detalheCustodia(c1))!.custodia.situacao).toBe('DEVOLVIDA');
  });

  it('DS-07: termo recusado não ativa a custódia', async () => {
    const [c] = await q(`select id from cert_custodia where situacao='AGUARDANDO_1' order by id desc limit 1`);
    await decidirAlcada(ctx(GESTOR), GESTOR, c.id, 1, true, 'ok ok');
    await decidirAlcada(ctx(DIRETORA), DIRETORA, c.id, 2, true, 'ok ok');
    const [t] = await q('select envelope_id from cert_termo where custodia_id=$1', [c.id]);
    await processarEventoAssinatura(t.envelope_id, 'RECUSADO');
    expect((await detalheCustodia(c.id))!.custodia.situacao).toBe('RECUSADA');
  });

  it('RN-05: custódia temporária exige devolução prevista', async () => {
    await expect(registrarEntrega(ctx(GESTOR), { certificado_id: certA1, pessoa_id: 7, equipamento_id: 2, tipo: 'TEMPORARIA' }))
      .rejects.toThrow(/RN-05/);
  });

  it('Suplente formal decide a 2ª alçada e fica registrado como suplente', async () => {
    const id = await registrarEntrega(ctx(GESTOR), { certificado_id: certA1, pessoa_id: 7, equipamento_id: 2, tipo: 'PERMANENTE' });
    await decidirAlcada(ctx(GESTOR), GESTOR, id, 1, true, 'ok ok');
    await decidirAlcada(ctx(SUPLENTE), SUPLENTE, id, 2, true, 'Diretora em férias');
    const [a] = await q('select suplente from cert_aprovacao where custodia_id=$1 and alcada=2', [id]);
    expect(a.suplente).toBe(true);
    await expect(decidirAlcada(ctx(MARIA), MARIA, id, 2, true, 'x x x')).rejects.toThrow();
  });
});

describe('Vencimento e alertas (Módulo 5)', () => {
  it('UAT-11: certificado que vence em 25 dias aparece em laranja e dispara alerta', async () => {
    const id = await criarCertificado(ctx(GESTOR), { empresa_id: 1, tipo: 'A1', titular: 'VENCE LOGO', ac_emissora: 'AC VALID',
      numero_serie: 'VENCE25', validade: addDias(hojeSP(), 25) });
    const [c] = await q('select semaforo, situacao from cert_certificado_v where id=$1', [id]);
    expect(c).toEqual({ semaforo: 'LARANJA', situacao: 'A_VENCER' });
    await rotinaDiaria();
    const al = await q(`select * from cert_alerta where certificado_id=$1 and tipo='VENCIMENTO'`, [id]);
    expect(al).toHaveLength(1);
    expect(al[0].marco).toBe('D-30');
    expect(al[0].situacao).toBe('ENVIADO');
  });

  it('UAT-12: em D-30 o e-mail vai ao custodiante, ao gestor do departamento e ao Gestor de Certificados', async () => {
    const id = await criarCertificado(ctx(GESTOR), { empresa_id: 2, tipo: 'A1', titular: 'D30', ac_emissora: 'AC VALID',
      numero_serie: 'D30SERIE', validade: addDias(hojeSP(), 30) });
    const cu = await entregaCompleta(id, 7, { equipamento_id: 2 });
    const [t] = await q('select envelope_id from cert_termo where custodia_id=$1', [cu]);
    await processarEventoAssinatura(t.envelope_id, 'ASSINADO');
    caixaDev.length = 0;
    await rotinaDiaria();
    const [al] = await q(`select destinatarios, marco from cert_alerta where certificado_id=$1 and tipo='VENCIMENTO'`, [id]);
    expect(al.marco).toBe('D-30');
    expect(al.destinatarios.sort()).toEqual(['gustavo.contabil@serbom.com.br', 'maria.fiscal@serbom.com.br'].sort());
    // Maria é custodiante e também responsável do departamento Fiscal no exemplo; Gustavo é o Gestor de Certificados.
    // Idempotência: rodar de novo não duplica
    await rotinaDiaria();
    expect(await q(`select 1 from cert_alerta where certificado_id=$1 and tipo='VENCIMENTO'`, [id])).toHaveLength(1);
  });

  it('UAT-13: devolução em atraso gera alerta diário a partir de D+1', async () => {
    const id = await criarCertificado(ctx(GESTOR), { empresa_id: 1, tipo: 'A1', titular: 'ATRASO', ac_emissora: 'AC VALID',
      numero_serie: 'ATRASO1', validade: addDias(hojeSP(), 300) });
    const cu = await entregaCompleta(id, 7, { equipamento_id: 2, tipo: 'TEMPORARIA', devolucao_prevista: addDias(hojeSP(), 1) });
    const [t] = await q('select envelope_id from cert_termo where custodia_id=$1', [cu]);
    await processarEventoAssinatura(t.envelope_id, 'ASSINADO');
    await rotinaDiaria(addDias(hojeSP(), 1));   // no dia previsto: sem atraso
    expect((await detalheCustodia(cu))!.custodia.situacao).toBe('ATIVA');
    await rotinaDiaria(addDias(hojeSP(), 2));   // D+1
    await rotinaDiaria(addDias(hojeSP(), 3));   // D+2
    expect((await detalheCustodia(cu))!.custodia.situacao).toBe('EM_ATRASO');
    expect(await q(`select 1 from cert_alerta where custodia_id=$1 and tipo='DEVOLUCAO_ATRASO'`, [cu])).toHaveLength(2);
    await registrarDevolucao(ctx(GESTOR), cu, { recebedor_id: 1 });
    await rotinaDiaria(addDias(hojeSP(), 4));   // cessa após a devolução
    expect(await q(`select 1 from cert_alerta where custodia_id=$1 and tipo='DEVOLUCAO_ATRASO'`, [cu])).toHaveLength(2);
  });

  it('RN-14: mídia extraviada dispara alerta imediato', async () => {
    await tx(ctx(GESTOR), (c) => c.query(`update cert_midia set situacao='EXTRAVIADA' where numero_serie='TK-0001'`));
    expect(await q(`select 1 from cert_alerta where tipo='MIDIA_OCORRENCIA'`)).toHaveLength(1);
    await tx(ctx(GESTOR), (c) => c.query(`update cert_midia set situacao='ESTOQUE' where numero_serie='TK-0001'`));
  });
});

describe('Perfis, auditoria e relatórios', () => {
  it('UAT-14: custodiante enxerga só os certificados sob sua responsabilidade', async () => {
    const todos = await listarCertificados(GESTOR);
    const maria = await listarCertificados(MARIA);
    expect(todos.length).toBeGreaterThan(maria.length);
    for (const c of maria) expect(c.custodiante).toBe('Maria Fiscal');
    expect(await listarCertificados(JOAO)).toHaveLength(0);
  });

  it('UAT-15: auditor lê tudo e não altera nada', async () => {
    expect(pode(AUDITOR.perfis, 'VER_TODOS')).toBe(true);
    expect(pode(AUDITOR.perfis, 'VER_AUDITORIA')).toBe(true);
    for (const a of ['EDITAR_CERTIFICADO', 'CADASTRAR_EMPRESA', 'REGISTRAR_ENTREGA_DEVOLUCAO', 'REVOGAR_CERTIFICADO', 'APROVAR_ALCADA_1'] as const)
      expect(pode(AUDITOR.perfis, a)).toBe(false);
    expect((await listarCertificados(AUDITOR)).length).toBe((await listarCertificados(GESTOR)).length);
  });

  it('UAT-16: alteração registra valor anterior e novo, usuário, data, hora e IP', async () => {
    await editarCertificado(ctx(GESTOR), certA1, { observacoes: 'Instalado no notebook do Fiscal', custo: 210 });
    const [a] = (await trilhaCertificado(certA1)).filter((x) => x.acao === 'ALTERAR');
    expect(a.usuario_id).toBe(2);
    expect(a.ip).toBe('10.0.0.1');
    expect(a.valor_anterior.observacoes).toBeNull();
    expect(a.valor_novo.observacoes).toBe('Instalado no notebook do Fiscal');
    expect(a.ocorrido_em).toBeInstanceOf(Date);
  });

  it('UAT-17: exclusão é apenas lógica e o registro permanece na trilha; o log é imutável', async () => {
    const id = await criarCertificado(ctx(GESTOR), { empresa_id: 1, tipo: 'NUVEM', titular: 'NUVEM', ac_emissora: 'AC',
      numero_serie: 'NUV1', validade: addDias(hojeSP(), 100), provedor_nuvem: 'BirdID' });
    await expect(q('delete from cert_certificado where id=$1', [id])).rejects.toThrow(/RN-13/);
    await excluirCertificado(ctx(GESTOR), id);
    expect(await q('select 1 from cert_certificado_v where id=$1', [id])).toHaveLength(0);
    expect(await q('select 1 from cert_certificado where id=$1', [id])).toHaveLength(1);
    const trilha = await trilhaCertificado(id);
    expect(trilha.map((t) => t.acao)).toContain('EXCLUIR_LOGICO');
    await expect(q('update cert_auditoria set acao=$1', ['X'])).rejects.toThrow(/somente inserção/);
    await expect(q('delete from cert_auditoria')).rejects.toThrow(/somente inserção/);
  });

  it('RN-09/RN-08: revogado não aceita operação; vencido não recebe custódia', async () => {
    const id = await criarCertificado(ctx(GESTOR), { empresa_id: 1, tipo: 'A1', titular: 'REV', ac_emissora: 'AC', numero_serie: 'REV1', validade: addDias(hojeSP(), 100) });
    await revogarCertificado(ctx(GESTOR), id, 'Chave comprometida');
    await expect(registrarEntrega(ctx(GESTOR), { certificado_id: id, pessoa_id: 7, equipamento_id: 2, tipo: 'PERMANENTE' })).rejects.toThrow(/RN-09/);
    await expect(editarCertificado(ctx(GESTOR), id, { observacoes: 'x' })).rejects.toThrow(/RN-09/);
    const venc = await criarCertificado(ctx(GESTOR), { empresa_id: 1, tipo: 'A1', titular: 'VENC', ac_emissora: 'AC', numero_serie: 'VENC1', validade: addDias(hojeSP(), -1) });
    await expect(registrarEntrega(ctx(GESTOR), { certificado_id: venc, pessoa_id: 7, equipamento_id: 2, tipo: 'PERMANENTE' })).rejects.toThrow(/RN-08/);
  });

  it('RF-08/RN-10: renovação marca o anterior como substituído e mantém o histórico', async () => {
    const novo = await criarCertificado(ctx(GESTOR), { empresa_id: 2, tipo: 'A1', titular: 'SERBOM FILIAL VSA', ac_emissora: 'AC CERTISIGN',
      numero_serie: 'A1SERIE02', validade: addDias(hojeSP(), 565), substitui_id: certA1 });
    const [ant] = await q('select situacao from cert_certificado_v where id=$1', [certA1]);
    expect(ant.situacao).toBe('SUBSTITUIDO');
    expect(novo).toBeGreaterThan(certA1);
  });

  it('UAT-18: exporta relatório por unidade em Excel e PDF íntegros, respeitando o filtro', async () => {
    const linhas = await relatorioCertificados({ unidade: 'Anhanguera/VSA' });
    expect(linhas.length).toBeGreaterThan(0);
    for (const l of linhas) expect(l.unidade).toBe('Anhanguera/VSA');
    const xlsx = await exportarExcel('Certificados', 'Unidade: Anhanguera/VSA', COLUNAS_CERT, linhas);
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(xlsx as any);
    expect(wb.worksheets[0].rowCount).toBe(4 + linhas.length);
    expect(String(wb.worksheets[0].getCell('A2').value)).toContain('Anhanguera/VSA');
    const pdf = await exportarPdf('Certificados', 'Unidade: Anhanguera/VSA', COLUNAS_CERT, linhas);
    expect((await PDFDocument.load(pdf)).getPageCount()).toBeGreaterThan(0);
  });

  it('a rotina diária registra a execução (RNF-17)', async () => {
    const [r] = await q('select * from cert_execucao_rotina order by id desc limit 1');
    expect(r.sucesso).toBe(true);
    expect(r.finalizado_em).toBeTruthy();
  });
});

afterAll(async () => { await pool.end(); });
import { afterAll } from 'vitest';
void RegraError;

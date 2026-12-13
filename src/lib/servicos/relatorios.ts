import ExcelJS from 'exceljs';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { q } from '../db';
import { formataCnpj } from '../cnpj';
import { br, NOME_SITUACAO_CERT, NOME_SITUACAO_CUSTODIA } from './util';

/** RF-27: painel. */
export async function painel() {
  const [totais] = await q(`
    select count(*) filter (where situacao not in ('REVOGADO','SUBSTITUIDO'))::int total,
           count(*) filter (where situacao = 'ATIVO')::int ativos,
           count(*) filter (where situacao = 'A_VENCER')::int a_vencer,
           count(*) filter (where situacao = 'VENCIDO')::int vencidos,
           count(*) filter (where situacao = 'REVOGADO')::int revogados,
           count(*) filter (where semaforo='VERMELHO' and situacao not in ('REVOGADO','SUBSTITUIDO'))::int vermelho,
           count(*) filter (where semaforo='LARANJA' and situacao not in ('REVOGADO','SUBSTITUIDO'))::int laranja,
           count(*) filter (where semaforo='AMARELO' and situacao not in ('REVOGADO','SUBSTITUIDO'))::int amarelo,
           count(*) filter (where semaforo='VERDE' and situacao not in ('REVOGADO','SUBSTITUIDO'))::int verde
      from cert_certificado_v`);
  const vencimentos = await q(`
    select c.id, c.titular, c.empresa_razao_social, c.tipo, c.validade, c.dias_para_vencer, c.semaforo,
           (select p.nome from cert_custodia cu join zilix_colaborador p on p.id=cu.pessoa_id
             where cu.certificado_id=c.id and cu.situacao in ('ATIVA','EM_ATRASO') order by cu.id desc limit 1) custodiante
      from cert_certificado_v c
     where c.situacao not in ('REVOGADO','SUBSTITUIDO') and c.validade <= cert_hoje() + 90
     order by c.validade`);
  const atrasadas = await q(`
    select cu.id, cu.devolucao_prevista, p.nome custodiante, c.titular, (cert_hoje() - cu.devolucao_prevista) dias
      from cert_custodia cu join zilix_colaborador p on p.id=cu.pessoa_id join cert_certificado c on c.id=cu.certificado_id
     where cu.situacao='EM_ATRASO' and cu.excluido_em is null order by cu.devolucao_prevista`);
  const termosPendentes = await q(`
    select t.numero, t.gerado_em, t.situacao, cu.id custodia_id, p.nome custodiante, c.titular
      from cert_termo t join cert_custodia cu on cu.id=t.custodia_id join zilix_colaborador p on p.id=cu.pessoa_id
      join cert_certificado c on c.id=cu.certificado_id
     where t.situacao in ('PENDENTE','ENVIADO','VISUALIZADO') and cu.situacao='TERMO_PENDENTE' order by t.gerado_em`);
  const aprovacoes = await q(`select situacao, count(*)::int n from cert_custodia
                               where situacao in ('AGUARDANDO_1','AGUARDANDO_2') and excluido_em is null group by situacao`);
  const revisao = await q(`select count(*)::int n from cert_custodia where revisao_pendente and excluido_em is null
                            and situacao in ('ATIVA','EM_ATRASO','TERMO_PENDENTE')`);
  const [rotina] = await q(`select * from cert_execucao_rotina order by id desc limit 1`);
  return { totais, vencimentos, atrasadas, termosPendentes, aprovacoes, revisao: revisao[0]?.n ?? 0, rotina };
}

export type FiltrosRelatorio = {
  empresa_id?: number | null; unidade?: string | null; departamento_id?: number | null;
  custodiante_id?: number | null; ac?: string | null; tipo?: string | null; situacao?: string | null;
};

/** RF-29: certificados com filtros combináveis. */
export async function relatorioCertificados(f: FiltrosRelatorio) {
  const w: string[] = [`c.situacao not in ('SUBSTITUIDO')`]; const p: any[] = [];
  const add = (sql: string, v: any) => { if (v) { p.push(v); w.push(sql.replace('?', `$${p.length}`)); } };
  add('c.empresa_id = ?', f.empresa_id); add('coalesce(cu.unidade, c.empresa_unidade) = ?', f.unidade);
  add('cu.departamento_id = ?', f.departamento_id); add('cu.pessoa_id = ?', f.custodiante_id);
  add('c.ac_emissora = ?', f.ac); add('c.tipo = ?', f.tipo); add('c.situacao = ?', f.situacao);
  return q(`select c.id, c.empresa_razao_social, c.empresa_cnpj, coalesce(cu.unidade, c.empresa_unidade) unidade, c.tipo, c.titular,
                   c.numero_serie, c.ac_emissora, c.emissao, c.validade, c.situacao, c.semaforo, c.custo,
                   p.nome custodiante, d.nome departamento, eq.patrimonio equipamento, m.numero_serie midia
              from cert_certificado_v c
              left join lateral (select * from cert_custodia x where x.certificado_id=c.id and x.excluido_em is null
                                  and x.situacao in ('ATIVA','EM_ATRASO','TERMO_PENDENTE') order by x.id desc limit 1) cu on true
              left join zilix_colaborador p on p.id=cu.pessoa_id
              left join zilix_departamento d on d.id=cu.departamento_id
              left join zilix_equipamento eq on eq.id=cu.equipamento_id
              left join cert_midia m on m.id=cu.midia_id
             where ${w.join(' and ')}
             order by c.empresa_razao_social, c.validade`, p);
}

/** RF-30: custódias em aberto e devoluções em atraso. */
export async function relatorioCustodias(f: { somenteAtraso?: boolean } & FiltrosRelatorio) {
  const w = [`cu.excluido_em is null`, f.somenteAtraso ? `cu.situacao='EM_ATRASO'`
    : `cu.situacao in ('AGUARDANDO_1','AGUARDANDO_2','TERMO_PENDENTE','ATIVA','EM_ATRASO')`];
  const p: any[] = [];
  const add = (sql: string, v: any) => { if (v) { p.push(v); w.push(sql.replace('?', `$${p.length}`)); } };
  add('c.empresa_id = ?', f.empresa_id); add('cu.unidade = ?', f.unidade); add('cu.departamento_id = ?', f.departamento_id);
  add('cu.pessoa_id = ?', f.custodiante_id);
  return q(`select cu.id, c.empresa_razao_social, c.titular, c.tipo, c.numero_serie, p.nome custodiante, d.nome departamento,
                   cu.unidade, cu.tipo tipo_custodia, cu.data_entrega, cu.devolucao_prevista, cu.situacao,
                   greatest(cert_hoje() - cu.devolucao_prevista, 0) dias_atraso, t.numero termo, t.situacao termo_situacao
              from cert_custodia cu join cert_certificado_v c on c.id=cu.certificado_id
              join zilix_colaborador p on p.id=cu.pessoa_id left join zilix_departamento d on d.id=cu.departamento_id
              left join cert_termo t on t.custodia_id=cu.id
             where ${w.join(' and ')} order by cu.devolucao_prevista nulls last`, p);
}

/** RF-32 (Fase 2, já disponível): vencimentos e custo projetado de renovação por ano. */
export async function calendarioVencimentos(ano: number) {
  return q(`select extract(month from validade)::int mes, count(*)::int quantidade, coalesce(sum(custo),0)::numeric custo,
                   json_agg(json_build_object('id',id,'titular',titular,'validade',validade,'custo',custo) order by validade) itens
              from cert_certificado_v where extract(year from validade) = $1 and situacao not in ('REVOGADO','SUBSTITUIDO')
             group by 1 order by 1`, [ano]);
}

// ---------------------------------------------------------------------
// Exportação Excel e PDF (RF-31), preservando os filtros aplicados
// ---------------------------------------------------------------------
export type Coluna = { chave: string; titulo: string; tipo?: 'data' | 'cnpj' | 'moeda' | 'sitcert' | 'sitcust' };

export const COLUNAS_CERT: Coluna[] = [
  { chave: 'empresa_razao_social', titulo: 'Empresa' }, { chave: 'empresa_cnpj', titulo: 'CNPJ', tipo: 'cnpj' },
  { chave: 'unidade', titulo: 'Unidade' }, { chave: 'tipo', titulo: 'Tipo' }, { chave: 'numero_serie', titulo: 'Nº de série' },
  { chave: 'ac_emissora', titulo: 'AC' }, { chave: 'validade', titulo: 'Validade', tipo: 'data' },
  { chave: 'situacao', titulo: 'Situação', tipo: 'sitcert' }, { chave: 'custodiante', titulo: 'Custodiante' },
  { chave: 'departamento', titulo: 'Departamento' }, { chave: 'equipamento', titulo: 'Equipamento' }, { chave: 'midia', titulo: 'Mídia' },
  { chave: 'custo', titulo: 'Custo (R$)', tipo: 'moeda' },
];
export const COLUNAS_CUST: Coluna[] = [
  { chave: 'id', titulo: 'Custódia' }, { chave: 'empresa_razao_social', titulo: 'Empresa' }, { chave: 'tipo', titulo: 'Tipo' },
  { chave: 'numero_serie', titulo: 'Nº de série' }, { chave: 'custodiante', titulo: 'Custodiante' }, { chave: 'departamento', titulo: 'Departamento' },
  { chave: 'unidade', titulo: 'Unidade' }, { chave: 'data_entrega', titulo: 'Entrega', tipo: 'data' },
  { chave: 'devolucao_prevista', titulo: 'Devolução prevista', tipo: 'data' }, { chave: 'dias_atraso', titulo: 'Dias de atraso' },
  { chave: 'situacao', titulo: 'Situação', tipo: 'sitcust' }, { chave: 'termo', titulo: 'Termo' },
];

function fmt(v: any, t?: Coluna['tipo']): string {
  if (v == null) return '';
  if (t === 'data') return br(v);
  if (t === 'cnpj') return formataCnpj(v);
  if (t === 'moeda') return Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2 });
  if (t === 'sitcert') return NOME_SITUACAO_CERT[v] ?? v;
  if (t === 'sitcust') return NOME_SITUACAO_CUSTODIA[v] ?? v;
  return String(v);
}

export async function exportarExcel(titulo: string, filtros: string, cols: Coluna[], linhas: any[]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(titulo.slice(0, 31));
  ws.addRow([titulo]).font = { bold: true, size: 13 };
  ws.addRow([`Filtros: ${filtros || 'nenhum'} · Gerado em ${br(new Date())}`]);
  ws.addRow([]);
  const cab = ws.addRow(cols.map((c) => c.titulo));
  cab.font = { bold: true };
  cab.eachCell((cell) => { cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8EEF5' } }; });
  for (const l of linhas) ws.addRow(cols.map((c) => (c.tipo === 'moeda' && l[c.chave] != null ? Number(l[c.chave]) : fmt(l[c.chave], c.tipo))));
  cols.forEach((c, i) => { ws.getColumn(i + 1).width = Math.min(40, Math.max(10, c.titulo.length + 4, ...linhas.map((l) => fmt(l[c.chave], c.tipo).length + 2))); });
  ws.views = [{ state: 'frozen', ySplit: 4 }];
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export async function exportarPdf(titulo: string, filtros: string, cols: Coluna[], linhas: any[]): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const W = 842, H = 595, m = 28, size = 7;
  const larg = (W - 2 * m) / cols.length;
  let page = pdf.addPage([W, H]); let y = H - m;
  const corta = (s: string, f = font) => { let t = s; while (t && f.widthOfTextAtSize(t, size) > larg - 4) t = t.slice(0, -1); return t; };
  const cabecalho = () => {
    page.drawText(titulo, { x: m, y, size: 12, font: bold }); y -= 14;
    page.drawText(`Filtros: ${filtros || 'nenhum'} · Gerado em ${br(new Date())} · ${linhas.length} registro(s)`.slice(0, 180),
      { x: m, y, size: 8, font, color: rgb(0.35, 0.35, 0.35) });
    y -= 16;
    cols.forEach((c, i) => page.drawText(corta(c.titulo, bold), { x: m + i * larg, y, size, font: bold }));
    y -= 4; page.drawLine({ start: { x: m, y }, end: { x: W - m, y }, thickness: 0.5 }); y -= 10;
  };
  cabecalho();
  for (const l of linhas) {
    if (y < m + 10) { page = pdf.addPage([W, H]); y = H - m; cabecalho(); }
    cols.forEach((c, i) => page.drawText(corta(fmt(l[c.chave], c.tipo)), { x: m + i * larg, y, size, font }));
    y -= 11;
  }
  return Buffer.from(await pdf.save());
}

// ---------------------------------------------------------------------
// Auditoria (RF-34, RF-35, RNF-12)
// ---------------------------------------------------------------------
export async function consultarAuditoria(f: { usuario_id?: number | null; de?: string | null; ate?: string | null;
  entidade?: string | null; registro_id?: string | null; limite?: number }) {
  const w: string[] = []; const p: any[] = [];
  const add = (sql: string, v: any) => { if (v) { p.push(v); w.push(sql.replace('?', `$${p.length}`)); } };
  add('a.usuario_id = ?', f.usuario_id);
  add(`(a.ocorrido_em at time zone 'America/Sao_Paulo')::date >= ?::date`, f.de);
  add(`(a.ocorrido_em at time zone 'America/Sao_Paulo')::date <= ?::date`, f.ate);
  add('a.entidade = ?', f.entidade); add('a.registro_id = ?', f.registro_id);
  p.push(f.limite ?? 500);
  return q(`select a.*, u.nome usuario from cert_auditoria a left join zilix_colaborador u on u.id=a.usuario_id
             ${w.length ? 'where ' + w.join(' and ') : ''} order by a.id desc limit $${p.length}`, p);
}

/** Trilha completa de um certificado (RF-35): ele, suas custódias, mídias, aprovações e termos. */
export async function trilhaCertificado(id: number) {
  return q(`select a.*, u.nome usuario from cert_auditoria a left join zilix_colaborador u on u.id=a.usuario_id
             where (a.entidade='cert_certificado' and a.registro_id=$2)
                or (a.entidade='cert_custodia' and a.registro_id in (select id::text from cert_custodia where certificado_id=$1))
                or (a.entidade='cert_midia' and a.registro_id in (select id::text from cert_midia where certificado_id=$1))
                or (a.entidade='cert_aprovacao' and (a.valor_novo->>'custodia_id') in (select id::text from cert_custodia where certificado_id=$1))
                or (a.entidade='cert_termo' and (coalesce(a.valor_novo,a.valor_anterior)->>'custodia_id') in (select id::text from cert_custodia where certificado_id=$1))
             order by a.id desc`, [id, String(id)]);
}

/** RNF-12: registra acesso a dados pessoais (quem, quando, para quê). */
export async function registrarAcessoDadosPessoais(usuarioId: number, ip: string | null, entidade: string, registro: string, finalidade: string) {
  await q(`insert into cert_auditoria(usuario_id, ip, entidade, registro_id, acao, finalidade) values($1,$2,$3,$4,'ACESSO_DADO_PESSOAL',$5)`,
    [usuarioId, ip, entidade, registro, finalidade]);
}

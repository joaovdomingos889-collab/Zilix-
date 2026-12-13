/** Termo de responsabilidade (RF-12): texto preenchido e PDF numerado. */
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { PoolClient } from 'pg';
import { formataCnpj, mascaraCpf } from '../cnpj';
import { br, parametro } from './util';

export async function dadosTermo(c: PoolClient, custodiaId: number) {
  const r = await c.query(
    `select cu.*, ce.tipo cert_tipo, ce.numero_serie, ce.ac_emissora, ce.validade, ce.finalidade cert_finalidade,
            e.razao_social empresa, e.cnpj,
            p.nome custodiante, p.cpf, p.matricula, p.email,
            d.nome departamento, eq.patrimonio, eq.hostname, m.tipo midia_tipo, m.numero_serie midia_serie, m.fabricante,
            (select ap.nome from cert_aprovacao a join zilix_colaborador ap on ap.id=a.aprovador_id
              where a.custodia_id=cu.id and a.alcada=1) aprovador1,
            (select ap.nome from cert_aprovacao a join zilix_colaborador ap on ap.id=a.aprovador_id
              where a.custodia_id=cu.id and a.alcada=2) aprovador2
       from cert_custodia cu
       join cert_certificado ce on ce.id = cu.certificado_id
       join cert_empresa e on e.id = ce.empresa_id
       join zilix_colaborador p on p.id = cu.pessoa_id
       left join zilix_departamento d on d.id = cu.departamento_id
       left join zilix_equipamento eq on eq.id = cu.equipamento_id
       left join cert_midia m on m.id = cu.midia_id
      where cu.id = $1`,
    [custodiaId],
  );
  return r.rows[0];
}

export async function montarTexto(c: PoolClient, d: any, numero: number): Promise<string> {
  const modelo: string = await parametro(c, 'termo.texto', '');
  const detalhe = d.cert_tipo === 'A3'
    ? `Mídia: ${d.midia_tipo === 'SMARTCARD' ? 'cartão' : 'token'} ${d.fabricante ?? ''} nº ${d.midia_serie}`
    : d.cert_tipo === 'A1'
      ? `Instalado no equipamento: patrimônio ${d.patrimonio ?? '-'}${d.hostname ? ` (${d.hostname})` : ''}`
      : 'Certificado em nuvem: acesso remoto ao provedor';
  const v: Record<string, string> = {
    numero: String(numero).padStart(5, '0'),
    custodiante: d.custodiante,
    cpf: mascaraCpf(d.cpf, true) || '-',
    matricula: d.matricula ?? '-',
    departamento: d.departamento ?? '-',
    unidade: d.unidade ?? '-',
    empresa: d.empresa,
    cnpj: formataCnpj(d.cnpj),
    tipo: d.cert_tipo,
    numero_serie: d.numero_serie,
    ac: d.ac_emissora,
    validade: br(d.validade),
    detalhe_midia_equipamento: detalhe,
    tipo_custodia: d.tipo === 'TEMPORARIA' ? 'temporária' : 'permanente',
    data_entrega: br(d.data_entrega),
    devolucao_prevista: d.devolucao_prevista ? br(d.devolucao_prevista) : 'não se aplica (permanente)',
    finalidade: d.finalidade ?? d.cert_finalidade ?? '-',
    aprovador1: d.aprovador1 ?? '-',
    aprovador2: d.aprovador2 ?? (d.renovacao ? 'dispensada (renovação)' : '-'),
  };
  return modelo.replace(/\{\{(\w+)\}\}/g, (_, k) => v[k] ?? '');
}

export async function gerarPdf(texto: string, numero: number): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Termo de responsabilidade ${numero}`);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const size = 11, lh = 15, margem = 56, largura = 595 - margem * 2;
  let page = pdf.addPage([595, 842]);
  let y = 842 - margem;
  const quebra = (linha: string, f = font) => {
    const palavras = linha.split(' ');
    const out: string[] = [];
    let atual = '';
    for (const p of palavras) {
      const t = atual ? `${atual} ${p}` : p;
      if (f.widthOfTextAtSize(t, size) > largura && atual) { out.push(atual); atual = p; } else atual = t;
    }
    out.push(atual);
    return out;
  };
  const linhas = texto.split('\n');
  linhas.forEach((paragrafo, i) => {
    const f = i === 0 ? bold : font;
    for (const l of quebra(paragrafo, f)) {
      if (y < margem + 120) { page = pdf.addPage([595, 842]); y = 842 - margem; }
      page.drawText(l, { x: margem, y, size, font: f, color: rgb(0.1, 0.1, 0.1) });
      y -= lh;
    }
    y -= 4;
  });
  y -= 40;
  page.drawLine({ start: { x: margem, y }, end: { x: margem + 260, y }, thickness: 0.8 });
  page.drawText('Assinatura do custodiante', { x: margem, y: y - 14, size: 9, font });
  page.drawText('\\assinatura_custodiante\\', { x: margem + 2, y: y + 4, size: 1, font, color: rgb(1, 1, 1) }); // âncora DocuSign
  page.drawText(`Termo nº ${String(numero).padStart(5, '0')} · gerado pelo Zilix — módulo de Certificados Digitais`,
    { x: margem, y: 30, size: 8, font, color: rgb(0.4, 0.4, 0.4) });
  return Buffer.from(await pdf.save());
}

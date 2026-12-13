import ExcelJS from 'exceljs';
import { Ctx, RegraError, q, tx } from '../db';
import { cnpjValido, soDigitos } from '../cnpj';

export type EmpresaEntrada = {
  razao_social: string;
  nome_fantasia?: string | null;
  cnpj: string;
  tipo: 'MATRIZ' | 'FILIAL';
  matriz_cnpj?: string | null;
  matriz_id?: number | null;
  unidade?: string | null;
  regime_tributario?: string | null;
};

export async function listarEmpresas() {
  return q(`select e.*, m.razao_social matriz_razao, m.cnpj matriz_cnpj,
                   (select count(*) from cert_certificado_v c where c.empresa_id = e.id
                     and c.situacao not in ('REVOGADO','SUBSTITUIDO'))::int certificados
              from cert_empresa e left join cert_empresa m on m.id = e.matriz_id
             where e.excluido_em is null
             order by coalesce(m.razao_social, e.razao_social), e.tipo, e.razao_social`);
}

export function validarEmpresa(e: EmpresaEntrada): string[] {
  const erros: string[] = [];
  if (!e.razao_social?.trim()) erros.push('Razão social obrigatória.');
  if (!cnpjValido(e.cnpj)) erros.push(`CNPJ ${e.cnpj || '(vazio)'} inválido.`);
  if (!['MATRIZ', 'FILIAL'].includes(e.tipo)) erros.push('Tipo deve ser MATRIZ ou FILIAL.');
  if (e.tipo === 'FILIAL' && !e.matriz_id && !e.matriz_cnpj) erros.push('Filial precisa indicar a matriz.');
  return erros;
}

export async function salvarEmpresa(ctx: Ctx, e: EmpresaEntrada, id?: number) {
  const erros = validarEmpresa(e);
  if (erros.length) throw new RegraError(erros.join(' '));
  return tx(ctx, async (c) => {
    let matrizId = e.matriz_id ?? null;
    if (e.tipo === 'FILIAL' && !matrizId && e.matriz_cnpj) {
      const r = await c.query('select id from cert_empresa where cnpj=$1', [soDigitos(e.matriz_cnpj)]);
      if (!r.rowCount) throw new RegraError(`Matriz ${e.matriz_cnpj} não cadastrada.`);
      matrizId = r.rows[0].id;
    }
    if (e.tipo === 'MATRIZ') matrizId = null;
    const vals = [e.razao_social.trim(), e.nome_fantasia ?? null, soDigitos(e.cnpj), e.tipo, matrizId,
                  e.unidade ?? null, e.regime_tributario ?? null];
    if (id) {
      await c.query(`update cert_empresa set razao_social=$1, nome_fantasia=$2, cnpj=$3, tipo=$4, matriz_id=$5,
                     unidade=$6, regime_tributario=$7 where id=$8`, [...vals, id]);
      return id;
    }
    const r = await c.query(`insert into cert_empresa(razao_social,nome_fantasia,cnpj,tipo,matriz_id,unidade,regime_tributario,criado_por)
                             values($1,$2,$3,$4,$5,$6,$7,$8) returning id`, [...vals, ctx.usuarioId]);
    return r.rows[0].id as number;
  });
}

export async function alterarSituacaoEmpresa(ctx: Ctx, id: number, ativa: boolean) {
  return tx(ctx, (c) => c.query('update cert_empresa set ativa=$1 where id=$2', [ativa, id]));
}

// ---------------------------------------------------------------------
// Importação da carga inicial por planilha (RF-03)
// Colunas: razao_social | nome_fantasia | cnpj | tipo | cnpj_matriz | unidade | regime_tributario
// ---------------------------------------------------------------------
export type LinhaImportacao = EmpresaEntrada & { linha: number; erros: string[] };

const ALIAS: Record<string, keyof EmpresaEntrada> = {
  'razao social': 'razao_social', razao_social: 'razao_social', 'razão social': 'razao_social',
  'nome fantasia': 'nome_fantasia', nome_fantasia: 'nome_fantasia',
  cnpj: 'cnpj', tipo: 'tipo',
  'cnpj matriz': 'matriz_cnpj', cnpj_matriz: 'matriz_cnpj', matriz: 'matriz_cnpj',
  unidade: 'unidade',
  'regime tributario': 'regime_tributario', regime_tributario: 'regime_tributario', 'regime tributário': 'regime_tributario',
};

export async function lerPlanilhaEmpresas(buf: Buffer, nome: string): Promise<LinhaImportacao[]> {
  let linhas: string[][] = [];
  if (nome.toLowerCase().endsWith('.csv')) {
    const t = buf.toString('utf8').replace(/^﻿/, '');
    const sep = (t.split('\n')[0].match(/;/g)?.length ?? 0) > (t.split('\n')[0].match(/,/g)?.length ?? 0) ? ';' : ',';
    linhas = t.split(/\r?\n/).filter((l) => l.trim()).map((l) => l.split(sep).map((x) => x.trim().replace(/^"|"$/g, '')));
  } else {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as any);
    const ws = wb.worksheets[0];
    ws.eachRow((row) => {
      const vals = (row.values as any[]).slice(1).map((v) => (v == null ? '' : String(typeof v === 'object' && 'text' in v ? v.text : v).trim()));
      linhas.push(vals);
    });
  }
  if (!linhas.length) return [];
  const cab = linhas[0].map((h) => ALIAS[h.toLowerCase().trim()]);
  const existentes = new Set((await q('select cnpj from cert_empresa')).map((r) => r.cnpj));
  const cnpjsArquivo = new Set<string>();
  const matrizesArquivo = new Set(linhas.slice(1).filter((l) => /matriz/i.test(l[cab.indexOf('tipo')] ?? '')).map((l) => soDigitos(l[cab.indexOf('cnpj')])));

  return linhas.slice(1).map((l, i) => {
    const e: any = {};
    cab.forEach((k, j) => { if (k) e[k] = l[j] || null; });
    e.tipo = String(e.tipo ?? '').toUpperCase().startsWith('F') ? 'FILIAL' : 'MATRIZ';
    e.cnpj = soDigitos(e.cnpj);
    const erros = validarEmpresa(e);
    if (existentes.has(e.cnpj)) erros.push('CNPJ já cadastrado.');
    if (cnpjsArquivo.has(e.cnpj)) erros.push('CNPJ repetido na planilha.');
    cnpjsArquivo.add(e.cnpj);
    if (e.tipo === 'FILIAL' && e.matriz_cnpj) {
      const m = soDigitos(e.matriz_cnpj);
      if (!existentes.has(m) && !matrizesArquivo.has(m)) erros.push('Matriz não encontrada no cadastro nem na planilha.');
    }
    return { ...e, linha: i + 2, erros };
  });
}

/** Confirma a importação: grava só se não houver nenhum erro (pré-visualização antes). */
export async function confirmarImportacaoEmpresas(ctx: Ctx, linhas: LinhaImportacao[]) {
  if (linhas.some((l) => l.erros.length)) throw new RegraError('Corrija os erros da planilha antes de confirmar.');
  const ordenadas = [...linhas].sort((a, b) => (a.tipo === b.tipo ? 0 : a.tipo === 'MATRIZ' ? -1 : 1));
  return tx(ctx, async (c) => {
    for (const e of ordenadas) {
      let matrizId: number | null = null;
      if (e.tipo === 'FILIAL') {
        const r = await c.query('select id from cert_empresa where cnpj=$1', [soDigitos(e.matriz_cnpj)]);
        matrizId = r.rows[0]?.id ?? null;
      }
      await c.query(`insert into cert_empresa(razao_social,nome_fantasia,cnpj,tipo,matriz_id,unidade,regime_tributario,criado_por)
                     values($1,$2,$3,$4,$5,$6,$7,$8)`,
        [e.razao_social, e.nome_fantasia ?? null, e.cnpj, e.tipo, matrizId, e.unidade ?? null, e.regime_tributario ?? null, ctx.usuarioId]);
    }
    return ordenadas.length;
  });
}

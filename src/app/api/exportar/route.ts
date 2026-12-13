/** RF-31 e RF-34: exportação em Excel e PDF preservando os filtros aplicados. */
import { NextRequest, NextResponse } from 'next/server';
import { ipAtual, usuarioAtual } from '@/lib/auth';
import { pode } from '@/lib/perms';
import { q } from '@/lib/db';
import { COLUNAS_CERT, COLUNAS_CUST, Coluna, consultarAuditoria, exportarExcel, exportarPdf, relatorioCertificados, relatorioCustodias,
  registrarAcessoDadosPessoais } from '@/lib/servicos/relatorios';

export async function GET(req: NextRequest) {
  const u = await usuarioAtual();
  if (!u) return new NextResponse('não autenticado', { status: 401 });
  const sp = Object.fromEntries(req.nextUrl.searchParams);
  const rel = sp.rel;
  if (rel === 'auditoria' ? !pode(u.perfis, 'VER_AUDITORIA') : !pode(u.perfis, 'EXPORTAR_RELATORIOS')) return new NextResponse('sem permissão', { status: 403 });
  const f = { empresa_id: sp.empresa ? Number(sp.empresa) : null, unidade: sp.unidade || null, departamento_id: sp.departamento ? Number(sp.departamento) : null,
    custodiante_id: sp.custodiante ? Number(sp.custodiante) : null, ac: sp.ac || null, tipo: sp.tipo || null, situacao: sp.situacao || null };
  // descrição legível dos filtros para o cabeçalho do arquivo
  const desc: string[] = [];
  if (f.empresa_id) desc.push(`Empresa: ${(await q('select razao_social from cert_empresa where id=$1', [f.empresa_id]))[0]?.razao_social}`);
  if (f.unidade) desc.push(`Unidade: ${f.unidade}`);
  if (f.departamento_id) desc.push(`Departamento: ${(await q('select nome from zilix_departamento where id=$1', [f.departamento_id]))[0]?.nome}`);
  if (f.custodiante_id) desc.push(`Custodiante: ${(await q('select nome from zilix_colaborador where id=$1', [f.custodiante_id]))[0]?.nome}`);
  if (f.ac) desc.push(`AC: ${f.ac}`); if (f.situacao) desc.push(`Situação: ${f.situacao}`);
  let titulo: string, cols: Coluna[], linhas: any[];
  if (rel === 'cert') { titulo = 'Certificados'; cols = COLUNAS_CERT; linhas = await relatorioCertificados(f); }
  else if (rel === 'abertas' || rel === 'atraso') { titulo = rel === 'atraso' ? 'Devoluções em atraso' : 'Custódias em aberto'; cols = COLUNAS_CUST; linhas = await relatorioCustodias({ ...f, somenteAtraso: rel === 'atraso' }); }
  else if (rel === 'auditoria') {
    titulo = 'Trilha de auditoria';
    for (const k of ['usuario', 'de', 'ate', 'entidade', 'registro']) if (sp[k]) desc.push(`${k}: ${sp[k]}`);
    linhas = (await consultarAuditoria({ usuario_id: sp.usuario ? Number(sp.usuario) : null, de: sp.de, ate: sp.ate, entidade: sp.entidade, registro_id: sp.registro, limite: 20000 }))
      .map((a) => ({ ...a, quando: a.ocorrido_em.toISOString(), detalhe: JSON.stringify(a.valor_novo ?? a.valor_anterior ?? a.finalidade ?? '').slice(0, 400) }));
    cols = [{ chave: 'quando', titulo: 'Quando (UTC)' }, { chave: 'usuario', titulo: 'Usuário' }, { chave: 'ip', titulo: 'IP' }, { chave: 'entidade', titulo: 'Entidade' },
      { chave: 'registro_id', titulo: 'Registro' }, { chave: 'acao', titulo: 'Ação' }, { chave: 'detalhe', titulo: 'Detalhe' }];
  } else return new NextResponse('relatório desconhecido', { status: 400 });
  await registrarAcessoDadosPessoais(u.id, await ipAtual(), 'relatorio', rel, `Exportação ${sp.formato} — ${desc.join('; ') || 'sem filtros'}`);
  const pdf = sp.formato === 'pdf';
  const buf = pdf ? await exportarPdf(titulo, desc.join(' · '), cols, linhas) : await exportarExcel(titulo, desc.join(' · '), cols, linhas);
  const nome = `${titulo.toLowerCase().replace(/\s+/g, '-').normalize('NFD').replace(/[̀-ͯ]/g, '')}.${pdf ? 'pdf' : 'xlsx'}`;
  return new NextResponse(new Uint8Array(buf), { headers: {
    'content-type': pdf ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'content-disposition': `attachment; filename="${nome}"`, 'cache-control': 'private, no-store' } });
}

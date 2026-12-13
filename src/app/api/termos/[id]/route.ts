/** Download do termo (gerado ou assinado), com verificação de perfil no servidor. */
import { NextRequest, NextResponse } from 'next/server';
import { ipAtual, usuarioAtual } from '@/lib/auth';
import { q } from '@/lib/db';
import { pode } from '@/lib/perms';
import { lerArquivoArmazenado } from '@/lib/servicos/infra';
import { registrarAcessoDadosPessoais } from '@/lib/servicos/relatorios';

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const u = await usuarioAtual();
  if (!u) return new NextResponse('não autenticado', { status: 401 });
  const [t] = await q(`select t.*, cu.pessoa_id from cert_termo t join cert_custodia cu on cu.id=t.custodia_id where t.id=$1`, [(await params).id]);
  if (!t || (!pode(u.perfis, 'VER_TODOS') && t.pessoa_id !== u.id)) return new NextResponse('não encontrado', { status: 404 });
  const assinado = req.nextUrl.searchParams.get('assinado') === '1';
  const chave = assinado ? t.arquivo_assinado : `termos/gerados/termo-${t.numero}.pdf`;
  if (!chave) return new NextResponse('arquivo indisponível', { status: 404 });
  await registrarAcessoDadosPessoais(u.id, await ipAtual(), 'cert_termo', String(t.id), assinado ? 'Download do termo assinado' : 'Download do termo gerado');
  const buf = await lerArquivoArmazenado(chave);
  return new NextResponse(new Uint8Array(buf), { headers: {
    'content-type': 'application/pdf', 'content-disposition': `inline; filename="termo-${t.numero}${assinado ? '-assinado' : ''}.pdf"`,
    'cache-control': 'private, no-store' } });
}

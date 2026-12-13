/** Login de DESENVOLVIMENTO: escolhe um colaborador do stub. Desativado em produção. */
import { NextRequest, NextResponse } from 'next/server';
import { assinar, COOKIE, cookieOpts } from '@/lib/auth';

export async function POST(req: NextRequest) {
  if (process.env.NODE_ENV === 'production' || process.env.AUTH_MODE !== 'dev') return new NextResponse('Não disponível', { status: 404 });
  const form = await req.formData();
  const uid = Number(form.get('uid'));
  const res = NextResponse.redirect(new URL('/', req.url), 303);
  res.cookies.set(COOKIE, assinar({ uid, mfa: true, last: Date.now() }), cookieOpts);
  return res;
}

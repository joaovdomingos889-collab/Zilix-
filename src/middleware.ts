/**
 * Renova a sessão a cada requisição (expira após 30 min de inatividade — RNF-07)
 * e manda para o login quem não estiver autenticado.
 * A autorização por perfil é verificada de novo no servidor em cada página e ação (RNF-03).
 */
import { NextRequest, NextResponse } from 'next/server';

const COOKIE = 'zcert_sessao';
const INATIVIDADE_MS = 30 * 60 * 1000;
const PUBLICAS = ['/login', '/api/auth/', '/api/docusign/webhook', '/_next/', '/favicon'];

function segredo() {
  const s = process.env.SESSION_SECRET;
  return s && s.length >= 32 ? s : 'dev-only-secret-dev-only-secret-dev-only';
}

const b64url = (buf: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function hmac(body: string) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(segredo()), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64url(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body)));
}

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (PUBLICAS.some((p) => pathname.startsWith(p))) return NextResponse.next();
  const token = req.cookies.get(COOKIE)?.value;
  let sessao: { uid: number; mfa: boolean; last: number } | null = null;
  if (token) {
    const [body, mac] = token.split('.');
    if (body && mac && (await hmac(body)) === mac) {
      try {
        const s = JSON.parse(atob(body.replace(/-/g, '+').replace(/_/g, '/')));
        if (Date.now() - s.last <= INATIVIDADE_MS) sessao = s;
      } catch { /* inválida */ }
    }
  }
  if (!sessao) {
    const url = new URL('/login', req.url);
    if (token) url.searchParams.set('erro', 'expirada');
    const res = NextResponse.redirect(url);
    res.cookies.delete(COOKIE);
    return res;
  }
  const novo = { ...sessao, last: Date.now() };
  const body = btoa(JSON.stringify(novo)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const res = NextResponse.next();
  res.cookies.set(COOKIE, `${body}.${await hmac(body)}`, {
    httpOnly: true, sameSite: 'lax', path: '/', secure: process.env.NODE_ENV === 'production',
  });
  return res;
}

export const config = { matcher: ['/((?!_next/static|_next/image).*)'] };

/** Início do login pelo SerId (OpenID Connect, fluxo authorization code + PKCE). RNF-01 */
import { createHash, randomBytes } from 'node:crypto';
import { NextResponse } from 'next/server';

export async function GET() {
  if (process.env.AUTH_MODE === 'dev') return NextResponse.redirect(new URL('/login', process.env.APP_URL ?? 'http://localhost:3000'));
  const disc = await fetch(`${process.env.OIDC_ISSUER}/.well-known/openid-configuration`).then((r) => r.json());
  const state = randomBytes(16).toString('base64url');
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const url = new URL(disc.authorization_endpoint);
  url.search = new URLSearchParams({
    response_type: 'code', client_id: process.env.OIDC_CLIENT_ID!, scope: 'openid email profile',
    redirect_uri: `${process.env.APP_URL}/api/auth/callback`, state, code_challenge: challenge, code_challenge_method: 'S256',
  }).toString();
  const res = NextResponse.redirect(url);
  const opts = { httpOnly: true, secure: true, sameSite: 'lax' as const, path: '/api/auth', maxAge: 600 };
  res.cookies.set('zcert_oidc_state', state, opts);
  res.cookies.set('zcert_oidc_verifier', verifier, opts);
  return res;
}

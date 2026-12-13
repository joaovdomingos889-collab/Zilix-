/** Retorno do SerId: troca o código, identifica o colaborador pelo e-mail e abre a sessão. */
import { NextRequest, NextResponse } from 'next/server';
import { assinar, COOKIE, cookieOpts } from '@/lib/auth';
import { q } from '@/lib/db';

export async function GET(req: NextRequest) {
  const base = process.env.APP_URL!;
  const erro = (m: string) => NextResponse.redirect(new URL(`/login?erro=${encodeURIComponent(m)}`, base));
  const code = req.nextUrl.searchParams.get('code');
  const state = req.nextUrl.searchParams.get('state');
  if (!code || !state || state !== req.cookies.get('zcert_oidc_state')?.value) return erro('Falha na autenticação (state).');
  const disc = await fetch(`${process.env.OIDC_ISSUER}/.well-known/openid-configuration`).then((r) => r.json());
  const tok = await fetch(disc.token_endpoint, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code', code, redirect_uri: `${base}/api/auth/callback`,
      client_id: process.env.OIDC_CLIENT_ID!, client_secret: process.env.OIDC_CLIENT_SECRET!,
      code_verifier: req.cookies.get('zcert_oidc_verifier')?.value ?? '',
    }),
  });
  if (!tok.ok) return erro('Falha na autenticação (token).');
  const t = await tok.json();
  // Os dados do usuário vêm do endpoint userinfo, com o access_token (servidor a servidor, TLS).
  const info = await fetch(disc.userinfo_endpoint, { headers: { authorization: `Bearer ${t.access_token}` } }).then((r) => r.json());
  const idClaims = JSON.parse(Buffer.from(String(t.id_token).split('.')[1] ?? 'e30', 'base64url').toString());
  const amr: string[] = idClaims[process.env.OIDC_MFA_CLAIM ?? 'amr'] ?? [];
  const mfa = Array.isArray(amr) ? amr.some((m) => ['mfa', 'otp', 'hwk', 'swk', 'sms'].includes(m)) : !!amr;
  const [p] = await q(`select id from zilix_colaborador where lower(email)=lower($1) and situacao <> 'DESLIGADO'`, [info.email]);
  if (!p) return erro('Usuário sem cadastro ativo no Zilix.');
  const res = NextResponse.redirect(new URL('/', base));
  res.cookies.set(COOKIE, assinar({ uid: p.id, mfa, last: Date.now() }), cookieOpts);
  res.cookies.delete('zcert_oidc_state'); res.cookies.delete('zcert_oidc_verifier');
  return res;
}

/**
 * Sessão e identidade.
 * Produção: login pelo SSO corporativo SerId via OpenID Connect (RNF-01) — sem senha local.
 * O bloqueio após 5 tentativas (RNF-08) e o segundo fator (RNF-02) são aplicados
 * pelo SerId; aqui o sistema RECUSA sessões de Admin/Gestor sem o segundo fator.
 * Sessão expira após 30 minutos de inatividade (RNF-07).
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { q } from './db';
import { Acao, EXIGE_MFA, Perfil, pode } from './perms';

export const COOKIE = 'zcert_sessao';
export const INATIVIDADE_MS = 30 * 60 * 1000;

type Sessao = { uid: number; mfa: boolean; last: number };

function segredo(): string {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 32) {
    if (process.env.NODE_ENV === 'production') throw new Error('SESSION_SECRET ausente ou curto');
    return 'dev-only-secret-dev-only-secret-dev-only';
  }
  return s;
}

export function assinar(s: Sessao): string {
  const body = Buffer.from(JSON.stringify(s)).toString('base64url');
  const mac = createHmac('sha256', segredo()).update(body).digest('base64url');
  return `${body}.${mac}`;
}

export function verificar(token: string | undefined): Sessao | null {
  if (!token) return null;
  const [body, mac] = token.split('.');
  if (!body || !mac) return null;
  const esperado = createHmac('sha256', segredo()).update(body).digest('base64url');
  const a = Buffer.from(mac), b = Buffer.from(esperado);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const s = JSON.parse(Buffer.from(body, 'base64url').toString()) as Sessao;
    if (Date.now() - s.last > INATIVIDADE_MS) return null;
    return s;
  } catch {
    return null;
  }
}

export const cookieOpts = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
  path: '/',
};

export type Usuario = {
  id: number;
  nome: string;
  email: string;
  departamento_id: number | null;
  perfis: Perfil[];
  mfa: boolean;
};

export async function carregarUsuario(uid: number, mfa: boolean): Promise<Usuario | null> {
  const [p] = await q(
    `select c.id, c.nome, c.email, c.departamento_id, c.situacao,
            coalesce(array_agg(pu.perfil) filter (where pu.perfil is not null), '{}') perfis
       from zilix_colaborador c left join cert_perfil_usuario pu on pu.pessoa_id = c.id and pu.ativo
      where c.id = $1 group by c.id`,
    [uid],
  );
  if (!p || p.situacao === 'DESLIGADO') return null;
  // Todo colaborador ativo pode ver o que está sob sua custódia e solicitar uso.
  const perfis = new Set<Perfil>(p.perfis);
  if (!perfis.has('AUDITOR')) { perfis.add('SOLICITANTE'); perfis.add('CUSTODIANTE'); }
  return { id: p.id, nome: p.nome, email: p.email, departamento_id: p.departamento_id, perfis: [...perfis], mfa };
}

export async function usuarioAtual(): Promise<Usuario | null> {
  const s = verificar((await cookies()).get(COOKIE)?.value);
  if (!s) return null;
  return carregarUsuario(s.uid, s.mfa);
}

export async function ipAtual(): Promise<string | null> {
  const h = await headers();
  const xf = h.get('x-forwarded-for')?.split(',')[0]?.trim();
  const ip = xf || h.get('x-real-ip') || null;
  return ip && /^[0-9a-fA-F:.]+$/.test(ip) ? ip : null;
}

/** Exige usuário autenticado, com 2FA quando o perfil pede, e aviso de privacidade aceito. */
export async function exigirUsuario(opts: { pularPrivacidade?: boolean } = {}): Promise<Usuario> {
  const u = await usuarioAtual();
  if (!u) redirect('/login');
  if (!u.mfa && u.perfis.some((p) => EXIGE_MFA.includes(p))) redirect('/login?erro=mfa');
  if (!opts.pularPrivacidade) {
    const [v] = await q(`select valor #>> '{}' v from cert_parametro where chave='privacidade.versao'`);
    const [a] = await q('select 1 from cert_aceite_privacidade where pessoa_id=$1 and versao=$2', [u.id, v?.v]);
    if (!a) redirect('/privacidade');
  }
  return u;
}

/** Verificação no servidor em toda ação (RNF-03). */
export async function exigir(acao: Acao): Promise<Usuario> {
  const u = await exigirUsuario();
  if (!pode(u.perfis, acao)) redirect(`/minhas?erro=${encodeURIComponent('Seu perfil não tem permissão para esta tela ou ação.')}`);
  return u;
}

export function verificarPermissao(u: Usuario, acao: Acao) {
  if (!pode(u.perfis, acao)) throw new Error('Sem permissão para esta ação.');
}

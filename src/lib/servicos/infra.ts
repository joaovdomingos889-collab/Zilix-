import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, normalize } from 'node:path';
import nodemailer, { type Transporter } from 'nodemailer';
import { PoolClient } from 'pg';
import { q } from '../db';

// ---------------------------------------------------------------------
// Armazenamento privado de termos assinados (DS-05)
// ---------------------------------------------------------------------
const BASE = () => process.env.STORAGE_DIR || join(process.cwd(), 'storage');

export function sha256(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex');
}

export async function salvarArquivo(chave: string, buf: Buffer): Promise<string> {
  const destino = normalize(join(BASE(), chave));
  if (!destino.startsWith(normalize(BASE()))) throw new Error('caminho inválido');
  await mkdir(dirname(destino), { recursive: true });
  await writeFile(destino, buf, { mode: 0o600 });
  return chave;
}

export async function lerArquivoArmazenado(chave: string): Promise<Buffer> {
  const destino = normalize(join(BASE(), chave));
  if (!destino.startsWith(normalize(BASE()))) throw new Error('caminho inválido');
  return readFile(destino);
}

// ---------------------------------------------------------------------
// E-mail corporativo (alertas)
// ---------------------------------------------------------------------
let transporte: Transporter | null = null;
export const caixaDev: { para: string[]; assunto: string; texto: string; em: Date }[] = [];

export async function enviarEmail(para: string[], assunto: string, texto: string) {
  const destinos = [...new Set(para.filter(Boolean))];
  if (!destinos.length) throw new Error('Sem destinatários');
  if (!process.env.SMTP_HOST) {
    caixaDev.push({ para: destinos, assunto, texto, em: new Date() });
    if (process.env.NODE_ENV !== 'test') console.log(`[email-dev] para=${destinos.join(',')} assunto=${assunto}`);
    return;
  }
  transporte ??= nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: Number(process.env.SMTP_PORT) === 465,
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
  });
  await transporte.sendMail({ from: process.env.SMTP_FROM, to: destinos.join(','), subject: assunto, text: texto });
}

export const linkApp = (path: string) => `${process.env.APP_URL ?? 'http://localhost:3000'}${path}`;

// ---------------------------------------------------------------------
// Destinatários por papel (RF-23: configurável por tipo de alerta)
// ---------------------------------------------------------------------
export type Papel = 'CUSTODIANTE' | 'GESTOR_DEPARTAMENTO' | 'GESTOR_CERTIFICADOS' | 'ADMIN' | 'APROVADOR_FINAL';

export async function emailsPorPapel(
  c: PoolClient | null,
  papeis: Papel[],
  ref: { custodiaId?: number | null; certificadoId?: number | null },
): Promise<string[]> {
  const run = (sql: string, p: any[]) => (c ? c.query(sql, p).then((r) => r.rows) : q(sql, p));
  const out: string[] = [];
  const perfil = async (pf: string) =>
    (await run(`select c.email from cert_perfil_usuario p join zilix_colaborador c on c.id = p.pessoa_id
                 where p.perfil = $1 and p.ativo and c.situacao = 'ATIVO'`, [pf])).map((r: any) => r.email);
  // custódias relevantes: a informada ou as abertas do certificado
  const custodias = ref.custodiaId
    ? await run(`select pessoa_id, departamento_id from cert_custodia where id=$1`, [ref.custodiaId])
    : ref.certificadoId
      ? await run(`select pessoa_id, departamento_id from cert_custodia where certificado_id=$1 and excluido_em is null
                    and situacao in ('ATIVA','EM_ATRASO','TERMO_PENDENTE')`, [ref.certificadoId])
      : [];
  for (const p of papeis) {
    if (p === 'CUSTODIANTE') for (const cu of custodias)
      out.push(...(await run('select email from zilix_colaborador where id=$1', [cu.pessoa_id])).map((r: any) => r.email));
    if (p === 'GESTOR_DEPARTAMENTO') for (const cu of custodias)
      out.push(...(await run(`select g.email from zilix_departamento d join zilix_colaborador g on g.id = d.responsavel_id
                               where d.id = $1`, [cu.departamento_id])).map((r: any) => r.email));
    if (p === 'GESTOR_CERTIFICADOS') out.push(...(await perfil('GESTOR')));
    if (p === 'ADMIN') out.push(...(await perfil('ADMIN')));
    if (p === 'APROVADOR_FINAL') out.push(...(await perfil('APROVADOR_FINAL')));
  }
  return [...new Set(out.filter(Boolean))];
}

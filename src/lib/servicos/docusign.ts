/**
 * Integração DocuSign (DS-01 a DS-07).
 *
 * A especificação manda REAPROVEITAR a integração já existente no ImobGest e no Ativa.
 * Este arquivo isola tudo o que depende do DocuSign atrás de uma interface pequena
 * (enviar envelope, baixar documentos, validar webhook). Ao integrar, troque o corpo
 * de `autenticar()` pela função de token já usada no ImobGest/Ativa.
 *
 * DOCUSIGN_MODE=simulado → assinatura simulada numa tela local (desenvolvimento/UAT).
 */
import { createHmac, createSign, randomUUID, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';

export type EnvioTermo = {
  numeroTermo: number;
  pdf: Buffer;
  signatario: { nome: string; email: string };
  campos: Record<string, string>; // DS-01: preenchimento do template oficial
  templateId?: string | null;
  webhookUrl: string;
};

export type EventoAssinatura = 'ENVIADO' | 'VISUALIZADO' | 'ASSINADO' | 'RECUSADO' | 'EXPIRADO';

export const modoSimulado = () => (process.env.DOCUSIGN_MODE ?? 'simulado') === 'simulado';

// ----------------------------- API real ------------------------------
let tokenCache: { token: string; exp: number } | null = null;

async function autenticar(): Promise<string> {
  // JWT Grant — mesma estratégia usada no ImobGest/Ativa (substituir pela função compartilhada).
  if (tokenCache && tokenCache.exp > Date.now() + 60_000) return tokenCache.token;
  const agora = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const authHost = new URL(process.env.DOCUSIGN_ACCESS_TOKEN_URL!).host;
  const payload = Buffer.from(JSON.stringify({
    iss: process.env.DOCUSIGN_INTEGRATION_KEY, sub: process.env.DOCUSIGN_USER_ID,
    aud: authHost, iat: agora, exp: agora + 3600, scope: 'signature impersonation',
  })).toString('base64url');
  const assinatura = createSign('RSA-SHA256').update(`${header}.${payload}`)
    .sign(readFileSync(process.env.DOCUSIGN_PRIVATE_KEY_PATH!), 'base64url');
  const r = await fetch(process.env.DOCUSIGN_ACCESS_TOKEN_URL!, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${header}.${payload}.${assinatura}` }),
  });
  if (!r.ok) throw new Error(`DocuSign auth ${r.status}`);
  const j = await r.json();
  tokenCache = { token: j.access_token, exp: Date.now() + j.expires_in * 1000 };
  return j.access_token;
}

async function api(path: string, init: RequestInit = {}) {
  const token = await autenticar();
  const url = `${process.env.DOCUSIGN_BASE_URL}/v2.1/accounts/${process.env.DOCUSIGN_ACCOUNT_ID}${path}`;
  const r = await fetch(url, { ...init, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...(init.headers ?? {}) } });
  if (!r.ok) throw new Error(`DocuSign ${init.method ?? 'GET'} ${path}: ${r.status} ${await r.text()}`);
  return r;
}

/** Cria e envia o envelope. Devolve o envelopeId (DS-03). */
export async function enviarEnvelope(e: EnvioTermo): Promise<string> {
  if (modoSimulado()) return `SIM-${randomUUID()}`;
  const eventNotification = {
    url: e.webhookUrl, requireAcknowledgment: 'true', includeHMAC: 'true', eventData: { version: 'restv2.1', format: 'json' },
    events: ['envelope-sent', 'envelope-delivered', 'envelope-completed', 'envelope-declined', 'envelope-voided'],
  };
  const textTabs = Object.entries(e.campos).map(([tabLabel, value]) => ({ tabLabel, value, locked: 'true' }));
  const body = e.templateId
    ? { // DS-01: template oficial, campos preenchidos com os dados da custódia
        templateId: e.templateId, status: 'sent', eventNotification,
        emailSubject: `Termo de responsabilidade nº ${e.numeroTermo} — certificado digital`,
        templateRoles: [{ roleName: 'Custodiante', name: e.signatario.nome, email: e.signatario.email, tabs: { textTabs } }],
      }
    : { // sem template eleito: envia o PDF gerado pelo sistema, com âncora de assinatura
        status: 'sent', eventNotification,
        emailSubject: `Termo de responsabilidade nº ${e.numeroTermo} — certificado digital`,
        documents: [{ documentBase64: e.pdf.toString('base64'), name: `Termo ${e.numeroTermo}.pdf`, fileExtension: 'pdf', documentId: '1' }],
        recipients: { signers: [{ email: e.signatario.email, name: e.signatario.nome, recipientId: '1', routingOrder: '1',
          tabs: { signHereTabs: [{ anchorString: '\\assinatura_custodiante\\', anchorUnits: 'pixels', anchorYOffset: '-6' }] } }] },
      };
  const r = await api('/envelopes', { method: 'POST', body: JSON.stringify(body) });
  return (await r.json()).envelopeId;
}

/** DS-05: documento assinado + certificado de conclusão. */
export async function baixarDocumentos(envelopeId: string): Promise<{ assinado: Buffer; conclusao: Buffer }> {
  if (modoSimulado()) throw new Error('modo simulado não baixa do DocuSign');
  const a = await api(`/envelopes/${envelopeId}/documents/combined`, { headers: { accept: 'application/pdf' } });
  const c = await api(`/envelopes/${envelopeId}/documents/certificate`, { headers: { accept: 'application/pdf' } });
  return { assinado: Buffer.from(await a.arrayBuffer()), conclusao: Buffer.from(await c.arrayBuffer()) };
}

/** DS-06: lembrete de assinatura. */
export async function reenviarLembrete(envelopeId: string) {
  if (modoSimulado()) return;
  await api(`/envelopes/${envelopeId}/recipients?resend_envelope=true`, { method: 'PUT', body: JSON.stringify({ signers: [] }) });
}

/** Valida a assinatura HMAC do DocuSign Connect. */
export function webhookValido(corpo: string, cabecalho: string | null): boolean {
  const chave = process.env.DOCUSIGN_WEBHOOK_HMAC_KEY;
  if (!chave || !cabecalho) return false;
  const esperado = createHmac('sha256', chave).update(corpo, 'utf8').digest('base64');
  const a = Buffer.from(cabecalho), b = Buffer.from(esperado);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Converte o evento do DocuSign Connect (JSON v2.1) para o domínio. */
export function interpretarWebhook(j: any): { envelopeId: string; evento: EventoAssinatura } | null {
  const envelopeId = j?.data?.envelopeId ?? j?.envelopeId;
  const mapa: Record<string, EventoAssinatura> = {
    'envelope-sent': 'ENVIADO', 'envelope-delivered': 'VISUALIZADO', 'envelope-completed': 'ASSINADO',
    'envelope-declined': 'RECUSADO', 'envelope-voided': 'EXPIRADO',
  };
  const evento = mapa[j?.event];
  return envelopeId && evento ? { envelopeId, evento } : null;
}

/** DS-04: retorno do DocuSign Connect (enviado, visualizado, assinado, recusado, expirado). */
import { NextRequest, NextResponse } from 'next/server';
import { interpretarWebhook, webhookValido } from '@/lib/servicos/docusign';
import { processarEventoAssinatura } from '@/lib/servicos/custodias';

export async function POST(req: NextRequest) {
  const corpo = await req.text();
  if (!webhookValido(corpo, req.headers.get('x-docusign-signature-1'))) return new NextResponse('assinatura inválida', { status: 401 });
  const ev = interpretarWebhook(JSON.parse(corpo));
  if (!ev) return NextResponse.json({ ignorado: true });
  try {
    const r = await processarEventoAssinatura(ev.envelopeId, ev.evento);
    return NextResponse.json({ ok: true, situacao: r });
  } catch (e: any) {
    console.error('[docusign webhook]', e);
    return new NextResponse('erro', { status: 500 }); // o DocuSign reenvia
  }
}

import { notFound, redirect } from 'next/navigation';
import { exigirUsuario } from '@/lib/auth';
import { q } from '@/lib/db';
import { modoSimulado } from '@/lib/servicos/docusign';
import { processarEventoAssinatura } from '@/lib/servicos/custodias';
import { gerarPdf } from '@/lib/servicos/termo';

export const dynamic = 'force-dynamic';

/** Assinatura SIMULADA (DOCUSIGN_MODE=simulado), para desenvolvimento e UAT sem o DocuSign real. */
async function responder(f: FormData) {
  'use server';
  if (!modoSimulado()) notFound();
  const u = await exigirUsuario();
  const env = String(f.get('envelope'));
  const [t] = await q(`select t.*, cu.pessoa_id from cert_termo t join cert_custodia cu on cu.id=t.custodia_id where envelope_id=$1`, [env]);
  if (!t || t.pessoa_id !== u.id) notFound();
  if (f.get('r') === 'assinar') {
    const pdf = await gerarPdf(`${t.texto}\n\nASSINADO ELETRONICAMENTE (SIMULAÇÃO) em ${new Date().toISOString()}`, t.numero);
    await processarEventoAssinatura(env, 'ASSINADO', { assinado: pdf, conclusao: pdf });
    redirect(`/custodias/${t.custodia_id}?ok=${encodeURIComponent('Termo assinado. A custódia está ativa.')}`);
  }
  await processarEventoAssinatura(env, 'RECUSADO');
  redirect(`/custodias/${t.custodia_id}?ok=${encodeURIComponent('Termo recusado. A custódia não foi ativada.')}`);
}

export default async function Simulado({ params }: { params: Promise<{ envelope: string }> }) {
  if (!modoSimulado()) notFound();
  const u = await exigirUsuario();
  const { envelope } = await params;
  const [t] = await q(`select t.*, cu.pessoa_id from cert_termo t join cert_custodia cu on cu.id=t.custodia_id where envelope_id=$1`, [envelope]);
  if (!t || t.pessoa_id !== u.id) notFound();
  return (
    <div className="card" style={{ maxWidth: 760, margin: '0 auto' }}>
      <div className="aviso-box">Simulação do DocuSign (ambiente de desenvolvimento). Em produção o custodiante assina pelo e-mail do DocuSign.</div>
      <pre style={{ whiteSpace: 'pre-wrap', font: 'inherit' }}>{t.texto}</pre>
      {['ASSINADO', 'RECUSADO'].includes(t.situacao) ? <p className="tag">{t.situacao}</p> : (
        <form action={responder} className="acoes">
          <input type="hidden" name="envelope" value={envelope} />
          <button name="r" value="assinar">Assinar</button>
          <button name="r" value="recusar" className="perigo">Recusar</button>
        </form>
      )}
    </div>
  );
}

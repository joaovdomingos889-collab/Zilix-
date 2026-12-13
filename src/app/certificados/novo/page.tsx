import { exigir } from '@/lib/auth';
import { q } from '@/lib/db';
import { listarACs } from '@/lib/servicos/certificados';
import { criarCertificado, lerArquivoCertificado } from '../../acoes';
import { Flash } from '../../ui';
import FormCertificado from './FormCertificado';

export const dynamic = 'force-dynamic';

export default async function Novo({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  await exigir(sp.substitui_id ? 'REGISTRAR_RENOVACAO' : 'EDITAR_CERTIFICADO');
  const [empresas, pessoas, acs] = await Promise.all([
    q(`select id, razao_social, cnpj from cert_empresa where excluido_em is null and ativa order by razao_social`),
    q(`select id, nome from zilix_colaborador where situacao='ATIVO' order by nome`),
    listarACs(),
  ]);
  const substitui = sp.substitui_id ? (await q('select id, titular, numero_serie, tipo, empresa_id from cert_certificado where id=$1', [sp.substitui_id]))[0] : null;
  const d = { ...sp };
  if (substitui && !d.lido) { d.tipo ||= substitui.tipo; d.empresa_id ||= String(substitui.empresa_id); }
  return (
    <>
      <h1>{substitui ? 'Registrar renovação' : 'Cadastrar certificado'}</h1>
      <p className="sub">{substitui ? <>Novo certificado que substitui <a href={`/certificados/${substitui.id}`}>{substitui.titular} (série {substitui.numero_serie})</a>. O anterior fica no histórico como substituído.</>
        : 'Suba o arquivo para preencher os dados automaticamente, ou preencha à mão (ex.: A3 sem arquivo .cer).'}</p>
      <Flash sp={sp} />
      {!sp.lido && (
        <form action={lerArquivoCertificado} className="card">
          <h2>1. Ler dados do arquivo (opcional)</h2>
          {substitui && <input type="hidden" name="substitui_id" value={substitui.id} />}
          <div className="campos">
            <label>Arquivo .pfx, .p12, .cer ou .crt<input type="file" name="arquivo" accept=".pfx,.p12,.cer,.crt,.pem" /></label>
            <label>Senha do .pfx (usada só para leitura, não é guardada)<input type="password" name="senha" autoComplete="off" /></label>
          </div>
          <p style={{ fontSize: 12.5, color: '#5d6779' }}>O arquivo é lido em memória e descartado: não é gravado no servidor.</p>
          <button>Ler arquivo</button>
        </form>
      )}
      <datalist id="acs">{acs.map((a) => <option key={a} value={a} />)}</datalist>
      <FormCertificado key={JSON.stringify(sp)} acao={criarCertificado} d={d} empresas={empresas} pessoas={pessoas} substitui={substitui} />
    </>
  );
}

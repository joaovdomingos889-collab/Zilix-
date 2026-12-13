import { exigir } from '@/lib/auth';
import { q } from '@/lib/db';
import { importarLote } from '../../acoes';
import { Flash } from '../../ui';

export const dynamic = 'force-dynamic';

/** RF-09: importação em lote a partir de vários arquivos. */
export default async function Importar({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  await exigir('EDITAR_CERTIFICADO');
  const sp = await searchParams;
  const empresas = await q(`select id, razao_social from cert_empresa where excluido_em is null and ativa order by razao_social`);
  const res: any[] | null = sp.resultado ? JSON.parse(sp.resultado) : null;
  return (
    <>
      <h1>Importar certificados em lote</h1>
      <p className="sub">Selecione todos os arquivos de uma pasta de uma vez. A empresa é identificada pelo CNPJ de cada certificado.</p>
      <Flash sp={sp} />
      {res && (
        <div className="card">
          <h2>Resultado: {res.filter((r) => r.status === 'SUCESSO').length} importado(s), {res.filter((r) => r.status === 'DUPLICADO').length} duplicado(s), {res.filter((r) => r.status === 'FALHA').length} falha(s)</h2>
          <table className="tabela"><thead><tr><th>Arquivo</th><th>Resultado</th><th>Detalhe</th></tr></thead><tbody>
            {res.map((r, i) => <tr key={i}><td>{r.arquivo}</td>
              <td><span className={`tag ${r.status === 'SUCESSO' ? 'ok' : r.status === 'DUPLICADO' ? 'aviso' : 'alerta'}`}>{r.status}</span></td>
              <td>{r.mensagem} {r.id && <a href={`/certificados/${r.id}`}>abrir</a>}</td></tr>)}
          </tbody></table>
        </div>
      )}
      <form action={importarLote} className="card">
        <div className="campos">
          <label>Arquivos (.pfx, .p12, .cer)<input type="file" name="arquivos" multiple accept=".pfx,.p12,.cer,.crt,.pem" required /></label>
          <label>Senha dos .pfx (se for a mesma para todos; não é guardada)<input type="password" name="senha" autoComplete="off" /></label>
          <label>Empresa padrão (se o CNPJ não for encontrado)
            <select name="empresa_id"><option value="">Nenhuma — marcar como falha</option>
              {empresas.map((e) => <option key={e.id} value={e.id}>{e.razao_social}</option>)}</select></label>
        </div>
        <p style={{ fontSize: 12.5, color: '#5d6779' }}>Os arquivos são lidos em memória e descartados. Certificados entram como A1; ajuste o tipo depois se precisar.</p>
        <button>Importar</button>
      </form>
    </>
  );
}

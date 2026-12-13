import { redirect } from 'next/navigation';
import { exigir } from '@/lib/auth';
import { formataCnpj } from '@/lib/cnpj';
import { lerPlanilhaEmpresas } from '@/lib/servicos/empresas';
import { confirmarImportacaoEmpresas } from '../../acoes';
import { Flash, msg } from '../../ui';

export const dynamic = 'force-dynamic';

async function preVisualizar(f: FormData) {
  'use server';
  await exigir('CADASTRAR_EMPRESA');
  const a = f.get('planilha') as File;
  let dest: string;
  try {
    if (!a?.size) throw new Error('Escolha a planilha.');
    const linhas = await lerPlanilhaEmpresas(Buffer.from(await a.arrayBuffer()), a.name);
    if (!linhas.length) throw new Error('Planilha vazia.');
    dest = `/empresas/importar?p=${encodeURIComponent(JSON.stringify(linhas))}`;
  } catch (e) { dest = `/empresas/importar?erro=${encodeURIComponent(msg(e))}`; }
  redirect(dest);
}

/** RF-03: importação da carga inicial com pré-visualização e relatório de erros antes de confirmar. */
export default async function Importar({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  await exigir('CADASTRAR_EMPRESA');
  const sp = await searchParams;
  const linhas: any[] | null = sp.p ? JSON.parse(sp.p) : null;
  const erros = linhas?.filter((l) => l.erros.length).length ?? 0;
  return (
    <>
      <h1>Importar empresas</h1>
      <p className="sub">Planilha .xlsx ou .csv com as colunas: razao_social, nome_fantasia, cnpj, tipo (Matriz/Filial), cnpj_matriz, unidade, regime_tributario.</p>
      <Flash sp={sp} />
      <form action={preVisualizar} className="card linha">
        <label>Planilha<input type="file" name="planilha" accept=".xlsx,.csv" required /></label>
        <button>Pré-visualizar</button>
      </form>
      {linhas && (
        <div className="card rolagem">
          <h2>{linhas.length} linha(s) · {erros ? `${erros} com erro — corrija a planilha e envie de novo` : 'nenhum erro'}</h2>
          <table className="tabela"><thead><tr><th>Linha</th><th>Razão social</th><th>CNPJ</th><th>Tipo</th><th>Matriz</th><th>Unidade</th><th>Erros</th></tr></thead><tbody>
            {linhas.map((l) => <tr key={l.linha}><td>{l.linha}</td><td>{l.razao_social}</td><td>{formataCnpj(l.cnpj)}</td><td>{l.tipo}</td>
              <td>{formataCnpj(l.matriz_cnpj)}</td><td>{l.unidade}</td><td>{l.erros.length ? <span className="tag alerta">{l.erros.join(' ')}</span> : <span className="tag ok">ok</span>}</td></tr>)}
          </tbody></table>
          {!erros && <form action={confirmarImportacaoEmpresas} style={{ marginTop: 12 }}>
            <input type="hidden" name="linhas" value={JSON.stringify(linhas)} /><button>Confirmar importação</button></form>}
        </div>
      )}
    </>
  );
}

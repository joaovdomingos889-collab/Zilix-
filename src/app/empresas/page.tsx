import { exigirUsuario } from '@/lib/auth';
import { pode } from '@/lib/perms';
import { formataCnpj } from '@/lib/cnpj';
import { listarEmpresas } from '@/lib/servicos/empresas';
import { salvarEmpresa, situacaoEmpresa } from '../acoes';
import { Flash } from '../ui';
import { notFound } from 'next/navigation';

export const dynamic = 'force-dynamic';

/** RF-01, RF-02: empresas do Grupo, com hierarquia matriz/filial. */
export default async function Empresas({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const u = await exigirUsuario();
  if (!pode(u.perfis, 'VER_TODOS') && !pode(u.perfis, 'CADASTRAR_EMPRESA')) notFound();
  const sp = await searchParams;
  const lista = await listarEmpresas();
  const admin = pode(u.perfis, 'CADASTRAR_EMPRESA');
  const editando = sp.editar ? lista.find((e) => String(e.id) === sp.editar) : null;
  const matrizes = lista.filter((e) => e.tipo === 'MATRIZ');
  return (
    <>
      <div className="acoes" style={{ justifyContent: 'space-between' }}>
        <div><h1>Empresas do Grupo</h1><p className="sub">{lista.length} CNPJ(s) · {lista.filter((e) => e.tipo === 'MATRIZ').length} matriz(es)</p></div>
        {admin && <a className="botao sec" href="/empresas/importar">Importar planilha</a>}
      </div>
      <Flash sp={sp} />
      <div className="card rolagem">
        <table className="tabela cartoes">
          <thead><tr><th>Empresa</th><th>CNPJ</th><th>Tipo</th><th>Unidade</th><th>Regime</th><th>Certificados</th><th></th></tr></thead>
          <tbody>
            {lista.length === 0 && <tr><td colSpan={7} className="vazio">Nenhuma empresa. Importe a planilha com os CNPJs do Grupo.</td></tr>}
            {lista.map((e) => (
              <tr key={e.id} style={{ opacity: e.ativa ? 1 : 0.55 }}>
                <td data-r="Empresa" style={{ paddingLeft: e.tipo === 'FILIAL' ? 26 : 8 }}>{e.tipo === 'FILIAL' && '↳ '}<strong>{e.razao_social}</strong>{e.nome_fantasia && <><br /><small>{e.nome_fantasia}</small></>}</td>
                <td data-r="CNPJ">{formataCnpj(e.cnpj)}</td>
                <td data-r="Tipo">{e.tipo === 'MATRIZ' ? 'Matriz' : 'Filial'}</td>
                <td data-r="Unidade">{e.unidade ?? '—'}</td>
                <td data-r="Regime">{e.regime_tributario ?? '—'}</td>
                <td data-r="Certificados"><a href={`/certificados?empresa=${e.id}`}>{e.certificados}</a></td>
                <td>{admin && <div className="acoes"><a href={`/empresas?editar=${e.id}`}>editar</a>
                  <form action={situacaoEmpresa}><input type="hidden" name="id" value={e.id} /><input type="hidden" name="ativa" value={e.ativa ? '0' : '1'} />
                    <button className="sec" style={{ padding: '2px 8px' }}>{e.ativa ? 'inativar' : 'reativar'}</button></form></div>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {admin && (
        <form key={sp.editar ?? "nova"} action={salvarEmpresa} className="card">
          <h2>{editando ? `Editar ${editando.razao_social}` : 'Cadastrar empresa'}</h2>
          {editando && <input type="hidden" name="id" value={editando.id} />}
          <div className="campos">
            <label>Razão social<input name="razao_social" required defaultValue={editando?.razao_social} /></label>
            <label>Nome fantasia<input name="nome_fantasia" defaultValue={editando?.nome_fantasia ?? ''} /></label>
            <label>CNPJ<input name="cnpj" required defaultValue={editando ? formataCnpj(editando.cnpj) : ''} inputMode="numeric" /></label>
            <label>Tipo<select name="tipo" defaultValue={editando?.tipo ?? 'MATRIZ'}><option value="MATRIZ">Matriz</option><option value="FILIAL">Filial</option></select></label>
            <label>Matriz (se filial)<select name="matriz_id" defaultValue={editando?.matriz_id ?? ''}><option value="">—</option>
              {matrizes.map((m) => <option key={m.id} value={m.id}>{m.razao_social}</option>)}</select></label>
            <label>Unidade operacional<select name="unidade" defaultValue={editando?.unidade ?? ''}><option value="">—</option><option>Ceagesp</option><option>Anhanguera/VSA</option><option>Outra</option></select></label>
            <label>Regime tributário<select name="regime_tributario" defaultValue={editando?.regime_tributario ?? ''}><option value="">—</option>
              <option>Lucro Real</option><option>Lucro Presumido</option><option>Simples Nacional</option></select></label>
          </div>
          <div className="acoes" style={{ marginTop: 10 }}><button>Salvar</button>{editando && <a href="/empresas">Cancelar</a>}</div>
        </form>
      )}
    </>
  );
}

import { exigir } from '@/lib/auth';
import { q } from '@/lib/db';
import { consultarAuditoria } from '@/lib/servicos/relatorios';
import { Data } from '../ui';

export const dynamic = 'force-dynamic';

/** RF-34: consulta da trilha por usuário, período, entidade e registro. */
export default async function Auditoria({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  await exigir('VER_AUDITORIA');
  const sp = await searchParams;
  const usuarios = await q(`select distinct u.id, u.nome from cert_auditoria a join zilix_colaborador u on u.id=a.usuario_id order by 2`);
  const linhas = await consultarAuditoria({ usuario_id: sp.usuario ? Number(sp.usuario) : null, de: sp.de, ate: sp.ate, entidade: sp.entidade, registro_id: sp.registro });
  const qs = new URLSearchParams(Object.entries(sp).filter(([, v]) => v) as any);
  const ENT = ['cert_certificado', 'cert_custodia', 'cert_aprovacao', 'cert_termo', 'cert_midia', 'cert_empresa', 'cert_parametro', 'cert_perfil_usuario', 'relatorio'];
  return (
    <>
      <h1>Auditoria</h1>
      <p className="sub">Registro imutável de toda operação e de todo acesso a dados pessoais. Somente leitura.</p>
      <form className="card linha" method="get">
        <label>Usuário<select name="usuario" defaultValue={sp.usuario ?? ''}><option value="">Todos</option>{usuarios.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}</select></label>
        <label>De<input type="date" name="de" defaultValue={sp.de} /></label>
        <label>Até<input type="date" name="ate" defaultValue={sp.ate} /></label>
        <label>Entidade<select name="entidade" defaultValue={sp.entidade ?? ''}><option value="">Todas</option>{ENT.map((e) => <option key={e} value={e}>{e.replace('cert_', '')}</option>)}</select></label>
        <label>Registro nº<input name="registro" defaultValue={sp.registro} style={{ width: 90 }} /></label>
        <button>Filtrar</button>
        <a className="botao sec" href={`/api/exportar?${qs}&rel=auditoria&formato=xlsx`}>Excel</a>
        <a className="botao sec" href={`/api/exportar?${qs}&rel=auditoria&formato=pdf`}>PDF</a>
      </form>
      <div className="card rolagem">
        <table className="tabela">
          <thead><tr><th>Quando</th><th>Usuário</th><th>IP</th><th>Ação</th><th>Entidade</th><th>Antes / depois</th></tr></thead>
          <tbody>
            {linhas.length === 0 && <tr><td colSpan={6} className="vazio">Nenhum registro.</td></tr>}
            {linhas.map((a) => (
              <tr key={a.id}>
                <td><Data d={a.ocorrido_em} /></td><td>{a.usuario ?? 'sistema'}</td><td>{a.ip ?? ''}</td>
                <td>{a.acao}{a.finalidade && <><br /><small>{a.finalidade}</small></>}</td>
                <td>{a.entidade.replace('cert_', '')} #{a.registro_id}</td>
                <td>{(a.valor_anterior || a.valor_novo) && <details><summary>ver</summary><pre className="json">{JSON.stringify({ antes: a.valor_anterior, depois: a.valor_novo }, null, 1)}</pre></details>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {linhas.length === 500 && <p className="vazio">Mostrando os 500 mais recentes. Refine os filtros ou exporte.</p>}
      </div>
    </>
  );
}

import { exigir } from '@/lib/auth';
import { listarCustodias } from '@/lib/servicos/custodias';
import { NOME_SITUACAO_CUSTODIA } from '@/lib/servicos/util';
import { Data, Flash, Semaforo, SitCustodia } from '../ui';

export const dynamic = 'force-dynamic';

export default async function Custodias({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  await exigir('VER_TODOS');
  const sp = await searchParams;
  let lista = await listarCustodias({ situacao: sp.situacao || null, abertas: !sp.situacao });
  if (sp.revisao) lista = lista.filter((c) => c.revisao_pendente);
  return (
    <>
      <h1>Custódias</h1>
      <p className="sub">{sp.situacao ? NOME_SITUACAO_CUSTODIA[sp.situacao] ?? 'Pendentes de aprovação' : 'Em aberto'} · {lista.length} registro(s)</p>
      <Flash sp={sp} />
      <form className="card linha" method="get">
        <label>Situação<select name="situacao" defaultValue={sp.situacao ?? ''}>
          <option value="">Em aberto</option><option value="PENDENTES">Pendentes de aprovação</option>
          {Object.entries(NOME_SITUACAO_CUSTODIA).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <button>Filtrar</button>
        <span style={{ marginLeft: 'auto', color: '#5d6779', fontSize: 12.5 }}>Para registrar uma entrega, abra o certificado.</span>
      </form>
      <div className="card rolagem">
        <table className="tabela cartoes">
          <thead><tr><th>#</th><th>Certificado</th><th>Custodiante</th><th>Onde</th><th>Entrega</th><th>Devolução prevista</th><th>Termo</th><th>Situação</th></tr></thead>
          <tbody>
            {lista.length === 0 && <tr><td colSpan={8} className="vazio">Nada aqui.</td></tr>}
            {lista.map((c) => (
              <tr key={c.id}>
                <td data-r="#"><a href={`/custodias/${c.id}`}>{c.id}</a></td>
                <td data-r="Certificado"><a href={`/certificados/${c.certificado_id}`}>{c.titular}</a><br /><Semaforo cor={c.semaforo} situacao={c.cert_situacao} /></td>
                <td data-r="Custodiante">{c.custodiante}<br /><small>{c.departamento}</small>{c.revisao_pendente && <><br /><span className="tag aviso">revisar: mudou de depto.</span></>}</td>
                <td data-r="Onde">{c.patrimonio ?? c.midia_serie ?? '—'}</td>
                <td data-r="Entrega"><Data d={c.data_entrega} /></td>
                <td data-r="Devolução prevista">{c.devolucao_prevista ? <Data d={c.devolucao_prevista} /> : 'permanente'}</td>
                <td data-r="Termo">{c.termo_numero ? `nº ${c.termo_numero} · ${c.termo_situacao}` : '—'}</td>
                <td data-r="Situação"><SitCustodia s={c.situacao} atrasada={c.atrasada} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

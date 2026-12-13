import { exigir } from '@/lib/auth';
import { q } from '@/lib/db';
import { salvarFeriado, salvarParametro } from '../acoes';
import { Data, Flash } from '../ui';

export const dynamic = 'force-dynamic';

/** RF-26: marcos de alerta, destinatários e texto do termo, sem alterar código. */
export default async function Parametros({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  await exigir('EDITAR_PARAMETROS');
  const sp = await searchParams;
  const params = await q('select * from cert_parametro order by chave');
  const feriados = await q(`select * from cert_feriado where data >= cert_hoje() - 30 order by data`);
  const execs = await q('select * from cert_execucao_rotina order by id desc limit 10');
  return (
    <>
      <h1>Parâmetros</h1>
      <p className="sub">Destinatários possíveis: CUSTODIANTE, GESTOR_DEPARTAMENTO, GESTOR_CERTIFICADOS, ADMIN, APROVADOR_FINAL.</p>
      <Flash sp={sp} />
      {params.map((p) => (
        <form key={p.chave} action={salvarParametro} className="card">
          <input type="hidden" name="chave" value={p.chave} />
          <label>{p.descricao} <small style={{ fontWeight: 400 }}>({p.chave})</small>
            {p.chave === 'termo.texto'
              ? <textarea name="valor" defaultValue={p.valor} style={{ minHeight: 260 }} />
              : <input name="valor" defaultValue={typeof p.valor === 'string' ? p.valor : JSON.stringify(p.valor)} />}
          </label>
          <button className="sec" style={{ marginTop: 8 }}>Salvar</button>
        </form>
      ))}
      <div className="grid g2">
        <div className="card">
          <h2>Feriados (contagem de dias úteis)</h2>
          <ul>{feriados.map((f) => <li key={f.data}><Data d={f.data} /> — {f.descricao}</li>)}</ul>
          <form action={salvarFeriado} className="linha"><input type="date" name="data" required /><input name="descricao" placeholder="Descrição" required /><button className="sec">Adicionar</button></form>
        </div>
        <div className="card">
          <h2>Execuções da rotina diária</h2>
          <table className="tabela"><tbody>{execs.map((e) => <tr key={e.id}><td><Data d={e.iniciado_em} /></td>
            <td>{e.sucesso ? <span className="tag ok">ok</span> : <span className="tag alerta">falha</span>}</td><td><small>{JSON.stringify(e.detalhes)}</small></td></tr>)}</tbody></table>
        </div>
      </div>
    </>
  );
}

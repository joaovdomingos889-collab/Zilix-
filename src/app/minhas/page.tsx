import { exigirUsuario } from '@/lib/auth';
import { historicoPessoa } from '@/lib/servicos/custodias';
import { modoSimulado } from '@/lib/servicos/docusign';
import { Data, Flash, Semaforo, SitCustodia } from '../ui';

export const dynamic = 'force-dynamic';

/** Visão do custodiante: o que está sob sua responsabilidade e termos a assinar. */
export default async function Minhas({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const u = await exigirUsuario();
  const sp = await searchParams;
  const todas = await historicoPessoa(u.id);
  const abertas = todas.filter((c) => ['AGUARDANDO_1', 'AGUARDANDO_2', 'TERMO_PENDENTE', 'ATIVA', 'EM_ATRASO'].includes(c.situacao));
  const assinar = abertas.filter((c) => c.situacao === 'TERMO_PENDENTE');
  return (
    <>
      <h1>Minhas custódias</h1>
      <p className="sub">Certificados sob sua responsabilidade</p>
      <Flash sp={sp} />
      {assinar.length > 0 && (
        <div className="card" style={{ borderColor: '#f3dd94', background: '#fffdf4' }}>
          <h2>Termos para assinar</h2>
          {assinar.map((c) => (
            <div key={c.id} className="acoes" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
              <span>Termo nº {c.termo_numero} — {c.titular}</span>
              {modoSimulado() && c.envelope_id ? <a className="botao" href={`/docusign-simulado/${c.envelope_id}`}>Assinar</a>
                : <small>Enviado ao seu e-mail pelo DocuSign ({c.custodiante_email}).</small>}
            </div>
          ))}
        </div>
      )}
      <div className="card rolagem">
        <h2>Sob sua custódia</h2>
        <table className="tabela cartoes">
          <thead><tr><th>Certificado</th><th>Validade</th><th>Onde</th><th>Devolução prevista</th><th>Situação</th></tr></thead>
          <tbody>
            {abertas.length === 0 && <tr><td colSpan={5} className="vazio">Nenhum certificado sob sua custódia.</td></tr>}
            {abertas.map((c) => (
              <tr key={c.id}>
                <td data-r="Certificado"><a href={`/custodias/${c.id}`}>{c.titular}</a><br /><small>{c.empresa_razao_social}</small></td>
                <td data-r="Validade"><Semaforo cor={c.semaforo} situacao={c.cert_situacao} /><br /><small><Data d={c.validade} /></small></td>
                <td data-r="Onde">{c.patrimonio ?? c.midia_serie ?? '—'}</td>
                <td data-r="Devolução prevista">{c.devolucao_prevista ? <Data d={c.devolucao_prevista} /> : 'permanente'}</td>
                <td data-r="Situação"><SitCustodia s={c.situacao} atrasada={c.atrasada} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {todas.length > abertas.length && (
        <div className="card">
          <h2>Histórico</h2>
          <ul className="linha-tempo">{todas.filter((c) => !abertas.includes(c)).map((c) => (
            <li key={c.id}><a href={`/custodias/${c.id}`}>{c.titular}</a> · <Data d={c.data_entrega} /> a <Data d={c.devolucao_efetiva} /> · <SitCustodia s={c.situacao} /></li>))}</ul>
        </div>
      )}
    </>
  );
}

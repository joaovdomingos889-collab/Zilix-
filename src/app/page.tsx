import { redirect } from 'next/navigation';
import { exigirUsuario } from '@/lib/auth';
import { pode } from '@/lib/perms';
import { painel } from '@/lib/servicos/relatorios';
import { Data, Semaforo } from './ui';

export const dynamic = 'force-dynamic';

/** RF-27 / RF-28: painel com semáforo. */
export default async function Painel() {
  const u = await exigirUsuario();
  if (!pode(u.perfis, 'VER_TODOS')) redirect('/minhas');
  const p = await painel();
  const t = p.totais;
  const ap1 = p.aprovacoes.find((a) => a.situacao === 'AGUARDANDO_1')?.n ?? 0;
  const ap2 = p.aprovacoes.find((a) => a.situacao === 'AGUARDANDO_2')?.n ?? 0;
  return (
    <>
      <h1>Painel de certificados</h1>
      <p className="sub">{t.total} certificado(s) vigentes · situação calculada pela data de validade</p>
      {p.rotina && !p.rotina.sucesso && (
        <div className="flash erro">A última execução da rotina diária de alertas falhou. Verifique o log de execução.</div>
      )}
      {!p.rotina && <div className="aviso-box">A rotina diária de alertas ainda não rodou neste ambiente.</div>}
      <div className="grid g4" style={{ marginBottom: 18 }}>
        <a className="kpi vermelho" href="/certificados?situacao=VENCIDO"><div className="n">{t.vermelho}</div><div className="l">Vencidos</div></a>
        <a className="kpi laranja" href="/certificados?sem=LARANJA"><div className="n">{t.laranja}</div><div className="l">Vencem em até 30 dias</div></a>
        <a className="kpi amarelo" href="/certificados?sem=AMARELO"><div className="n">{t.amarelo}</div><div className="l">Vencem em até 90 dias</div></a>
        <a className="kpi verde" href="/certificados?sem=VERDE"><div className="n">{t.verde}</div><div className="l">Em dia (mais de 90 dias)</div></a>
        <a className="kpi" href="/custodias?situacao=EM_ATRASO"><div className="n">{p.atrasadas.length}</div><div className="l">Custódias em atraso</div></a>
        <a className="kpi" href="/custodias?situacao=TERMO_PENDENTE"><div className="n">{p.termosPendentes.length}</div><div className="l">Termos pendentes</div></a>
        <a className="kpi" href="/custodias?situacao=PENDENTES"><div className="n">{ap1 + ap2}</div><div className="l">Aprovações pendentes ({ap1} na 1ª · {ap2} na 2ª)</div></a>
        <a className="kpi" href="/custodias?revisao=1"><div className="n">{p.revisao}</div><div className="l">Custódias para revisar (mudança de depto.)</div></a>
      </div>

      <div className="card">
        <h2>Vencimentos nos próximos 90 dias</h2>
        <div className="rolagem">
          <table className="tabela cartoes">
            <thead><tr><th>Situação</th><th>Certificado</th><th>Empresa</th><th>Tipo</th><th>Validade</th><th>Custodiante</th></tr></thead>
            <tbody>
              {p.vencimentos.length === 0 && <tr><td colSpan={6} className="vazio">Nenhum certificado vence nos próximos 90 dias.</td></tr>}
              {p.vencimentos.map((c) => (
                <tr key={c.id}>
                  <td data-r="Situação"><Semaforo cor={c.semaforo} dias={c.dias_para_vencer} /></td>
                  <td data-r="Certificado"><a href={`/certificados/${c.id}`}>{c.titular}</a></td>
                  <td data-r="Empresa">{c.empresa_razao_social}</td>
                  <td data-r="Tipo">{c.tipo}</td>
                  <td data-r="Validade"><Data d={c.validade} /></td>
                  <td data-r="Custodiante">{c.custodiante ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="grid g2">
        <div className="card">
          <h2>Devoluções em atraso</h2>
          {p.atrasadas.length === 0 ? <p className="vazio">Nenhuma.</p> : (
            <table className="tabela"><tbody>
              {p.atrasadas.map((a) => (
                <tr key={a.id}><td><a href={`/custodias/${a.id}`}>{a.titular}</a><br /><small>{a.custodiante}</small></td>
                  <td style={{ textAlign: 'right' }}><span className="tag alerta">{a.dias} dia(s)</span><br /><small>previsto <Data d={a.devolucao_prevista} /></small></td></tr>
              ))}
            </tbody></table>
          )}
        </div>
        <div className="card">
          <h2>Termos aguardando assinatura</h2>
          {p.termosPendentes.length === 0 ? <p className="vazio">Nenhum.</p> : (
            <table className="tabela"><tbody>
              {p.termosPendentes.map((t) => (
                <tr key={t.numero}><td><a href={`/custodias/${t.custodia_id}`}>Termo nº {t.numero}</a> · {t.titular}<br /><small>{t.custodiante}</small></td>
                  <td style={{ textAlign: 'right' }}><small>gerado em <Data d={t.gerado_em} /></small></td></tr>
              ))}
            </tbody></table>
          )}
        </div>
      </div>
    </>
  );
}

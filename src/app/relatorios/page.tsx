import { exigir } from '@/lib/auth';
import { q } from '@/lib/db';
import { listarACs } from '@/lib/servicos/certificados';
import { calendarioVencimentos, COLUNAS_CERT, COLUNAS_CUST, relatorioCertificados, relatorioCustodias } from '@/lib/servicos/relatorios';
import { NOME_SITUACAO_CERT, NOME_SITUACAO_CUSTODIA, br } from '@/lib/servicos/util';
import { formataCnpj } from '@/lib/cnpj';
import { Flash } from '../ui';

export const dynamic = 'force-dynamic';
const MESES = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

/** RF-29 a RF-32. */
export default async function Relatorios({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  await exigir('EXPORTAR_RELATORIOS');
  const sp = await searchParams;
  const rel = sp.rel ?? 'cert';
  const f = { empresa_id: sp.empresa ? Number(sp.empresa) : null, unidade: sp.unidade || null, departamento_id: sp.departamento ? Number(sp.departamento) : null,
    custodiante_id: sp.custodiante ? Number(sp.custodiante) : null, ac: sp.ac || null, tipo: sp.tipo || null, situacao: sp.situacao || null };
  const [empresas, deps, pessoas, acs] = await Promise.all([
    q('select id, razao_social from cert_empresa where excluido_em is null order by 2'), q('select id, nome from zilix_departamento order by 2'),
    q(`select distinct p.id, p.nome from cert_custodia c join zilix_colaborador p on p.id=c.pessoa_id order by 2`), listarACs()]);
  const ano = Number(sp.ano ?? new Date().getFullYear() + 1);
  const linhas = rel === 'cert' ? await relatorioCertificados(f) : rel === 'cal' ? [] : await relatorioCustodias({ ...f, somenteAtraso: rel === 'atraso' });
  const cal = rel === 'cal' ? await calendarioVencimentos(ano) : [];
  const qs = new URLSearchParams(Object.entries(sp).filter(([k, v]) => v && !['ok', 'erro'].includes(k)) as any);
  const cols = rel === 'cert' ? COLUNAS_CERT : COLUNAS_CUST;
  const fmt = (v: any, t?: string) => v == null ? '' : t === 'data' ? br(v) : t === 'cnpj' ? formataCnpj(v) : t === 'sitcert' ? NOME_SITUACAO_CERT[v]
    : t === 'sitcust' ? NOME_SITUACAO_CUSTODIA[v] : t === 'moeda' ? Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2 }) : String(v);
  return (
    <>
      <h1>Relatórios</h1>
      <Flash sp={sp} />
      <div className="acoes" style={{ marginBottom: 14 }}>
        {[['cert', 'Certificados'], ['abertas', 'Custódias em aberto'], ['atraso', 'Devoluções em atraso'], ['cal', 'Calendário e custo de renovação']].map(([k, v]) =>
          <a key={k} className={`botao ${rel === k ? '' : 'sec'}`} href={`/relatorios?rel=${k}`}>{v}</a>)}
      </div>
      {rel !== 'cal' ? (
        <>
          <form className="card linha" method="get">
            <input type="hidden" name="rel" value={rel} />
            <label>Empresa<select name="empresa" defaultValue={sp.empresa ?? ''}><option value="">Todas</option>{empresas.map((e) => <option key={e.id} value={e.id}>{e.razao_social}</option>)}</select></label>
            <label>Unidade<select name="unidade" defaultValue={sp.unidade ?? ''}><option value="">Todas</option><option>Ceagesp</option><option>Anhanguera/VSA</option><option>Outra</option></select></label>
            <label>Departamento<select name="departamento" defaultValue={sp.departamento ?? ''}><option value="">Todos</option>{deps.map((d) => <option key={d.id} value={d.id}>{d.nome}</option>)}</select></label>
            <label>Custodiante<select name="custodiante" defaultValue={sp.custodiante ?? ''}><option value="">Todos</option>{pessoas.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}</select></label>
            {rel === 'cert' && <label>AC<select name="ac" defaultValue={sp.ac ?? ''}><option value="">Todas</option>{acs.map((a) => <option key={a}>{a}</option>)}</select></label>}
            {rel === 'cert' && <label>Situação<select name="situacao" defaultValue={sp.situacao ?? ''}><option value="">Todas</option>{Object.entries(NOME_SITUACAO_CERT).filter(([k]) => k !== 'SUBSTITUIDO').map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>}
            <button>Aplicar</button>
          </form>
          <div className="card rolagem">
            <div className="acoes" style={{ justifyContent: 'space-between', marginBottom: 10 }}>
              <h2 style={{ margin: 0 }}>{linhas.length} registro(s)</h2>
              <div className="acoes"><a className="botao sec" href={`/api/exportar?${qs}&rel=${rel}&formato=xlsx`}>Exportar Excel</a>
                <a className="botao sec" href={`/api/exportar?${qs}&rel=${rel}&formato=pdf`}>Exportar PDF</a></div>
            </div>
            <table className="tabela"><thead><tr>{cols.map((c) => <th key={c.chave}>{c.titulo}</th>)}</tr></thead><tbody>
              {linhas.map((l, i) => <tr key={i}>{cols.map((c) => <td key={c.chave}>{fmt(l[c.chave], c.tipo)}</td>)}</tr>)}
            </tbody></table>
          </div>
        </>
      ) : (
        <div className="card">
          <form className="linha" method="get" style={{ marginBottom: 12 }}><input type="hidden" name="rel" value="cal" />
            <label>Ano<input type="number" name="ano" defaultValue={ano} style={{ width: 100 }} /></label><button>Ver</button></form>
          <h2>Vencimentos em {ano}: {cal.reduce((s, m) => s + m.quantidade, 0)} certificado(s) · custo projetado R$ {cal.reduce((s, m) => s + Number(m.custo), 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</h2>
          <p style={{ fontSize: 12.5, color: '#5d6779' }}>Custo projetado = custo de aquisição registrado no certificado que vence. Base para o orçamento do ano.</p>
          <table className="tabela"><thead><tr><th>Mês</th><th>Qtde.</th><th>Custo projetado (R$)</th><th>Certificados</th></tr></thead><tbody>
            {cal.length === 0 && <tr><td colSpan={4} className="vazio">Nenhum vencimento no ano.</td></tr>}
            {cal.map((m) => <tr key={m.mes}><td>{MESES[m.mes - 1]}</td><td>{m.quantidade}</td><td>{Number(m.custo).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</td>
              <td>{m.itens.map((i: any) => <div key={i.id}><a href={`/certificados/${i.id}`}>{i.titular}</a> · {br(i.validade)}</div>)}</td></tr>)}
          </tbody></table>
        </div>
      )}
    </>
  );
}

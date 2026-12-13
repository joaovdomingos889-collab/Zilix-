import { exigir } from '@/lib/auth';
import { pode } from '@/lib/perms';
import { q } from '@/lib/db';
import { listarACs, listarCertificados } from '@/lib/servicos/certificados';
import { formataCnpj } from '@/lib/cnpj';
import { NOME_SITUACAO_CERT } from '@/lib/servicos/util';
import { Data, Flash, Semaforo, TIPOS } from '../ui';

export const dynamic = 'force-dynamic';

export default async function Certificados({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const u = await exigir('VER_TODOS');
  const sp = await searchParams;
  const [empresas, acs] = await Promise.all([q('select id, razao_social from cert_empresa where excluido_em is null order by razao_social'), listarACs()]);
  let lista = await listarCertificados(u, {
    empresa_id: sp.empresa ? Number(sp.empresa) : null, tipo: sp.tipo || null, situacao: sp.situacao || null, ac: sp.ac || null,
    busca: sp.busca || null, incluirHistorico: sp.historico === '1' || ['REVOGADO', 'SUBSTITUIDO'].includes(sp.situacao ?? ''),
  });
  if (sp.sem) lista = lista.filter((c) => c.semaforo === sp.sem);
  const edita = pode(u.perfis, 'EDITAR_CERTIFICADO');
  return (
    <>
      <div className="acoes" style={{ justifyContent: 'space-between' }}>
        <div><h1>Certificados</h1><p className="sub">{lista.length} encontrado(s)</p></div>
        {edita && <div className="acoes"><a className="botao" href="/certificados/novo">Cadastrar certificado</a>
          <a className="botao sec" href="/certificados/importar">Importar em lote</a></div>}
      </div>
      <Flash sp={sp} />
      <form className="card linha" method="get">
        <label>Busca<input name="busca" defaultValue={sp.busca} placeholder="titular, CNPJ, série, custodiante" /></label>
        <label>Empresa<select name="empresa" defaultValue={sp.empresa ?? ''}><option value="">Todas</option>
          {empresas.map((e) => <option key={e.id} value={e.id}>{e.razao_social}</option>)}</select></label>
        <label>Tipo<select name="tipo" defaultValue={sp.tipo ?? ''}><option value="">Todos</option>
          {Object.entries(TIPOS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label>Situação<select name="situacao" defaultValue={sp.situacao ?? ''}><option value="">Vigentes</option>
          {Object.entries(NOME_SITUACAO_CERT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label>AC emissora<select name="ac" defaultValue={sp.ac ?? ''}><option value="">Todas</option>
          {acs.map((a) => <option key={a}>{a}</option>)}</select></label>
        <label style={{ flexDirection: 'row', alignItems: 'center' }}><input type="checkbox" name="historico" value="1" defaultChecked={sp.historico === '1'} /> incluir histórico</label>
        <button>Filtrar</button> <a href="/certificados">Limpar</a>
      </form>
      <div className="card rolagem">
        <table className="tabela cartoes">
          <thead><tr><th>Validade</th><th>Titular</th><th>Empresa</th><th>Tipo</th><th>AC</th><th>Custodiante</th><th>Onde está</th></tr></thead>
          <tbody>
            {lista.length === 0 && <tr><td colSpan={7} className="vazio">Nenhum certificado. {edita && <a href="/certificados/novo">Cadastre o primeiro.</a>}</td></tr>}
            {lista.map((c) => (
              <tr key={c.id}>
                <td data-r="Validade"><Semaforo cor={c.semaforo} situacao={c.situacao} dias={c.dias_para_vencer} /><br /><small><Data d={c.validade} /></small></td>
                <td data-r="Titular"><a href={`/certificados/${c.id}`}><strong>{c.titular}</strong></a><br /><small>{formataCnpj(c.cnpj_titular)} · série {c.numero_serie}</small></td>
                <td data-r="Empresa">{c.empresa_razao_social}</td>
                <td data-r="Tipo">{c.tipo}</td>
                <td data-r="AC">{c.ac_emissora}</td>
                <td data-r="Custodiante">{c.custodiante ?? <span className="tag neutro">sem custódia</span>}</td>
                <td data-r="Onde está">{c.tipo === 'A1' ? (c.equipamento ? `${c.equipamento}${c.hostname ? ` (${c.hostname})` : ''}` : '—')
                  : c.tipo === 'A3' ? (c.midia_serie ? `Token ${c.midia_serie}` : 'Em estoque') : 'Nuvem'}
                  {c.tipo === 'A1' && c.instalacoes > 1 && <><br /><small>{c.instalacoes} instalações</small></>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

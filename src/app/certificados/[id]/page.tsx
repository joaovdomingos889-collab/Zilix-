import { notFound } from 'next/navigation';
import { exigirUsuario, ipAtual } from '@/lib/auth';
import { pode } from '@/lib/perms';
import { formataCnpj } from '@/lib/cnpj';
import { detalheCertificado } from '@/lib/servicos/certificados';
import { trilhaCertificado, registrarAcessoDadosPessoais } from '@/lib/servicos/relatorios';
import { NOME_SITUACAO_CERT } from '@/lib/servicos/util';
import { cadastrarMidia, editarCertificado, excluirCertificado, revogarCertificado, situacaoMidia } from '../../acoes';
import { Data, Flash, Semaforo, SitCustodia, TIPOS } from '../../ui';

export const dynamic = 'force-dynamic';

export default async function Detalhe({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const u = await exigirUsuario();
  const { id } = await params;
  const sp = await searchParams;
  const det = await detalheCertificado(Number(id));
  if (!det) notFound();
  const { certificado: c, custodias, geracoes, midias } = det;
  const ehCustodiante = custodias.some((x) => x.pessoa_id === u.id);
  if (!pode(u.perfis, 'VER_TODOS') && !ehCustodiante) notFound();
  const veTrilha = pode(u.perfis, 'VER_AUDITORIA');
  const trilha = veTrilha ? await trilhaCertificado(c.id) : [];
  if (pode(u.perfis, 'VER_TODOS')) await registrarAcessoDadosPessoais(u.id, await ipAtual(), 'cert_certificado', String(c.id), 'Consulta ao detalhe do certificado');
  const atual = custodias.find((x) => ['AGUARDANDO_1', 'AGUARDANDO_2', 'TERMO_PENDENTE', 'ATIVA', 'EM_ATRASO'].includes(x.situacao));
  const instalacoes = custodias.filter((x) => ['ATIVA', 'EM_ATRASO', 'TERMO_PENDENTE'].includes(x.situacao));
  const edita = pode(u.perfis, 'EDITAR_CERTIFICADO') && !['REVOGADO', 'SUBSTITUIDO'].includes(c.situacao);
  const entrega = pode(u.perfis, 'REGISTRAR_ENTREGA_DEVOLUCAO') && ['ATIVO', 'A_VENCER'].includes(c.situacao);
  return (
    <>
      <div className="acoes" style={{ justifyContent: 'space-between' }}>
        <div>
          <h1>{c.titular}</h1>
          <p className="sub">{c.empresa_razao_social} · {TIPOS[c.tipo]} · série {c.numero_serie}</p>
        </div>
        <div className="acoes">
          {entrega && (c.tipo !== 'A3' || !atual) && <a className="botao" href={`/custodias/nova?certificado=${c.id}`}>Registrar entrega</a>}
          {pode(u.perfis, 'REGISTRAR_RENOVACAO') && ['ATIVO', 'A_VENCER', 'VENCIDO'].includes(c.situacao) &&
            <a className="botao sec" href={`/certificados/novo?substitui_id=${c.id}`}>Registrar renovação</a>}
        </div>
      </div>
      <Flash sp={sp} />
      {c.situacao === 'REVOGADO' && <div className="flash erro">Revogado em <Data d={c.revogado_em} />: {c.motivo_revogacao}. Somente consulta (RN-09).</div>}

      <div className="grid g2">
        <div className="card">
          <h2>Dados</h2>
          <dl className="dados">
            <dt>Validade</dt><dd><Semaforo cor={c.semaforo} situacao={c.situacao} dias={c.dias_para_vencer} /> · <Data d={c.validade} /></dd>
            <dt>Situação</dt><dd>{NOME_SITUACAO_CERT[c.situacao]}</dd>
            <dt>Empresa</dt><dd>{c.empresa_razao_social} ({formataCnpj(c.empresa_cnpj)})</dd>
            <dt>CNPJ do titular</dt><dd>{formataCnpj(c.cnpj_titular) || '—'}</dd>
            <dt>AC emissora</dt><dd>{c.ac_emissora}</dd>
            <dt>Emissão</dt><dd><Data d={c.emissao} /></dd>
            <dt>Finalidade</dt><dd>{c.finalidade}</dd>
            {c.tipo === 'NUVEM' && <><dt>Provedor</dt><dd>{c.provedor_nuvem ?? '—'} {c.conta_nuvem && `· conta ${c.conta_nuvem}`}</dd></>}
            {c.tipo === 'A1' && <><dt>Instalações</dt><dd><strong>{instalacoes.length}</strong> máquina(s): {instalacoes.map((i) => i.patrimonio).join(', ') || '—'}</dd></>}
            <dt>Custo</dt><dd>{c.custo != null ? `R$ ${Number(c.custo).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}` : '—'}</dd>
            <dt>Observações</dt><dd>{c.observacoes ?? '—'}</dd>
          </dl>
        </div>
        <div className="card">
          <h2>Custódia atual</h2>
          {!atual ? <p className="vazio">Sem custódia em aberto.</p> : (
            <dl className="dados">
              <dt>Custodiante</dt><dd><a href={`/custodias/${atual.id}`}>{atual.custodiante}</a></dd>
              <dt>Situação</dt><dd><SitCustodia s={atual.situacao} /></dd>
              <dt>Departamento</dt><dd>{atual.departamento ?? '—'} · {atual.unidade ?? ''}</dd>
              {atual.patrimonio && <><dt>Equipamento</dt><dd>{atual.patrimonio} {atual.hostname && `(${atual.hostname})`}</dd></>}
              {atual.midia_serie && <><dt>Mídia</dt><dd>{atual.midia_serie}</dd></>}
              <dt>Entrega</dt><dd><Data d={atual.data_entrega} /></dd>
              <dt>Devolução prevista</dt><dd>{atual.devolucao_prevista ? <Data d={atual.devolucao_prevista} /> : 'permanente'}</dd>
              <dt>Termo</dt><dd>{atual.termo_numero ? <>nº {atual.termo_numero} · {atual.termo_situacao}
                {atual.arquivo_assinado && <> · <a href={`/api/termos/${atual.termo_id}?assinado=1`}>baixar assinado</a></>}</> : 'ainda não gerado'}</dd>
            </dl>
          )}
          {c.tipo === 'A3' && (
            <>
              <h2 style={{ marginTop: 16 }}>Mídia</h2>
              {midias.map((m) => (
                <form key={m.id} action={situacaoMidia} className="linha" style={{ marginBottom: 6 }}>
                  <input type="hidden" name="midia_id" value={m.id} /><input type="hidden" name="voltar" value={`/certificados/${c.id}`} />
                  <span>{m.tipo === 'TOKEN' ? 'Token' : 'Cartão'} {m.fabricante} · nº {m.numero_serie}</span>
                  {pode(u.perfis, 'REGISTRAR_ENTREGA_DEVOLUCAO') ? (<>
                    <select name="situacao" defaultValue={m.situacao}>
                      <option value="ESTOQUE">Em estoque</option><option value="EM_USO">Em uso</option>
                      <option value="DANIFICADA">Danificada</option><option value="EXTRAVIADA">Extraviada</option></select>
                    <button className="sec">Atualizar</button></>) : <span className="tag">{m.situacao}</span>}
                </form>
              ))}
              {midias.length === 0 && edita && (
                <form action={cadastrarMidia} className="linha">
                  <input type="hidden" name="certificado_id" value={c.id} />
                  <select name="tipo"><option value="TOKEN">Token</option><option value="SMARTCARD">Cartão</option></select>
                  <input name="fabricante" placeholder="Fabricante" /><input name="numero_serie" placeholder="Nº de série" required />
                  <button className="sec">Cadastrar mídia</button>
                </form>
              )}
            </>
          )}
        </div>
      </div>

      <div className="card rolagem">
        <h2>Histórico de custódias</h2>
        <table className="tabela cartoes">
          <thead><tr><th>#</th><th>Custodiante</th><th>Onde</th><th>Entrega</th><th>Devolução</th><th>Aprovações</th><th>Termo</th><th>Situação</th></tr></thead>
          <tbody>
            {custodias.length === 0 && <tr><td colSpan={8} className="vazio">Nenhuma custódia registrada.</td></tr>}
            {custodias.map((x) => (
              <tr key={x.id}>
                <td data-r="#"><a href={`/custodias/${x.id}`}>{x.id}</a></td>
                <td data-r="Custodiante">{x.custodiante}<br /><small>{x.departamento}</small></td>
                <td data-r="Onde">{x.patrimonio ?? x.midia_serie ?? '—'}</td>
                <td data-r="Entrega"><Data d={x.data_entrega} /></td>
                <td data-r="Devolução">{x.devolucao_efetiva ? <Data d={x.devolucao_efetiva} /> : x.devolucao_prevista ? <>prev. <Data d={x.devolucao_prevista} /></> : '—'}</td>
                <td data-r="Aprovações">{(x.aprovacoes ?? []).map((a: any) => <div key={a.alcada}><small>{a.alcada}ª: {a.decisao === 'APROVADA' ? '✓' : '✗'} {a.aprovador}{a.suplente ? ' (suplente)' : ''}</small></div>)}</td>
                <td data-r="Termo">{x.termo_numero ? `nº ${x.termo_numero}` : '—'}</td>
                <td data-r="Situação"><SitCustodia s={x.situacao} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {geracoes.length > 1 && (
        <div className="card">
          <h2>Gerações do certificado (renovações)</h2>
          <ul className="linha-tempo">
            {geracoes.map((g) => (
              <li key={g.id}>{g.id === c.id ? <strong>Este certificado</strong> : <a href={`/certificados/${g.id}`}>Série {g.numero_serie}</a>}
                {' '}· <Data d={g.emissao} /> a <Data d={g.validade} /> · {NOME_SITUACAO_CERT[g.situacao]}</li>
            ))}
          </ul>
        </div>
      )}

      {edita && (
        <div className="grid g2">
          <form action={editarCertificado} className="card">
            <h2>Editar</h2>
            <input type="hidden" name="id" value={c.id} />
            <div className="campos">
              <label>AC emissora<input name="ac_emissora" defaultValue={c.ac_emissora} /></label>
              <label>Finalidade<input name="finalidade" defaultValue={c.finalidade} /></label>
              <label>Custo (R$)<input name="custo" defaultValue={c.custo != null ? Number(c.custo).toLocaleString('pt-BR', { minimumFractionDigits: 2 }) : ''} /></label>
              {c.tipo === 'NUVEM' && <><label>Provedor<input name="provedor_nuvem" defaultValue={c.provedor_nuvem ?? ''} /></label>
                <label>Conta<input name="conta_nuvem" defaultValue={c.conta_nuvem ?? ''} /></label></>}
              <label className="largo">Observações<textarea name="observacoes" defaultValue={c.observacoes ?? ''} /></label>
            </div>
            <p style={{ fontSize: 12.5, color: '#5d6779' }}>Titular, série e datas vêm do certificado e não são editáveis; para mudar, cadastre a renovação.</p>
            <button>Salvar</button>
          </form>
          {pode(u.perfis, 'REVOGAR_CERTIFICADO') && (
            <div className="card">
              <h2>Revogar</h2>
              <form action={revogarCertificado}>
                <input type="hidden" name="id" value={c.id} />
                <div className="campos">
                  <label>Data da revogação<input type="date" name="data" /></label>
                  <label className="largo">Motivo<textarea name="motivo" required /></label>
                </div>
                <button className="perigo">Revogar certificado</button>
              </form>
              {custodias.length === 0 && (
                <form action={excluirCertificado} style={{ marginTop: 14 }}>
                  <input type="hidden" name="id" value={c.id} />
                  <button className="sec">Excluir cadastro feito por engano</button>
                </form>
              )}
            </div>
          )}
        </div>
      )}

      {veTrilha && (
        <div className="card rolagem">
          <h2>Trilha de auditoria</h2>
          <table className="tabela">
            <thead><tr><th>Quando</th><th>Usuário</th><th>Ação</th><th>Registro</th><th>Detalhe</th></tr></thead>
            <tbody>
              {trilha.map((t) => (
                <tr key={t.id}>
                  <td><Data d={t.ocorrido_em} /></td><td>{t.usuario ?? 'sistema'}<br /><small>{t.ip ?? ''}</small></td>
                  <td>{t.acao}</td><td>{t.entidade.replace('cert_', '')} #{t.registro_id}</td>
                  <td><details><summary>ver</summary><pre className="json">{JSON.stringify({ antes: t.valor_anterior, depois: t.valor_novo }, null, 1)}</pre></details></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

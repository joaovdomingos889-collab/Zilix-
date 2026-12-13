import { notFound } from 'next/navigation';
import { exigirUsuario, ipAtual } from '@/lib/auth';
import { pode } from '@/lib/perms';
import { q } from '@/lib/db';
import { mascaraCpf } from '@/lib/cnpj';
import { detalheCustodia } from '@/lib/servicos/custodias';
import { registrarAcessoDadosPessoais } from '@/lib/servicos/relatorios';
import { modoSimulado } from '@/lib/servicos/docusign';
import { hojeSP } from '@/lib/servicos/util';
import { decidir, devolver, marcarRevisada, reenviarTermo, transferir } from '../../acoes';
import { Data, Flash, Semaforo, SitCustodia, TIPOS } from '../../ui';

export const dynamic = 'force-dynamic';

export default async function Custodia({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const u = await exigirUsuario();
  const sp = await searchParams;
  const det = await detalheCustodia(Number((await params).id));
  if (!det) notFound();
  const { custodia: c, aprovacoes, cadeia } = det;
  const minha = c.pessoa_id === u.id;
  if (!pode(u.perfis, 'VER_TODOS') && !minha) notFound();
  const [pessoa] = await q('select cpf, matricula from zilix_colaborador where id=$1', [c.pessoa_id]);
  if (!minha) await registrarAcessoDadosPessoais(u.id, await ipAtual(), 'cert_custodia', String(c.id), 'Consulta à custódia (dados do custodiante)');
  const [cert] = await q('select tipo from cert_certificado where id=$1', [c.certificado_id]);
  const opera = pode(u.perfis, 'REGISTRAR_ENTREGA_DEVOLUCAO');
  const [sup] = await q(`select 1 ok from cert_perfil_usuario where pessoa_id=$1 and ativo and suplente_de is not null`, [u.id]);
  const decide1 = c.situacao === 'AGUARDANDO_1' && pode(u.perfis, 'APROVAR_ALCADA_1') && !minha;
  const decide2 = c.situacao === 'AGUARDANDO_2' && (pode(u.perfis, 'APROVAR_ALCADA_2') || !!sup) && !minha;
  const aberta = ['ATIVA', 'EM_ATRASO', 'TERMO_PENDENTE'].includes(c.situacao);
  const pessoas = opera && aberta ? await q(`select id, nome from zilix_colaborador c where situacao='ATIVO' and id <> $1
      and not exists (select 1 from cert_perfil_usuario p where p.pessoa_id=c.id and p.perfil='ADMIN' and p.ativo) order by nome`, [c.pessoa_id]) : [];
  const equips = opera && aberta && cert.tipo === 'A1' ? await q('select id, patrimonio, hostname from zilix_equipamento order by patrimonio') : [];
  return (
    <>
      <h1>Custódia #{c.id}</h1>
      <p className="sub"><a href={`/certificados/${c.certificado_id}`}>{c.titular}</a> · {TIPOS[cert.tipo]} · série {c.numero_serie} · <Semaforo cor={c.semaforo} situacao={c.cert_situacao} /></p>
      <Flash sp={sp} />
      {c.revisao_pendente && (
        <div className="aviso-box acoes">O custodiante mudou de departamento. A custódia não foi transferida automaticamente e precisa de revisão (RN-15).
          {opera && <form action={marcarRevisada}><input type="hidden" name="custodia_id" value={c.id} /><button className="sec">Mantida — marcar como revisada</button></form>}
        </div>
      )}
      <div className="grid g2">
        <div className="card">
          <h2>Custódia</h2>
          <dl className="dados">
            <dt>Situação</dt><dd><SitCustodia s={c.situacao} atrasada={c.atrasada} /></dd>
            <dt>Custodiante</dt><dd>{c.custodiante} · CPF {mascaraCpf(pessoa?.cpf, pode(u.perfis, 'VER_CPF_COMPLETO')) || '—'} · mat. {pessoa?.matricula ?? '—'}</dd>
            <dt>Departamento</dt><dd>{c.departamento ?? '—'} · {c.unidade ?? ''}</dd>
            {c.patrimonio && <><dt>Equipamento</dt><dd>{c.patrimonio} {c.hostname && `(${c.hostname})`}</dd></>}
            {c.midia_serie && <><dt>Mídia</dt><dd>{c.midia_serie}</dd></>}
            <dt>Tipo</dt><dd>{c.tipo === 'TEMPORARIA' ? 'Temporária' : 'Permanente'}{c.renovacao && ' · renovação'}</dd>
            <dt>Finalidade</dt><dd>{c.finalidade ?? '—'}</dd>
            <dt>Entrega</dt><dd><Data d={c.data_entrega} /></dd>
            <dt>Devolução prevista</dt><dd>{c.devolucao_prevista ? <Data d={c.devolucao_prevista} /> : '—'}</dd>
            {c.devolucao_efetiva && <><dt>Devolvida em</dt><dd><Data d={c.devolucao_efetiva} /> {c.condicao_devolucao && `· ${c.condicao_devolucao}`}</dd></>}
          </dl>
        </div>
        <div className="card">
          <h2>Aprovações e termo</h2>
          <ul className="linha-tempo">
            {[1, 2].map((n) => {
              const a = aprovacoes.find((x) => x.alcada === n);
              return <li key={n}><strong>{n}ª alçada{n === 1 ? ' — Gestor de Certificados' : ' — Diretoria'}</strong><br />
                {a ? <>{a.decisao === 'APROVADA' ? '✓ Aprovada' : '✗ Negada'} por {a.aprovador}{a.suplente && ' (suplente)'} em <Data d={a.decidido_em} /><br /><small>“{a.justificativa}”</small></>
                  : n === 2 && c.renovacao ? <small>Dispensada: renovação para o mesmo custodiante e equipamento.</small> : <small>Aguardando.</small>}</li>;
            })}
            <li><strong>Termo de responsabilidade</strong><br />
              {c.termo_numero ? <>nº {c.termo_numero} · {c.termo_situacao} · gerado em <Data d={c.termo_gerado_em} /><br />
                <a href={`/api/termos/${c.termo_id}`}>PDF gerado</a>
                {c.arquivo_assinado && <> · <a href={`/api/termos/${c.termo_id}?assinado=1`}>PDF assinado</a> · <small title="SHA-256">hash {String(c.hash_sha256).slice(0, 16)}…</small></>}
                {minha && c.situacao === 'TERMO_PENDENTE' && modoSimulado() && c.envelope_id && <><br /><a className="botao" href={`/docusign-simulado/${c.envelope_id}`}>Assinar termo</a></>}
                {opera && c.situacao === 'TERMO_PENDENTE' && <form action={reenviarTermo} style={{ marginTop: 6 }}><input type="hidden" name="custodia_id" value={c.id} /><button className="sec">Reenviar para assinatura</button></form>}
              </> : <small>Gerado após as aprovações.</small>}</li>
          </ul>
        </div>
      </div>

      {(decide1 || decide2) && (
        <form action={decidir} className="card">
          <h2>Sua decisão — {decide1 ? '1ª alçada' : '2ª alçada'}</h2>
          <input type="hidden" name="custodia_id" value={c.id} /><input type="hidden" name="alcada" value={decide1 ? 1 : 2} />
          <p>{decide1 ? 'Confirme se a necessidade existe, se a finalidade é legítima e se o prazo é razoável.'
            : `Autorizar a liberação para ${c.custodiante}, ${c.patrimonio ? `no equipamento ${c.patrimonio}` : c.midia_serie ? `com a mídia ${c.midia_serie}` : ''}, ${c.devolucao_prevista ? `até ${c.devolucao_prevista.split('-').reverse().join('/')}` : 'em caráter permanente'}.`}</p>
          <label>Justificativa (obrigatória)<textarea name="justificativa" required minLength={3} /></label>
          <div className="acoes" style={{ marginTop: 10 }}>
            <button name="decisao" value="APROVAR">Aprovar</button>
            <button name="decisao" value="NEGAR" className="perigo">Negar</button>
          </div>
        </form>
      )}

      {opera && aberta && (
        <div className="grid g2">
          <form action={devolver} className="card">
            <h2>Registrar devolução</h2>
            <input type="hidden" name="custodia_id" value={c.id} />
            <div className="campos">
              <label>Data<input type="date" name="data" defaultValue={hojeSP()} /></label>
              {c.midia_id && <label>Condição da mídia<select name="condicao"><option>Em perfeito estado</option><option>Danificada</option></select></label>}
              {cert.tipo === 'A1' && <label className="largo" style={{ fontWeight: 400 }}>Confirme que o certificado foi desinstalado do equipamento {c.patrimonio}.</label>}
            </div>
            <button style={{ marginTop: 10 }}>Registrar devolução</button>
          </form>
          <form action={transferir} className="card">
            <h2>Transferir para outro colaborador</h2>
            <p style={{ fontSize: 12.5, color: '#5d6779', marginTop: 0 }}>Registra a devolução e uma nova entrega encadeada, que passa pelas duas alçadas e gera novo termo.</p>
            <input type="hidden" name="custodia_id" value={c.id} />
            <div className="campos">
              <label>Novo custodiante<select name="pessoa_id" required defaultValue=""><option value="">Selecione…</option>
                {pessoas.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}</select></label>
              {cert.tipo === 'A1' && <label>Equipamento<select name="equipamento_id" defaultValue={c.equipamento_id ?? ''}>
                {equips.map((e) => <option key={e.id} value={e.id}>{e.patrimonio} {e.hostname && `(${e.hostname})`}</option>)}</select></label>}
              <label>Tipo<select name="tipo"><option value="PERMANENTE">Permanente</option><option value="TEMPORARIA">Temporária</option></select></label>
              <label>Devolução prevista<input type="date" name="devolucao_prevista" /></label>
              <label className="largo">Finalidade<input name="finalidade" required /></label>
            </div>
            <button style={{ marginTop: 10 }}>Transferir</button>
          </form>
        </div>
      )}

      {cadeia.length > 1 && (
        <div className="card">
          <h2>Encadeamento (transferências)</h2>
          <ul className="linha-tempo">{cadeia.map((x) => <li key={x.id}><a href={`/custodias/${x.id}`}>#{x.id}</a> · {x.custodiante} · <SitCustodia s={x.situacao} /></li>)}</ul>
        </div>
      )}
    </>
  );
}

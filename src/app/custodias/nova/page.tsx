import { notFound } from 'next/navigation';
import { exigir } from '@/lib/auth';
import { q } from '@/lib/db';
import { registrarEntrega } from '../../acoes';
import { Flash, TIPOS } from '../../ui';
import { hojeSP } from '@/lib/servicos/util';

export const dynamic = 'force-dynamic';

/** RF-11 / tela "Entrega": formulário de entrega; o termo é gerado depois das duas aprovações. */
export default async function Nova({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  await exigir('REGISTRAR_ENTREGA_DEVOLUCAO');
  const sp = await searchParams;
  const [c] = await q('select * from cert_certificado_v where id=$1', [sp.certificado]);
  if (!c) notFound();
  const [pessoas, deps, equips, midias] = await Promise.all([
    q(`select c.id, c.nome, d.nome depto from zilix_colaborador c left join zilix_departamento d on d.id=c.departamento_id
        where c.situacao='ATIVO' and not exists (select 1 from cert_perfil_usuario p where p.pessoa_id=c.id and p.perfil='ADMIN' and p.ativo)
        order by c.nome`),
    q('select id, nome, unidade from zilix_departamento order by nome'),
    q('select id, patrimonio, hostname, unidade from zilix_equipamento order by patrimonio'),
    q(`select id, numero_serie, tipo from cert_midia where certificado_id=$1 and situacao='ESTOQUE' and excluido_em is null`, [c.id]),
  ]);
  const podeRenovar = !!c.substitui_id;
  return (
    <>
      <h1>Registrar entrega</h1>
      <p className="sub">{c.titular} · {TIPOS[c.tipo]} · série {c.numero_serie}</p>
      <Flash sp={sp} />
      <div className="aviso-box">A entrega passa pela 1ª alçada (Gestor de Certificados) e pela 2ª (Diretoria). Depois disso o termo é gerado e enviado
        ao custodiante pelo DocuSign; a custódia só fica ativa quando ele assinar.</div>
      <form action={registrarEntrega} className="card">
        <input type="hidden" name="certificado_id" value={c.id} />
        <div className="campos">
          <label>Custodiante<select name="pessoa_id" required defaultValue=""><option value="">Selecione…</option>
            {pessoas.map((p) => <option key={p.id} value={p.id}>{p.nome}{p.depto ? ` — ${p.depto}` : ''}</option>)}</select></label>
          <label>Departamento (padrão: o do colaborador)<select name="departamento_id" defaultValue=""><option value="">—</option>
            {deps.map((d) => <option key={d.id} value={d.id}>{d.nome}</option>)}</select></label>
          <label>Unidade<select name="unidade" defaultValue=""><option value="">(do colaborador)</option>
            <option>Ceagesp</option><option>Anhanguera/VSA</option><option>Outra</option></select></label>
          {c.tipo === 'A1' && <label>Equipamento em que será instalado<select name="equipamento_id" required defaultValue=""><option value="">Selecione…</option>
            {equips.map((e) => <option key={e.id} value={e.id}>{e.patrimonio} {e.hostname ? `(${e.hostname})` : ''} — {e.unidade}</option>)}</select></label>}
          {c.tipo === 'A3' && <label>Mídia (token/cartão)<select name="midia_id" required defaultValue={midias[0]?.id ?? ''}>
            {midias.length === 0 && <option value="">Nenhuma mídia em estoque</option>}
            {midias.map((m) => <option key={m.id} value={m.id}>{m.tipo} nº {m.numero_serie}</option>)}</select></label>}
          <label>Tipo de custódia<select name="tipo" defaultValue="PERMANENTE"><option value="PERMANENTE">Permanente</option><option value="TEMPORARIA">Temporária</option></select></label>
          <label>Data da entrega<input type="date" name="data_entrega" defaultValue={hojeSP()} /></label>
          <label>Devolução prevista (obrigatória se temporária)<input type="date" name="devolucao_prevista" /></label>
          <label className="largo">Finalidade<input name="finalidade" placeholder="ex.: emissão de NF-e, transmissão do SPED, acesso ao e-CAC" required /></label>
          {podeRenovar && <label style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}><input type="checkbox" name="renovacao" value="1" />
            Renovação para o mesmo custodiante e equipamento (dispensa a 2ª alçada; segue com notificação)</label>}
          <label className="largo">Observações<textarea name="observacoes" /></label>
        </div>
        <div className="acoes"><button>Registrar entrega</button><a href={`/certificados/${c.id}`}>Cancelar</a></div>
      </form>
    </>
  );
}

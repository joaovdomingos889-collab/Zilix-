import { exigir } from '@/lib/auth';
import { q } from '@/lib/db';
import { NOME_PERFIL } from '@/lib/perms';
import { removerPerfil, salvarPerfil } from '../acoes';
import { Flash } from '../ui';

export const dynamic = 'force-dynamic';

/** Gerenciar usuários e perfis (somente Administrador). Pessoas vêm do cadastro do Zilix. */
export default async function Usuarios({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  await exigir('GERENCIAR_USUARIOS');
  const sp = await searchParams;
  const perfis = await q(`select p.*, c.nome, s.nome suplente_de_nome from cert_perfil_usuario p join zilix_colaborador c on c.id=p.pessoa_id
                           left join zilix_colaborador s on s.id=p.suplente_de where p.ativo order by p.perfil, c.nome`);
  const pessoas = await q(`select id, nome from zilix_colaborador where situacao='ATIVO' order by nome`);
  const aprovadores = perfis.filter((p) => p.perfil === 'APROVADOR_FINAL');
  return (
    <>
      <h1>Usuários e perfis</h1>
      <p className="sub">Todo colaborador ativo já pode ver as próprias custódias. Aqui se atribuem os perfis com poderes.</p>
      <Flash sp={sp} />
      {aprovadores.length > 0 && !perfis.some((p) => p.suplente_de) && <div className="aviso-box">Não há suplente formal da 2ª alçada. Sem suplente, a ausência do aprovador vira paralisação ou burla.</div>}
      <div className="card rolagem">
        <table className="tabela"><thead><tr><th>Pessoa</th><th>Perfil</th><th>Suplente de</th><th></th></tr></thead><tbody>
          {perfis.map((p) => (
            <tr key={`${p.pessoa_id}-${p.perfil}`}><td>{p.nome}</td><td>{NOME_PERFIL[p.perfil as keyof typeof NOME_PERFIL]}</td><td>{p.suplente_de_nome ?? ''}</td>
              <td><form action={removerPerfil}><input type="hidden" name="pessoa_id" value={p.pessoa_id} /><input type="hidden" name="perfil" value={p.perfil} />
                <button className="sec" style={{ padding: '2px 8px' }}>remover</button></form></td></tr>))}
        </tbody></table>
      </div>
      <form action={salvarPerfil} className="card">
        <h2>Atribuir perfil</h2>
        <div className="campos">
          <label>Pessoa<select name="pessoa_id" required>{pessoas.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}</select></label>
          <label>Perfil<select name="perfil">{Object.entries(NOME_PERFIL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label>Suplente da 2ª alçada de (opcional)<select name="suplente_de"><option value="">—</option>
            {aprovadores.map((a) => <option key={a.pessoa_id} value={a.pessoa_id}>{a.nome}</option>)}</select></label>
        </div>
        <button style={{ marginTop: 10 }}>Atribuir</button>
      </form>
    </>
  );
}

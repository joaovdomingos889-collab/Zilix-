import { q } from '@/lib/db';
import { NOME_PERFIL } from '@/lib/perms';

const ERROS: Record<string, string> = {
  expirada: 'Sua sessão expirou após 30 minutos sem uso. Entre novamente.',
  mfa: 'Seu perfil exige segundo fator de autenticação. Entre novamente pelo SerId com o segundo fator.',
};

export default async function Login({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const dev = process.env.AUTH_MODE === 'dev' && process.env.NODE_ENV !== 'production';
  const pessoas = dev ? await q(`select c.id, c.nome, string_agg(p.perfil, ',') perfis from zilix_colaborador c
      left join cert_perfil_usuario p on p.pessoa_id=c.id and p.ativo where c.situacao <> 'DESLIGADO' group by c.id order by c.id`) : [];
  return (
    <div style={{ maxWidth: 520, margin: '40px auto' }}>
      <div className="card">
        <h1>Certificados Digitais</h1>
        <p className="sub">Módulo do Zilix · Grupo Serbom</p>
        {sp.erro && <div className="flash erro">{ERROS[sp.erro] ?? sp.erro}</div>}
        {!dev && <a className="botao" href="/api/auth/login">Entrar com SerId</a>}
        {dev && (
          <>
            <div className="aviso-box">Modo de desenvolvimento: escolha um usuário de teste. Em produção o acesso é só pelo SerId.</div>
            {pessoas.map((p) => (
              <form key={p.id} action="/api/auth/dev" method="post" style={{ marginBottom: 8 }}>
                <input type="hidden" name="uid" value={p.id} />
                <button className="sec" style={{ width: '100%', textAlign: 'left' }}>
                  {p.nome} <span style={{ fontWeight: 400, color: '#5d6779' }}>
                    — {p.perfis ? p.perfis.split(',').map((x: string) => NOME_PERFIL[x as keyof typeof NOME_PERFIL]).join(', ') : 'Colaborador'}</span>
                </button>
              </form>
            ))}
          </>
        )}
      </div>
    </div>
  );
}

import './globals.css';
import type { Metadata, Viewport } from 'next';
import { usuarioAtual } from '@/lib/auth';
import { pode } from '@/lib/perms';

export const metadata: Metadata = { title: 'Certificados · Zilix', description: 'Módulo de Certificados Digitais do Zilix' };
export const viewport: Viewport = { width: 'device-width', initialScale: 1 };

export default async function Layout({ children }: { children: React.ReactNode }) {
  const u = await usuarioAtual().catch(() => null);
  const todos = u ? pode(u.perfis, 'VER_TODOS') : false;
  return (
    <html lang="pt-BR">
      <body>
        <header className="topo">
          <div className="marca">Zilix<small>Certificados</small></div>
          {u && (
            <nav aria-label="Menu do módulo">
              {todos && <a href="/">Painel</a>}
              {todos && <a href="/certificados">Certificados</a>}
              {todos && <a href="/custodias">Custódias</a>}
              <a href="/minhas">Minhas custódias</a>
              {pode(u.perfis, 'CADASTRAR_EMPRESA') || todos ? <a href="/empresas">Empresas</a> : null}
              {pode(u.perfis, 'EXPORTAR_RELATORIOS') && <a href="/relatorios">Relatórios</a>}
              {pode(u.perfis, 'VER_AUDITORIA') && <a href="/auditoria">Auditoria</a>}
              {pode(u.perfis, 'EDITAR_PARAMETROS') && <a href="/parametros">Parâmetros</a>}
              {pode(u.perfis, 'GERENCIAR_USUARIOS') && <a href="/usuarios">Usuários</a>}
            </nav>
          )}
          {u && (
            <form className="usuario" action="/api/auth/logout" method="post">
              <span>{u.nome}</span>
              <button type="submit">Sair</button>
            </form>
          )}
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}

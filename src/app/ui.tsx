/** Componentes de apresentação compartilhados (server components). */
import { NOME_SITUACAO_CERT, NOME_SITUACAO_CUSTODIA, br } from '@/lib/servicos/util';

export function Flash({ sp }: { sp: Record<string, string | string[] | undefined> }) {
  const erro = typeof sp.erro === 'string' ? sp.erro : null;
  const ok = typeof sp.ok === 'string' ? sp.ok : null;
  return (
    <>
      {erro && <div className="flash erro" role="alert">{erro}</div>}
      {ok && <div className="flash ok" role="status">{ok}</div>}
    </>
  );
}

const ROTULO_SEM: Record<string, string> = { VERMELHO: 'Vencido', LARANJA: 'Até 30 dias', AMARELO: 'Até 90 dias', VERDE: 'Em dia' };

export function Semaforo({ cor, situacao, dias }: { cor: string; situacao?: string; dias?: number }) {
  if (situacao === 'REVOGADO' || situacao === 'SUBSTITUIDO') return <span className="sem CINZA">{NOME_SITUACAO_CERT[situacao]}</span>;
  const extra = dias == null ? '' : dias < 0 ? ` há ${-dias} d` : dias === 0 ? ' hoje' : ` · ${dias} d`;
  return <span className={`sem ${cor}`} title={ROTULO_SEM[cor]}>{ROTULO_SEM[cor]}{extra}</span>;
}

export function SitCustodia({ s, atrasada }: { s: string; atrasada?: boolean }) {
  const cls = s === 'ATIVA' ? 'ok' : s === 'EM_ATRASO' || atrasada ? 'alerta' : ['NEGADA', 'RECUSADA'].includes(s) ? 'alerta'
    : s === 'DEVOLVIDA' ? 'neutro' : 'aviso';
  return <span className={`tag ${cls}`}>{NOME_SITUACAO_CUSTODIA[s] ?? s}</span>;
}

export const Data = ({ d }: { d: string | Date | null | undefined }) => <>{br(d) || '—'}</>;

export function msg(e: unknown): string {
  const m = (e as any)?.message ?? String(e);
  return m.length > 300 ? m.slice(0, 300) : m;
}

export const TIPOS = { A1: 'A1 (arquivo)', A3: 'A3 (token/cartão)', NUVEM: 'Nuvem' } as Record<string, string>;

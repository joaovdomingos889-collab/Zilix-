import { exigirUsuario } from '@/lib/auth';
import { aceitarPrivacidade } from '../acoes';

/** RNF-10: aceite do aviso de privacidade no primeiro acesso (padrão corporativo). */
export default async function Privacidade() {
  await exigirUsuario({ pularPrivacidade: true });
  return (
    <div className="card" style={{ maxWidth: 720, margin: '0 auto' }}>
      <h1>Aviso de privacidade</h1>
      <p className="sub">Leia e aceite para continuar.</p>
      <p>Este módulo trata dados pessoais de colaboradores (nome, matrícula, CPF, e-mail, departamento e equipamento) com a finalidade de
        controlar a custódia dos certificados digitais do Grupo Serbom, cumprir obrigações legais e regulatórias e proteger a empresa contra
        uso indevido de suas identidades jurídicas (LGPD, art. 7º, II e IX).</p>
      <p>O acesso é restrito por perfil, o CPF é exibido mascarado e toda consulta a dados pessoais e toda alteração ficam registradas em
        trilha de auditoria. Os termos assinados e os registros são mantidos pelo prazo definido na política de retenção do Grupo.</p>
      <p>Dúvidas e solicitações do titular: canal do Encarregado de Dados (DPO) do Grupo Serbom.</p>
      <p style={{ fontSize: 12.5, color: '#5d6779' }}>Substitua este texto pelo aviso padrão já adotado nos aplicativos do Grupo.</p>
      <form action={aceitarPrivacidade}><button>Li e aceito</button></form>
    </div>
  );
}

/** Matriz de permissões da especificação (seção Perfis de usuário e permissões). */
export type Perfil = 'ADMIN' | 'GESTOR' | 'APROVADOR_FINAL' | 'CUSTODIANTE' | 'SOLICITANTE' | 'AUDITOR';

export const NOME_PERFIL: Record<Perfil, string> = {
  ADMIN: 'Administrador (T.I.)',
  GESTOR: 'Gestor de Certificados',
  APROVADOR_FINAL: 'Aprovador Final (Diretoria)',
  CUSTODIANTE: 'Custodiante',
  SOLICITANTE: 'Solicitante',
  AUDITOR: 'Auditor',
};

const T = ['ADMIN', 'GESTOR', 'APROVADOR_FINAL', 'CUSTODIANTE', 'SOLICITANTE'] as Perfil[];

export const MATRIZ = {
  CADASTRAR_EMPRESA: ['ADMIN'],
  EDITAR_CERTIFICADO: ['ADMIN', 'GESTOR'],
  REGISTRAR_RENOVACAO: ['GESTOR'],
  REVOGAR_CERTIFICADO: ['ADMIN', 'GESTOR'],
  APROVAR_ALCADA_1: ['GESTOR'],
  APROVAR_ALCADA_2: ['APROVADOR_FINAL'],
  REGISTRAR_ENTREGA_DEVOLUCAO: ['ADMIN', 'GESTOR'],
  ASSINAR_TERMO: ['CUSTODIANTE'],
  SOLICITAR_USO: T,
  VER_PROPRIAS_CUSTODIAS: T,
  VER_TODOS: ['ADMIN', 'GESTOR', 'APROVADOR_FINAL', 'AUDITOR'],
  VER_AUDITORIA: ['ADMIN', 'GESTOR', 'APROVADOR_FINAL', 'AUDITOR'],
  EXPORTAR_RELATORIOS: ['ADMIN', 'GESTOR', 'APROVADOR_FINAL', 'AUDITOR'],
  GERENCIAR_USUARIOS: ['ADMIN'],
  EDITAR_PARAMETROS: ['ADMIN'],
  VER_CPF_COMPLETO: ['ADMIN', 'AUDITOR'],         // RNF-11
} satisfies Record<string, Perfil[]>;

export type Acao = keyof typeof MATRIZ;

export function pode(perfis: Perfil[], acao: Acao): boolean {
  return perfis.some((p) => (MATRIZ[acao] as Perfil[]).includes(p));
}

/** Perfis que exigem segundo fator (RNF-02). */
export const EXIGE_MFA: Perfil[] = ['ADMIN', 'GESTOR'];

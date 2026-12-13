'use server';
/**
 * Ações de servidor. Toda ação verifica a permissão no servidor (RNF-03)
 * antes de chamar o serviço; a regra de negócio é garantida de novo no banco.
 */
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { exigir, exigirUsuario, ipAtual, Usuario } from '@/lib/auth';
import { q, tx } from '@/lib/db';
import { pode } from '@/lib/perms';
import { int, num, txt } from '@/lib/servicos/util';
import * as Emp from '@/lib/servicos/empresas';
import * as Cert from '@/lib/servicos/certificados';
import * as Cust from '@/lib/servicos/custodias';
import { enviarPendentes } from '@/lib/servicos/alertas';
import { pool } from '@/lib/db';
import { msg } from './ui';

async function ctxDe(u: Usuario) {
  return { usuarioId: u.id, ip: await ipAtual() };
}

/** Executa e volta para `destino` com ?ok= ou ?erro=. */
async function executar(voltar: string, fn: () => Promise<string | void>, okMsg?: string) {
  let dest = voltar;
  try {
    const r = await fn();
    dest = typeof r === 'string' ? r : voltar;
    dest += (dest.includes('?') ? '&' : '?') + 'ok=' + encodeURIComponent(okMsg ?? 'Salvo.');
  } catch (e) {
    dest = voltar + (voltar.includes('?') ? '&' : '?') + 'erro=' + encodeURIComponent(msg(e));
  }
  revalidatePath('/', 'layout');
  redirect(dest);
}

// ------------------------------ Privacidade ------------------------------
export async function aceitarPrivacidade() {
  const u = await exigirUsuario({ pularPrivacidade: true });
  const [v] = await q(`select valor #>> '{}' v from cert_parametro where chave='privacidade.versao'`);
  await tx(await ctxDe(u), (c) => c.query(`insert into cert_aceite_privacidade(pessoa_id, versao, ip) values($1,$2,$3) on conflict do nothing`,
    [u.id, v.v, null]));
  redirect('/');
}

// ------------------------------ Empresas ------------------------------
function empresaDoForm(f: FormData): Emp.EmpresaEntrada {
  return {
    razao_social: txt(f.get('razao_social')) ?? '', nome_fantasia: txt(f.get('nome_fantasia')), cnpj: txt(f.get('cnpj')) ?? '',
    tipo: (txt(f.get('tipo')) as any) ?? 'MATRIZ', matriz_id: int(f.get('matriz_id')), unidade: txt(f.get('unidade')),
    regime_tributario: txt(f.get('regime_tributario')),
  };
}
export async function salvarEmpresa(f: FormData) {
  const u = await exigir('CADASTRAR_EMPRESA');
  const id = int(f.get('id'));
  await executar('/empresas', async () => { await Emp.salvarEmpresa(await ctxDe(u), empresaDoForm(f), id ?? undefined); }, 'Empresa salva.');
}
export async function situacaoEmpresa(f: FormData) {
  const u = await exigir('CADASTRAR_EMPRESA');
  await executar('/empresas', async () => { await Emp.alterarSituacaoEmpresa(await ctxDe(u), int(f.get('id'))!, f.get('ativa') === '1'); },
    f.get('ativa') === '1' ? 'Empresa reativada.' : 'Empresa inativada.');
}
export async function confirmarImportacaoEmpresas(f: FormData) {
  const u = await exigir('CADASTRAR_EMPRESA');
  const linhas = JSON.parse(String(f.get('linhas')));
  await executar('/empresas', async () => {
    const revalidadas = await Emp.lerPlanilhaEmpresas(Buffer.from(toCsv(linhas)), 'x.csv');
    const n = await Emp.confirmarImportacaoEmpresas(await ctxDe(u), revalidadas);
    return `/empresas?ok=${encodeURIComponent(`${n} empresa(s) importada(s).`)}&x=1`;
  });
}
function toCsv(linhas: any[]): string {
  const cols = ['razao_social', 'nome_fantasia', 'cnpj', 'tipo', 'cnpj_matriz', 'unidade', 'regime_tributario'];
  const esc = (v: any) => String(v ?? '').replace(/;/g, ',');
  return [cols.join(';'), ...linhas.map((l) => [l.razao_social, l.nome_fantasia, l.cnpj, l.tipo, l.matriz_cnpj, l.unidade, l.regime_tributario].map(esc).join(';'))].join('\n');
}

// ------------------------------ Certificados ------------------------------
/** RF-06: lê o arquivo em memória e volta ao formulário com os campos preenchidos. */
export async function lerArquivoCertificado(f: FormData) {
  await exigir('EDITAR_CERTIFICADO');
  const arq = f.get('arquivo') as File | null;
  const senha = txt(f.get('senha')) ?? undefined;
  const extra = new URLSearchParams();
  for (const k of ['substitui_id']) if (txt(f.get(k))) extra.set(k, String(f.get(k)));
  let dest: string;
  try {
    if (!arq || !arq.size) throw new Error('Escolha o arquivo do certificado.');
    const m = Cert.lerArquivo(Buffer.from(await arq.arrayBuffer()), arq.name, senha);
    const [emp] = await q('select id from cert_empresa where cnpj=$1 and excluido_em is null', [m.cnpjTitular]);
    const p = new URLSearchParams({
      lido: '1', titular: m.titular, cnpj_titular: m.cnpjTitular ?? '', ac_emissora: m.acEmissora, numero_serie: m.numeroSerie,
      emissao: m.emissao, validade: m.validade, tipo: m.tipoSugerido ?? '', empresa_id: emp ? String(emp.id) : '',
    });
    extra.forEach((v, k) => p.set(k, v));
    dest = `/certificados/novo?${p}`;
  } catch (e) {
    dest = `/certificados/novo?${extra}&erro=${encodeURIComponent(msg(e))}`;
  }
  redirect(dest);
}

export async function criarCertificado(f: FormData) {
  const subst = int(f.get('substitui_id'));
  const u = await exigir(subst ? 'REGISTRAR_RENOVACAO' : 'EDITAR_CERTIFICADO');
  const tipo = txt(f.get('tipo')) as any;
  const e: Cert.CertificadoEntrada = {
    empresa_id: int(f.get('empresa_id'))!, tipo, titular: txt(f.get('titular')) ?? '', cnpj_titular: txt(f.get('cnpj_titular')),
    ac_emissora: txt(f.get('ac_emissora')) ?? '', numero_serie: txt(f.get('numero_serie')) ?? '', emissao: txt(f.get('emissao')),
    validade: txt(f.get('validade')) ?? '', finalidade: txt(f.get('finalidade')), substitui_id: subst, custo: num(f.get('custo')),
    observacoes: txt(f.get('observacoes')), provedor_nuvem: txt(f.get('provedor_nuvem')), conta_nuvem: txt(f.get('conta_nuvem')),
    credencial_responsavel_id: int(f.get('credencial_responsavel_id')),
    midia: tipo === 'A3' ? { tipo: (txt(f.get('midia_tipo')) as any) ?? 'TOKEN', fabricante: txt(f.get('midia_fabricante')),
      modelo: txt(f.get('midia_modelo')), numero_serie: txt(f.get('midia_serie')) ?? '' } : null,
  };
  const volta = `/certificados/novo?${new URLSearchParams(Object.fromEntries([...f.entries()].filter(([, v]) => typeof v === 'string')) as any)}`;
  await executar(volta, async () => {
    const id = await Cert.criarCertificado(await ctxDe(u), e);
    return `/certificados/${id}`;
  }, subst ? 'Renovação cadastrada; o certificado anterior foi marcado como substituído.' : 'Certificado cadastrado.');
}

export async function editarCertificado(f: FormData) {
  const u = await exigir('EDITAR_CERTIFICADO');
  const id = int(f.get('id'))!;
  await executar(`/certificados/${id}`, async () => Cert.editarCertificado(await ctxDe(u), id, {
    finalidade: txt(f.get('finalidade')), custo: num(f.get('custo')), observacoes: txt(f.get('observacoes')),
    provedor_nuvem: txt(f.get('provedor_nuvem')), conta_nuvem: txt(f.get('conta_nuvem')), ac_emissora: txt(f.get('ac_emissora')) ?? undefined,
  }), 'Certificado atualizado.');
}

export async function revogarCertificado(f: FormData) {
  const u = await exigir('REVOGAR_CERTIFICADO');
  const id = int(f.get('id'))!;
  await executar(`/certificados/${id}`, async () => Cert.revogarCertificado(await ctxDe(u), id, txt(f.get('motivo')) ?? '', txt(f.get('data'))),
    'Certificado revogado; ele sai do painel e fica no histórico.');
}

export async function excluirCertificado(f: FormData) {
  const u = await exigir('REVOGAR_CERTIFICADO');
  const id = int(f.get('id'))!;
  await executar(`/certificados/${id}`, async () => { await Cert.excluirCertificado(await ctxDe(u), id); return '/certificados'; }, 'Cadastro excluído (exclusão lógica).');
}

export async function importarLote(f: FormData) {
  const u = await exigir('EDITAR_CERTIFICADO');
  const arquivos = (f.getAll('arquivos') as File[]).filter((a) => a.size);
  let dest: string;
  try {
    if (!arquivos.length) throw new Error('Selecione os arquivos.');
    const lidos = await Promise.all(arquivos.map(async (a) => ({ nome: a.name, buf: Buffer.from(await a.arrayBuffer()) })));
    const r = await Cert.importarLote(await ctxDe(u), lidos, txt(f.get('senha')) ?? undefined, int(f.get('empresa_id')));
    dest = `/certificados/importar?resultado=${encodeURIComponent(JSON.stringify(r))}`;
  } catch (e) {
    dest = `/certificados/importar?erro=${encodeURIComponent(msg(e))}`;
  }
  redirect(dest);
}

export async function situacaoMidia(f: FormData) {
  const u = await exigir('REGISTRAR_ENTREGA_DEVOLUCAO');
  const id = int(f.get('midia_id'))!;
  const volta = String(f.get('voltar') ?? '/certificados');
  await executar(volta, async () => {
    await Cust.atualizarMidia(await ctxDe(u), id, String(f.get('situacao')));
    const c = await pool.connect();
    try { await enviarPendentes(c); } finally { c.release(); } // RN-14: alerta imediato
  }, 'Situação da mídia atualizada.');
}

export async function cadastrarMidia(f: FormData) {
  const u = await exigir('EDITAR_CERTIFICADO');
  const cert = int(f.get('certificado_id'))!;
  await executar(`/certificados/${cert}`, async () => {
    await tx(await ctxDe(u), (c) => c.query(`insert into cert_midia(tipo, fabricante, modelo, numero_serie, certificado_id, criado_por)
      values($1,$2,$3,$4,$5,$6)`, [txt(f.get('tipo')) ?? 'TOKEN', txt(f.get('fabricante')), txt(f.get('modelo')), txt(f.get('numero_serie')), cert, u.id]));
  }, 'Mídia cadastrada.');
}

// ------------------------------ Custódias ------------------------------
function entregaDoForm(f: FormData): Cust.EntregaEntrada {
  return {
    certificado_id: int(f.get('certificado_id'))!, pessoa_id: int(f.get('pessoa_id'))!, departamento_id: int(f.get('departamento_id')),
    unidade: txt(f.get('unidade')), equipamento_id: int(f.get('equipamento_id')), midia_id: int(f.get('midia_id')),
    tipo: (txt(f.get('tipo')) as any) ?? 'PERMANENTE', data_entrega: txt(f.get('data_entrega')), devolucao_prevista: txt(f.get('devolucao_prevista')),
    finalidade: txt(f.get('finalidade')), renovacao: f.get('renovacao') === '1', observacoes: txt(f.get('observacoes')),
  };
}

export async function registrarEntrega(f: FormData) {
  const u = await exigir('REGISTRAR_ENTREGA_DEVOLUCAO');
  const e = entregaDoForm(f);
  await executar(`/custodias/nova?certificado=${e.certificado_id}`, async () => {
    const id = await Cust.registrarEntrega(await ctxDe(u), e);
    return `/custodias/${id}`;
  }, 'Entrega registrada. Aguarda a 1ª alçada.');
}

export async function decidir(f: FormData) {
  const u = await exigirUsuario();
  const id = int(f.get('custodia_id'))!;
  const alcada = int(f.get('alcada')) as 1 | 2;
  const aprovar = f.get('decisao') === 'APROVAR';
  await executar(`/custodias/${id}`, async () => { await Cust.decidirAlcada(await ctxDe(u), u, id, alcada, aprovar, txt(f.get('justificativa')) ?? ''); },
    aprovar ? 'Aprovação registrada.' : 'Negativa registrada.');
}

export async function reenviarTermo(f: FormData) {
  const u = await exigir('REGISTRAR_ENTREGA_DEVOLUCAO');
  const id = int(f.get('custodia_id'))!;
  await executar(`/custodias/${id}`, async () => { await Cust.enviarTermo(await ctxDe(u), id); }, 'Termo enviado para assinatura.');
}

export async function devolver(f: FormData) {
  const u = await exigir('REGISTRAR_ENTREGA_DEVOLUCAO');
  const id = int(f.get('custodia_id'))!;
  await executar(`/custodias/${id}`, async () => Cust.registrarDevolucao(await ctxDe(u), id, {
    data: txt(f.get('data')), condicao: txt(f.get('condicao')), recebedor_id: int(f.get('recebedor_id')) ?? u.id,
  }), 'Devolução registrada.');
}

export async function transferir(f: FormData) {
  const u = await exigir('REGISTRAR_ENTREGA_DEVOLUCAO');
  const id = int(f.get('custodia_id'))!;
  const e = entregaDoForm(f);
  await executar(`/custodias/${id}`, async () => {
    const novo = await Cust.transferir(await ctxDe(u), id, e, u.id);
    return `/custodias/${novo}`;
  }, 'Transferência registrada: devolução feita e nova entrega aguardando a 1ª alçada.');
}

export async function marcarRevisada(f: FormData) {
  const u = await exigir('REGISTRAR_ENTREGA_DEVOLUCAO');
  const id = int(f.get('custodia_id'))!;
  await executar(`/custodias/${id}`, async () => Cust.marcarRevisada(await ctxDe(u), id), 'Revisão registrada.');
}

// ------------------------------ Administração ------------------------------
export async function salvarParametro(f: FormData) {
  const u = await exigir('EDITAR_PARAMETROS');
  const chave = String(f.get('chave'));
  await executar('/parametros', async () => {
    let valor: any = String(f.get('valor') ?? '');
    try { valor = JSON.parse(valor); } catch { /* texto */ }
    if (chave === 'alerta.vencimento.marcos' && (!Array.isArray(valor) || valor.some((x: any) => !Number.isInteger(x) || x < 0)))
      throw new Error('Informe os marcos como lista de dias, ex.: [90,60,30,15,7,1,0]');
    await tx(await ctxDe(u), (c) => c.query('update cert_parametro set valor=$2, atualizado_por=$3 where chave=$1', [chave, JSON.stringify(valor), u.id]));
  }, 'Parâmetro salvo.');
}

export async function salvarFeriado(f: FormData) {
  const u = await exigir('EDITAR_PARAMETROS');
  await executar('/parametros', async () => {
    await tx(await ctxDe(u), (c) => c.query('insert into cert_feriado(data, descricao) values($1,$2) on conflict (data) do update set descricao=excluded.descricao',
      [txt(f.get('data')), txt(f.get('descricao'))]));
  }, 'Feriado salvo.');
}

export async function salvarPerfil(f: FormData) {
  const u = await exigir('GERENCIAR_USUARIOS');
  await executar('/usuarios', async () => {
    const pessoa = int(f.get('pessoa_id'))!;
    const perfil = String(f.get('perfil'));
    if (perfil === 'ADMIN') {
      const [c] = await q(`select count(*)::int n from cert_custodia where pessoa_id=$1 and situacao in ('ATIVA','EM_ATRASO','TERMO_PENDENTE')`, [pessoa]);
      if (c.n) throw new Error('Administrador não pode ser custodiante: a pessoa tem custódia em aberto.');
    }
    await tx(await ctxDe(u), (c) => c.query(`insert into cert_perfil_usuario(pessoa_id, perfil, suplente_de) values($1,$2,$3)
      on conflict (pessoa_id, perfil) do update set suplente_de=excluded.suplente_de, ativo=true`, [pessoa, perfil, int(f.get('suplente_de'))]));
  }, 'Perfil atribuído.');
}

export async function removerPerfil(f: FormData) {
  const u = await exigir('GERENCIAR_USUARIOS');
  await executar('/usuarios', async () => {
    await tx(await ctxDe(u), (c) => c.query('update cert_perfil_usuario set ativo=false where pessoa_id=$1 and perfil=$2',
      [int(f.get('pessoa_id')), String(f.get('perfil'))]));
  }, 'Perfil removido.');
}

export async function sair() {
  redirect('/api/auth/logout');
}

void pode;

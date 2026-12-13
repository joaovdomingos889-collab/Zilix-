import { PoolClient } from 'pg';
import { Ctx, RegraError, q, tx } from '../db';
import type { Usuario } from '../auth';
import { pode } from '../perms';
import { formataCnpj } from '../cnpj';
import { dadosTermo, gerarPdf, montarTexto } from './termo';
import { baixarDocumentos, enviarEnvelope, EventoAssinatura, modoSimulado } from './docusign';
import { emailsPorPapel, enviarEmail, linkApp, salvarArquivo, sha256 } from './infra';
import { ABERTAS, br, hojeSP, parametro } from './util';

export type EntregaEntrada = {
  certificado_id: number;
  pessoa_id: number;
  departamento_id?: number | null;
  unidade?: string | null;
  equipamento_id?: number | null;
  midia_id?: number | null;
  tipo: 'PERMANENTE' | 'TEMPORARIA';
  data_entrega?: string | null;
  devolucao_prevista?: string | null;
  finalidade?: string | null;
  renovacao?: boolean;
  observacoes?: string | null;
  custodia_anterior_id?: number | null;
};

async function notificar(c: PoolClient | null, papeis: Parameters<typeof emailsPorPapel>[1], ref: { custodiaId?: number }, assunto: string, texto: string) {
  try {
    const para = await emailsPorPapel(c, papeis, ref);
    if (para.length) await enviarEmail(para, assunto, texto);
  } catch (e) {
    console.error('[notificação]', assunto, e);
  }
}

/** RF-11: registra a entrega. Ela nasce aguardando a 1ª alçada; não fica ativa sem aprovações e termo. */
export async function registrarEntrega(ctx: Ctx, e: EntregaEntrada, client?: PoolClient): Promise<number> {
  if (e.tipo === 'TEMPORARIA' && !e.devolucao_prevista) throw new RegraError('Custódia temporária exige data prevista de devolução (RN-05).');
  const fazer = async (c: PoolClient) => {
    const pessoa = (await c.query('select departamento_id, unidade from zilix_colaborador where id=$1', [e.pessoa_id])).rows[0];
    if (!pessoa) throw new RegraError('Colaborador não encontrado.');
    // UAT-08: aponta a custódia em aberto, se houver
    const cert = (await c.query('select tipo, substitui_id from cert_certificado where id=$1', [e.certificado_id])).rows[0];
    if (cert?.tipo === 'A3') {
      const ab = (await c.query(`select cu.id, p.nome from cert_custodia cu join zilix_colaborador p on p.id=cu.pessoa_id
                                  where cu.certificado_id=$1 and cu.excluido_em is null and cu.situacao = any($2)`, [e.certificado_id, ABERTAS])).rows[0];
      if (ab) throw new RegraError(`Este token A3 já está sob custódia #${ab.id} de ${ab.nome}. Registre a devolução ou use transferência (RN-02).`);
    }
    if (e.renovacao) {
      // Alçada diferenciada: só vale para o mesmo custodiante e mesmo equipamento/mídia do certificado anterior.
      const ok = (await c.query(
        `select 1 from cert_custodia where certificado_id=$1 and pessoa_id=$2
            and coalesce(equipamento_id,0)=coalesce($3::int,0) and situacao in ('ATIVA','EM_ATRASO','DEVOLVIDA')`,
        [cert?.substitui_id ?? -1, e.pessoa_id, e.equipamento_id ?? null])).rowCount;
      if (!ok) throw new RegraError('Renovação sem 2ª alçada só vale para o mesmo custodiante e o mesmo equipamento do certificado anterior.');
    }
    const r = await c.query(
      `insert into cert_custodia(certificado_id,pessoa_id,departamento_id,unidade,equipamento_id,midia_id,tipo,data_entrega,
          devolucao_prevista,finalidade,renovacao,observacoes,custodia_anterior_id,criado_por)
       values($1,$2,$3,$4,$5,$6,$7,coalesce($8::date,cert_hoje()),$9,$10,$11,$12,$13,$14) returning id`,
      [e.certificado_id, e.pessoa_id, e.departamento_id ?? pessoa.departamento_id, e.unidade ?? pessoa.unidade,
       e.equipamento_id || null, e.midia_id || null, e.tipo, e.data_entrega || null,
       e.tipo === 'TEMPORARIA' ? e.devolucao_prevista : e.devolucao_prevista || null,
       e.finalidade || null, !!e.renovacao, e.observacoes || null, e.custodia_anterior_id || null, ctx.usuarioId],
    );
    return r.rows[0].id as number;
  };
  const id = client ? await fazer(client) : await tx(ctx, fazer);
  if (!client) await notificar(null, ['GESTOR_CERTIFICADOS'], { custodiaId: id }, `Entrega de certificado aguarda a 1ª alçada (#${id})`,
    `Uma entrega de certificado digital aguarda sua aprovação.\n\n${linkApp(`/custodias/${id}`)}`);
  return id;
}

/** RF-19: decisão de alçada, sempre com justificativa. */
export async function decidirAlcada(ctx: Ctx, u: Usuario, custodiaId: number, alcada: 1 | 2, aprovar: boolean, justificativa: string) {
  if (!justificativa?.trim() || justificativa.trim().length < 3) throw new RegraError('A decisão exige justificativa (RF-19).');
  const cu = (await q('select * from cert_custodia where id=$1', [custodiaId]))[0];
  if (!cu) throw new RegraError('Custódia não encontrada.');
  const esperado = alcada === 1 ? 'AGUARDANDO_1' : 'AGUARDANDO_2';
  if (cu.situacao !== esperado) throw new RegraError(`Esta custódia não está aguardando a ${alcada}ª alçada.`);
  let suplente = false;
  if (alcada === 1 && !pode(u.perfis, 'APROVAR_ALCADA_1')) throw new RegraError('Somente o Gestor de Certificados decide a 1ª alçada.');
  if (alcada === 2 && !pode(u.perfis, 'APROVAR_ALCADA_2')) {
    // suplente formal da 2ª alçada
    const sup = await q(`select 1 from cert_perfil_usuario where pessoa_id=$1 and ativo and suplente_de is not null
                          and suplente_de in (select pessoa_id from cert_perfil_usuario where perfil='APROVADOR_FINAL' and ativo)`, [u.id]);
    if (!sup.length) throw new RegraError('Somente o Aprovador Final ou seu suplente decide a 2ª alçada.');
    suplente = true;
  }
  const proxima = await tx(ctx, async (c) => {
    await c.query(`insert into cert_aprovacao(custodia_id,alcada,aprovador_id,suplente,decisao,justificativa) values($1,$2,$3,$4,$5,$6)`,
      [custodiaId, alcada, u.id, suplente, aprovar ? 'APROVADA' : 'NEGADA', justificativa.trim()]);
    const nova = !aprovar ? 'NEGADA' : alcada === 1 && !cu.renovacao ? 'AGUARDANDO_2' : 'TERMO_PENDENTE';
    await c.query('update cert_custodia set situacao=$2 where id=$1', [custodiaId, nova]);
    if (nova === 'TERMO_PENDENTE') await criarTermo(c, custodiaId);
    return nova;
  });
  if (proxima === 'AGUARDANDO_2')
    await notificar(null, ['APROVADOR_FINAL'], { custodiaId }, `Entrega de certificado aguarda a 2ª alçada (#${custodiaId})`,
      `Uma entrega de certificado digital aguarda sua autorização.\n\n${linkApp(`/custodias/${custodiaId}`)}`);
  if (proxima === 'NEGADA')
    await notificar(null, ['GESTOR_CERTIFICADOS'], { custodiaId }, `Entrega de certificado negada (#${custodiaId})`,
      `A ${alcada}ª alçada negou a entrega.\nJustificativa: ${justificativa}\n\n${linkApp(`/custodias/${custodiaId}`)}`);
  if (proxima === 'TERMO_PENDENTE' && cu.renovacao && alcada === 1)
    await notificar(null, ['APROVADOR_FINAL'], { custodiaId }, `Renovação de certificado liberada sem 2ª alçada (#${custodiaId})`,
      `Para conhecimento: renovação para o mesmo custodiante e equipamento seguiu com notificação.\n\n${linkApp(`/custodias/${custodiaId}`)}`);
  if (proxima === 'TERMO_PENDENTE') await enviarTermo(ctx, custodiaId);
  return proxima;
}

async function criarTermo(c: PoolClient, custodiaId: number) {
  const ex = await c.query('select id from cert_termo where custodia_id=$1', [custodiaId]);
  if (ex.rowCount) return ex.rows[0].id;
  const numero = (await c.query(`select nextval('cert_termo_numero_seq')::int n`)).rows[0].n;
  const d = await dadosTermo(c, custodiaId);
  const texto = await montarTexto(c, d, numero);
  const pdf = await gerarPdf(texto, numero);
  await salvarArquivo(`termos/gerados/termo-${numero}.pdf`, pdf);
  const r = await c.query(`insert into cert_termo(custodia_id, numero, texto, pdf_gerado_hash) values($1,$2,$3,$4) returning id`,
    [custodiaId, numero, texto, sha256(pdf)]);
  return r.rows[0].id;
}

/** RF-13 / DS-01..03: envia o termo para assinatura do custodiante. */
export async function enviarTermo(ctx: Ctx, custodiaId: number) {
  const { termo, d, pdf, templateId } = await tx(ctx, async (c) => {
    const termo = (await c.query('select * from cert_termo where custodia_id=$1', [custodiaId])).rows[0];
    if (!termo) throw new RegraError('Termo não gerado.');
    const d = await dadosTermo(c, custodiaId);
    const pdf = await gerarPdf(termo.texto, termo.numero);
    const templateId = await parametro<string>(c, 'docusign.template_id', '');
    return { termo, d, pdf, templateId };
  });
  if (termo.situacao === 'ASSINADO') return termo.envelope_id;
  const envelopeId = await enviarEnvelope({
    numeroTermo: termo.numero, pdf, templateId: templateId || null,
    signatario: { nome: d.custodiante, email: d.email },
    campos: {
      empresa: d.empresa, cnpj: formataCnpj(d.cnpj), tipo: d.cert_tipo, numero_serie: d.numero_serie, validade: br(d.validade),
      custodiante: d.custodiante, departamento: d.departamento ?? '', equipamento: d.patrimonio ?? d.midia_serie ?? '',
      prazo_devolucao: d.devolucao_prevista ? br(d.devolucao_prevista) : 'permanente',
    },
    webhookUrl: linkApp('/api/docusign/webhook'),
  });
  await tx(ctx, (c) => c.query(`update cert_termo set envelope_id=$2, situacao='ENVIADO', enviado_em=now() where id=$1`, [termo.id, envelopeId]));
  if (modoSimulado())
    await notificar(null, ['CUSTODIANTE'], { custodiaId }, `Assine o termo de responsabilidade nº ${termo.numero}`,
      `Você recebeu a custódia de um certificado digital. Assine o termo em:\n${linkApp(`/docusign-simulado/${envelopeId}`)}`);
  return envelopeId;
}

/** DS-04, DS-05, DS-07: aplica o retorno do DocuSign à custódia, sem conferência manual. */
export async function processarEventoAssinatura(envelopeId: string, evento: EventoAssinatura, docs?: { assinado: Buffer; conclusao: Buffer }) {
  const termo = (await q('select * from cert_termo where envelope_id=$1', [envelopeId]))[0];
  if (!termo) throw new RegraError('Envelope desconhecido.');
  if (termo.situacao === 'ASSINADO' || termo.situacao === 'RECUSADO') return termo.situacao; // idempotente
  const ctx: Ctx = { usuarioId: null, ip: null };
  if (evento === 'ASSINADO') {
    const arquivos = docs ?? (modoSimulado() ? null : await baixarDocumentos(envelopeId));
    let chaveAss: string | null = null, chaveConc: string | null = null, hash: string | null = null;
    if (arquivos) {
      chaveAss = await salvarArquivo(`termos/assinados/termo-${termo.numero}.pdf`, arquivos.assinado);
      chaveConc = await salvarArquivo(`termos/assinados/termo-${termo.numero}-conclusao.pdf`, arquivos.conclusao);
      hash = sha256(arquivos.assinado);
    }
    await tx(ctx, async (c) => {
      await c.query(`update cert_termo set situacao='ASSINADO', assinado_em=now(), forma_assinatura=$2,
                       arquivo_assinado=$3, certificado_conclusao=$4, hash_sha256=$5 where id=$1`,
        [termo.id, modoSimulado() ? 'DocuSign (simulado)' : 'DocuSign', chaveAss, chaveConc, hash]);
      await c.query(`update cert_custodia set situacao='ATIVA' where id=$1 and situacao='TERMO_PENDENTE'`, [termo.custodia_id]);
    });
    return 'ASSINADO';
  }
  if (evento === 'RECUSADO' || evento === 'EXPIRADO') {
    await tx(ctx, async (c) => {
      await c.query(`update cert_termo set situacao=$2 where id=$1`, [termo.id, evento]);
      await c.query(`update cert_custodia set situacao='RECUSADA' where id=$1 and situacao='TERMO_PENDENTE'`, [termo.custodia_id]);
    });
    await notificar(null, ['GESTOR_CERTIFICADOS'], { custodiaId: termo.custodia_id }, `Termo nº ${termo.numero} ${evento === 'RECUSADO' ? 'recusado' : 'expirado'}`,
      `O custodiante não assinou o termo; a custódia não foi ativada (DS-07).\n\n${linkApp(`/custodias/${termo.custodia_id}`)}`);
    return evento;
  }
  await tx(ctx, (c) => c.query(`update cert_termo set situacao=$2 where id=$1 and situacao in ('PENDENTE','ENVIADO')`, [termo.id, evento]));
  return evento;
}

/** RF-14: devolução. */
export async function registrarDevolucao(ctx: Ctx, custodiaId: number, d: { data?: string | null; condicao?: string | null; recebedor_id: number }, client?: PoolClient) {
  const fazer = async (c: PoolClient) => {
    const cu = (await c.query('select * from cert_custodia where id=$1 for update', [custodiaId])).rows[0];
    if (!cu) throw new RegraError('Custódia não encontrada.');
    if (!['ATIVA', 'EM_ATRASO', 'TERMO_PENDENTE'].includes(cu.situacao)) throw new RegraError('Só é possível devolver custódia entregue.');
    if (cu.midia_id && !d.condicao) throw new RegraError('Informe a condição da mídia devolvida.');
    await c.query(`update cert_custodia set situacao='DEVOLVIDA', devolucao_efetiva=coalesce($2::date,cert_hoje()),
                     condicao_devolucao=$3, recebedor_id=$4, revisao_pendente=false where id=$1`,
      [custodiaId, d.data || null, d.condicao || null, d.recebedor_id]);
    // alertas de atraso deixam de valer (RF-24)
    await c.query(`update cert_alerta set situacao='TRATADO' where custodia_id=$1 and situacao in ('PENDENTE','ENVIADO')
                     and tipo in ('DEVOLUCAO_ATRASO','REVISAO_DEPARTAMENTO')`, [custodiaId]);
  };
  return client ? fazer(client) : tx(ctx, fazer);
}

/** RF-15: transferência = devolução + nova entrega encadeada, com novo termo. */
export async function transferir(ctx: Ctx, custodiaId: number, nova: Omit<EntregaEntrada, 'certificado_id'>, recebedorId: number) {
  const novaId = await tx(ctx, async (c) => {
    const cu = (await c.query('select * from cert_custodia where id=$1', [custodiaId])).rows[0];
    if (!cu) throw new RegraError('Custódia não encontrada.');
    await registrarDevolucao(ctx, custodiaId, { condicao: cu.midia_id ? 'Em perfeito estado (transferência)' : null, recebedor_id: recebedorId }, c);
    return registrarEntrega(ctx, {
      ...nova, certificado_id: cu.certificado_id, midia_id: nova.midia_id ?? cu.midia_id,
      equipamento_id: nova.equipamento_id ?? cu.equipamento_id, custodia_anterior_id: custodiaId, renovacao: false,
    }, c);
  });
  await notificar(null, ['GESTOR_CERTIFICADOS'], { custodiaId: novaId }, `Transferência de certificado aguarda a 1ª alçada (#${novaId})`,
    linkApp(`/custodias/${novaId}`));
  return novaId;
}

export async function marcarRevisada(ctx: Ctx, custodiaId: number) {
  return tx(ctx, async (c) => {
    await c.query('update cert_custodia set revisao_pendente=false where id=$1', [custodiaId]);
    await c.query(`update cert_alerta set situacao='TRATADO' where custodia_id=$1 and tipo='REVISAO_DEPARTAMENTO'`, [custodiaId]);
  });
}

export async function atualizarMidia(ctx: Ctx, midiaId: number, situacao: string) {
  return tx(ctx, (c) => c.query('update cert_midia set situacao=$2 where id=$1', [midiaId, situacao]));
}

// ---------------------------------------------------------------------
// Consultas
// ---------------------------------------------------------------------
const SELECT_CUSTODIA = `
  select cu.*, c.titular, c.numero_serie, c.validade, c.empresa_razao_social, c.situacao cert_situacao, c.semaforo,
         p.nome custodiante, p.email custodiante_email, d.nome departamento, eq.patrimonio, eq.hostname, m.numero_serie midia_serie,
         t.id termo_id, t.numero termo_numero, t.situacao termo_situacao, t.envelope_id, t.gerado_em termo_gerado_em,
         t.arquivo_assinado, t.hash_sha256,
         (cu.situacao in ('ATIVA','EM_ATRASO') and cu.devolucao_prevista < cert_hoje()) atrasada
    from cert_custodia cu
    join cert_certificado_v c on c.id = cu.certificado_id
    join zilix_colaborador p on p.id = cu.pessoa_id
    left join zilix_departamento d on d.id = cu.departamento_id
    left join zilix_equipamento eq on eq.id = cu.equipamento_id
    left join cert_midia m on m.id = cu.midia_id
    left join cert_termo t on t.custodia_id = cu.id`;

export async function listarCustodias(f: { situacao?: string | null; pessoa_id?: number | null; abertas?: boolean } = {}) {
  const w: string[] = ['cu.excluido_em is null'];
  const p: any[] = [];
  if (f.situacao === 'PENDENTES') w.push(`cu.situacao in ('AGUARDANDO_1','AGUARDANDO_2','TERMO_PENDENTE')`);
  else if (f.situacao) { p.push(f.situacao); w.push(`cu.situacao = $${p.length}`); }
  if (f.abertas) w.push(`cu.situacao = any('{${ABERTAS.join(',')}}')`);
  if (f.pessoa_id) { p.push(f.pessoa_id); w.push(`cu.pessoa_id = $${p.length}`); }
  return q(`${SELECT_CUSTODIA} where ${w.join(' and ')} order by (cu.situacao='EM_ATRASO') desc, cu.id desc`, p);
}

export async function detalheCustodia(id: number) {
  const [cu] = await q(`${SELECT_CUSTODIA} where cu.id=$1`, [id]);
  if (!cu) return null;
  const aprovacoes = await q(`select a.*, p.nome aprovador from cert_aprovacao a join zilix_colaborador p on p.id=a.aprovador_id
                               where custodia_id=$1 order by alcada`, [id]);
  const cadeia = await q(`select id, situacao, data_entrega, devolucao_efetiva, custodia_anterior_id,
                                 (select nome from zilix_colaborador where id=pessoa_id) custodiante
                            from cert_custodia where id=$1 or custodia_anterior_id=$1 or id=$2 order by id`, [id, cu.custodia_anterior_id ?? -1]);
  return { custodia: cu, aprovacoes, cadeia };
}

export async function historicoPessoa(pessoaId: number) {
  return q(`${SELECT_CUSTODIA} where cu.pessoa_id=$1 order by cu.id desc`, [pessoaId]);
}

export const hoje = hojeSP;

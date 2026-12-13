/**
 * Rotina diária (RF-21 a RF-25, RNF-17).
 * Idempotente: pode rodar várias vezes no mesmo dia sem duplicar alertas.
 */
import { PoolClient } from 'pg';
import { pool } from '../db';
import { reenviarLembrete } from './docusign';
import { emailsPorPapel, enviarEmail, linkApp, Papel } from './infra';
import { br, diasUteisEntre, hojeSP, parametro } from './util';

export async function rotinaDiaria(hoje = hojeSP()) {
  const c = await pool.connect();
  const exec = (await c.query(`insert into cert_execucao_rotina(rotina) values('diaria') returning id`)).rows[0].id;
  const det: Record<string, number> = {};
  try {
    await c.query("select set_config('app.usuario_id', '', false)");
    det.atrasadas = await marcarAtrasos(c, hoje);
    det.vencimento = await gerarAlertasVencimento(c, hoje);
    det.devolucao = await gerarAlertasDevolucao(c, hoje);
    det.termos = await gerarAlertasTermo(c, hoje);
    const envio = await enviarPendentes(c);
    Object.assign(det, envio);
    await c.query(`update cert_execucao_rotina set finalizado_em=now(), sucesso=$2, detalhes=$3 where id=$1`,
      [exec, envio.falhas === 0, det]);
    if (envio.falhas) await avisarFalha(c, `${envio.falhas} alerta(s) não puderam ser enviados.`);
    return det;
  } catch (e: any) {
    await c.query(`update cert_execucao_rotina set finalizado_em=now(), sucesso=false, detalhes=$2 where id=$1`,
      [exec, { ...det, erro: String(e?.message ?? e) }]);
    await avisarFalha(c, String(e?.message ?? e));
    throw e;
  } finally {
    c.release();
  }
}

async function avisarFalha(c: PoolClient, msg: string) {
  try {
    const para = await emailsPorPapel(c, ['ADMIN'], {});
    if (para.length) await enviarEmail(para, 'Falha na rotina diária do módulo de Certificados', msg);
  } catch { /* último recurso: log */ console.error('[rotina] falha ao avisar:', msg); }
}

/** RF-24: custódia ativa com devolução prevista vencida passa a Em atraso. */
async function marcarAtrasos(c: PoolClient, hoje: string) {
  const r = await c.query(`update cert_custodia set situacao='EM_ATRASO'
                            where situacao='ATIVA' and devolucao_prevista < $1::date and excluido_em is null`, [hoje]);
  return r.rowCount ?? 0;
}

/** RF-22: um alerta por marco (D-90 … D-0), no marco mais recente já atingido. */
async function gerarAlertasVencimento(c: PoolClient, hoje: string) {
  const marcos: number[] = [...(await parametro<number[]>(c, 'alerta.vencimento.marcos', [90, 60, 30, 15, 7, 1, 0]))].sort((a, b) => a - b);
  const certs = (await c.query(
    `select id, validade, (validade - $1::date) dias from cert_certificado_v
      where situacao not in ('REVOGADO','SUBSTITUIDO')`, [hoje])).rows;
  let n = 0;
  for (const ce of certs) {
    let marco: string | null = null;
    if (ce.dias < 0) marco = 'VENCIDO';
    else { const m = marcos.find((x) => ce.dias <= x); if (m !== undefined) marco = `D-${m}`; }
    if (!marco) continue;
    const r = await c.query(`insert into cert_alerta(tipo, certificado_id, marco, data_alvo) values('VENCIMENTO',$1,$2,$3)
                             on conflict do nothing`, [ce.id, marco, ce.validade]);
    n += r.rowCount ?? 0;
  }
  return n;
}

/** RF-24: alerta diário a partir de D+1 da devolução prevista, até a devolução. */
async function gerarAlertasDevolucao(c: PoolClient, hoje: string) {
  const r = await c.query(
    `insert into cert_alerta(tipo, custodia_id, certificado_id, marco, data_alvo)
     select 'DEVOLUCAO_ATRASO', id, certificado_id, 'atraso ' || $1, devolucao_prevista
       from cert_custodia where situacao='EM_ATRASO' and excluido_em is null
     on conflict do nothing`, [hoje]);
  return r.rowCount ?? 0;
}

/** RF-25 / DS-06: lembrete após 3 dias úteis, escalonamento ao gestor após 7. */
async function gerarAlertasTermo(c: PoolClient, hoje: string) {
  const lembrete = Number(await parametro(c, 'termo.lembrete_dias_uteis', 3));
  const escala = Number(await parametro(c, 'termo.escalonamento_dias_uteis', 7));
  const termos = (await c.query(
    `select t.*, cu.certificado_id, (t.gerado_em at time zone 'America/Sao_Paulo')::date gerado
       from cert_termo t join cert_custodia cu on cu.id = t.custodia_id
      where t.situacao in ('PENDENTE','ENVIADO','VISUALIZADO') and cu.situacao='TERMO_PENDENTE'`)).rows;
  let n = 0;
  for (const t of termos) {
    const du = await diasUteisEntre(c, t.gerado, hoje);
    if (du >= lembrete) {
      const r = await c.query(`insert into cert_alerta(tipo, custodia_id, certificado_id, marco, data_alvo)
                               values('TERMO_NAO_ASSINADO',$1,$2,$3,$4) on conflict do nothing`,
        [t.custodia_id, t.certificado_id, `D+${lembrete}du`, hoje]);
      if (r.rowCount && t.envelope_id) await reenviarLembrete(t.envelope_id).catch(() => {});
      n += r.rowCount ?? 0;
    }
    if (du >= escala) {
      const r = await c.query(`insert into cert_alerta(tipo, custodia_id, certificado_id, marco, data_alvo)
                               values('TERMO_ESCALONADO',$1,$2,$3,$4) on conflict do nothing`,
        [t.custodia_id, t.certificado_id, `D+${escala}du`, hoje]);
      if (r.rowCount) await c.query('update cert_termo set escalonado_em=now() where id=$1', [t.id]);
      n += r.rowCount ?? 0;
    }
  }
  return n;
}

const PARAM_DEST: Record<string, string> = {
  VENCIMENTO: 'alerta.vencimento.destinatarios',
  DEVOLUCAO_ATRASO: 'alerta.devolucao.destinatarios',
  TERMO_NAO_ASSINADO: 'alerta.termo.destinatarios',
  MIDIA_OCORRENCIA: 'alerta.ocorrencia.destinatarios',
};
const PADRAO_DEST: Record<string, Papel[]> = {
  TERMO_ESCALONADO: ['GESTOR_DEPARTAMENTO', 'GESTOR_CERTIFICADOS'],
  REVISAO_DEPARTAMENTO: ['GESTOR_CERTIFICADOS'],
};

export async function enviarPendentes(c: PoolClient) {
  const pend = (await c.query(
    `select a.*, ce.titular, ce.numero_serie, ce.validade, ce.empresa_razao_social, m.numero_serie midia_serie,
            cu.devolucao_prevista, p.nome custodiante
       from cert_alerta a
       left join cert_certificado_v ce on ce.id = a.certificado_id
       left join cert_midia m on m.id = a.midia_id
       left join cert_custodia cu on cu.id = a.custodia_id
       left join zilix_colaborador p on p.id = cu.pessoa_id
      where a.situacao in ('PENDENTE','FALHA') order by a.id`)).rows;
  let enviados = 0, falhas = 0;
  for (const a of pend) {
    try {
      const papeis: Papel[] = PARAM_DEST[a.tipo] ? await parametro(c, PARAM_DEST[a.tipo], []) : PADRAO_DEST[a.tipo] ?? ['GESTOR_CERTIFICADOS'];
      const para = await emailsPorPapel(c, papeis, { custodiaId: a.custodia_id, certificadoId: a.custodia_id ? null : a.certificado_id });
      if (!para.length) throw new Error('nenhum destinatário encontrado');
      const { assunto, texto } = mensagem(a);
      await enviarEmail(para, assunto, texto);
      await c.query(`update cert_alerta set situacao='ENVIADO', enviado_em=now(), destinatarios=$2, erro=null where id=$1`, [a.id, para]);
      enviados++;
    } catch (e: any) {
      await c.query(`update cert_alerta set situacao='FALHA', erro=$2 where id=$1`, [a.id, String(e?.message ?? e)]);
      falhas++;
    }
  }
  return { enviados, falhas };
}

function mensagem(a: any): { assunto: string; texto: string } {
  const cert = a.titular ? `${a.titular} (${a.empresa_razao_social}), série ${a.numero_serie}` : '';
  switch (a.tipo) {
    case 'VENCIMENTO':
      return a.marco === 'VENCIDO'
        ? { assunto: `Certificado VENCIDO: ${a.titular}`, texto: `O certificado ${cert} venceu em ${br(a.validade)}.\n\n${linkApp(`/certificados/${a.certificado_id}`)}` }
        : { assunto: `Certificado vence em ${br(a.validade)} (${a.marco}): ${a.titular}`,
            texto: `O certificado ${cert} vence em ${br(a.validade)}. Providencie a renovação.\n\n${linkApp(`/certificados/${a.certificado_id}`)}` };
    case 'DEVOLUCAO_ATRASO':
      return { assunto: `Devolução de certificado em atraso: ${a.titular}`,
        texto: `A devolução do certificado ${cert}, sob custódia de ${a.custodiante}, estava prevista para ${br(a.devolucao_prevista)}.\n\n${linkApp(`/custodias/${a.custodia_id}`)}` };
    case 'TERMO_NAO_ASSINADO':
      return { assunto: `Termo de responsabilidade não assinado: ${a.titular}`,
        texto: `O termo da custódia do certificado ${cert} ainda não foi assinado por ${a.custodiante}.\n\n${linkApp(`/custodias/${a.custodia_id}`)}` };
    case 'TERMO_ESCALONADO':
      return { assunto: `[Escalonado] Termo sem assinatura há mais de 7 dias úteis: ${a.titular}`,
        texto: `${a.custodiante} não assinou o termo do certificado ${cert}. A custódia continua inativa.\n\n${linkApp(`/custodias/${a.custodia_id}`)}` };
    case 'MIDIA_OCORRENCIA':
      return { assunto: `Mídia de certificado ${a.marco.split(' ')[0].toLowerCase()}: ${a.midia_serie}`,
        texto: `A mídia ${a.midia_serie}${cert ? ` do certificado ${cert}` : ''} foi registrada como ${a.marco}.\n\n${linkApp(a.certificado_id ? `/certificados/${a.certificado_id}` : '/custodias')}` };
    case 'REVISAO_DEPARTAMENTO':
      return { assunto: `Revisar custódia: custodiante mudou de departamento`,
        texto: `${a.custodiante} mudou de departamento. A custódia do certificado ${cert} não foi transferida e precisa de revisão (RN-15).\n\n${linkApp(`/custodias/${a.custodia_id}`)}` };
    default:
      return { assunto: `Alerta de certificado`, texto: cert };
  }
}

import { Ctx, RegraError, q, tx } from '../db';
import { lerCertificado, LeituraCertificadoError, MetadadosCertificado } from '../certparse';
import { soDigitos } from '../cnpj';
import type { Usuario } from '../auth';
import { pode } from '../perms';

export type CertificadoEntrada = {
  empresa_id: number;
  tipo: 'A1' | 'A3' | 'NUVEM';
  titular: string;
  cnpj_titular?: string | null;
  ac_emissora: string;
  numero_serie: string;
  emissao?: string | null;
  validade: string;
  finalidade?: string | null;
  substitui_id?: number | null;
  custo?: number | null;
  observacoes?: string | null;
  provedor_nuvem?: string | null;
  conta_nuvem?: string | null;
  credencial_responsavel_id?: number | null;
  // A3: mídia cadastrada junto
  midia?: { tipo: 'TOKEN' | 'SMARTCARD'; fabricante?: string | null; modelo?: string | null; numero_serie: string } | null;
};

export type Filtros = {
  empresa_id?: number | null; tipo?: string | null; situacao?: string | null; ac?: string | null;
  unidade?: string | null; departamento_id?: number | null; custodiante_id?: number | null; busca?: string | null;
  incluirHistorico?: boolean;
};

/** Lista certificados. Custodiante/Solicitante só veem os que estão sob sua custódia (UAT-14). */
export async function listarCertificados(u: Usuario, f: Filtros = {}) {
  const where: string[] = [];
  const p: any[] = [];
  const add = (cond: string, v: any) => { p.push(v); where.push(cond.replace('?', `$${p.length}`)); };
  if (!pode(u.perfis, 'VER_TODOS')) {
    add(`exists (select 1 from cert_custodia cu where cu.certificado_id = c.id and cu.pessoa_id = ?
          and cu.situacao in ('AGUARDANDO_1','AGUARDANDO_2','TERMO_PENDENTE','ATIVA','EM_ATRASO') and cu.excluido_em is null)`, u.id);
  }
  if (!f.incluirHistorico) where.push(`c.situacao not in ('REVOGADO','SUBSTITUIDO')`); // RF-10
  if (f.empresa_id) add('c.empresa_id = ?', f.empresa_id);
  if (f.tipo) add('c.tipo = ?', f.tipo);
  if (f.situacao) add('c.situacao = ?', f.situacao);
  if (f.ac) add('c.ac_emissora = ?', f.ac);
  if (f.unidade) add('coalesce(ca.unidade, c.empresa_unidade) = ?', f.unidade);
  if (f.departamento_id) add('ca.departamento_id = ?', f.departamento_id);
  if (f.custodiante_id) add('ca.pessoa_id = ?', f.custodiante_id);
  if (f.busca) {
    p.push(`%${f.busca}%`, soDigitos(f.busca) || '##');
    where.push(`(c.titular ilike $${p.length - 1} or c.numero_serie ilike $${p.length - 1} or c.empresa_razao_social ilike $${p.length - 1}
                 or c.cnpj_titular like '%' || $${p.length} || '%' or col.nome ilike $${p.length - 1})`);
  }
  return q(
    `select c.*, ca.id custodia_id, ca.situacao custodia_situacao, ca.unidade custodia_unidade,
            col.nome custodiante, d.nome departamento, eq.patrimonio equipamento, eq.hostname,
            m.numero_serie midia_serie,
            (select count(*) from cert_custodia x where x.certificado_id = c.id and x.excluido_em is null
               and x.situacao in ('ATIVA','EM_ATRASO','TERMO_PENDENTE'))::int instalacoes
       from cert_certificado_v c
       left join lateral (select * from cert_custodia cu where cu.certificado_id = c.id and cu.excluido_em is null
                           and cu.situacao in ('AGUARDANDO_1','AGUARDANDO_2','TERMO_PENDENTE','ATIVA','EM_ATRASO')
                           order by cu.id desc limit 1) ca on true
       left join zilix_colaborador col on col.id = ca.pessoa_id
       left join zilix_departamento d on d.id = ca.departamento_id
       left join zilix_equipamento eq on eq.id = ca.equipamento_id
       left join cert_midia m on m.id = ca.midia_id
      ${where.length ? 'where ' + where.join(' and ') : ''}
      order by c.validade asc, c.empresa_razao_social`,
    p,
  );
}

export async function detalheCertificado(id: number) {
  const [c] = await q('select * from cert_certificado_v where id=$1', [id]);
  if (!c) return null;
  const custodias = await q(
    `select cu.*, col.nome custodiante, d.nome departamento, eq.patrimonio, eq.hostname, m.numero_serie midia_serie,
            t.numero termo_numero, t.situacao termo_situacao, t.id termo_id, t.arquivo_assinado,
            (select json_agg(json_build_object('alcada',a.alcada,'decisao',a.decisao,'aprovador',ap.nome,
                     'justificativa',a.justificativa,'decidido_em',a.decidido_em,'suplente',a.suplente) order by a.alcada)
               from cert_aprovacao a join zilix_colaborador ap on ap.id=a.aprovador_id where a.custodia_id=cu.id) aprovacoes
       from cert_custodia cu
       join zilix_colaborador col on col.id = cu.pessoa_id
       left join zilix_departamento d on d.id = cu.departamento_id
       left join zilix_equipamento eq on eq.id = cu.equipamento_id
       left join cert_midia m on m.id = cu.midia_id
       left join cert_termo t on t.custodia_id = cu.id
      where cu.certificado_id = $1 and cu.excluido_em is null
      order by cu.id desc`,
    [id],
  );
  // Histórico de gerações (RF-08): anteriores e posteriores na cadeia de renovação
  const geracoes = await q(
    `with recursive ant as (
        select id, substitui_id, numero_serie, emissao, validade, 0 nivel from cert_certificado where id = $1
        union all select c.id, c.substitui_id, c.numero_serie, c.emissao, c.validade, ant.nivel - 1
          from cert_certificado c join ant on c.id = ant.substitui_id),
      pos as (
        select id, substitui_id, numero_serie, emissao, validade, 0 nivel from cert_certificado where id = $1
        union all select c.id, c.substitui_id, c.numero_serie, c.emissao, c.validade, pos.nivel + 1
          from cert_certificado c join pos on c.substitui_id = pos.id)
     select g.*, v.situacao from (select * from ant union select * from pos) g
       join cert_certificado_v v on v.id = g.id order by nivel`,
    [id],
  );
  const midias = await q('select * from cert_midia where certificado_id=$1 and excluido_em is null order by id', [id]);
  return { certificado: c, custodias, geracoes, midias };
}

/** Lê o arquivo em memória e devolve os dados para conferência (RF-06). O arquivo não é persistido. */
export function lerArquivo(buf: Buffer, nome: string, senha?: string): MetadadosCertificado {
  return lerCertificado(buf, nome, senha);
}

async function existenteMesmaSerie(serie: string) {
  const [r] = await q(
    `select id, empresa_razao_social, titular, validade from cert_certificado_v
      where upper(numero_serie) = upper($1) and situacao not in ('REVOGADO','SUBSTITUIDO')`, [serie]);
  return r ?? null;
}

export async function criarCertificado(ctx: Ctx, e: CertificadoEntrada): Promise<number> {
  if (!e.empresa_id) throw new RegraError('Selecione a empresa do Grupo (RN-01).');
  if (!e.numero_serie?.trim()) throw new RegraError('Número de série obrigatório.');
  if (!e.validade) throw new RegraError('Data de validade obrigatória.');
  if (!e.ac_emissora?.trim()) throw new RegraError('Autoridade Certificadora obrigatória.');
  if (e.tipo === 'A3' && !e.midia?.numero_serie) throw new RegraError('Certificado A3 exige os dados da mídia (token/cartão).');
  const dup = await existenteMesmaSerie(e.numero_serie);
  if (dup) // RF-07: mensagem clara apontando o registro existente
    throw new RegraError(`Já existe certificado ativo com este número de série: #${dup.id} — ${dup.titular} (${dup.empresa_razao_social}).`);
  return tx(ctx, async (c) => {
    const r = await c.query(
      `insert into cert_certificado(empresa_id,tipo,titular,cnpj_titular,ac_emissora,numero_serie,emissao,validade,finalidade,
         substitui_id,custo,observacoes,provedor_nuvem,conta_nuvem,credencial_responsavel_id,criado_por)
       values($1,$2,$3,$4,$5,upper($6),$7,$8,coalesce($9,'e-CNPJ'),$10,$11,$12,$13,$14,$15,$16) returning id`,
      [e.empresa_id, e.tipo, e.titular.trim(), soDigitos(e.cnpj_titular) || null, e.ac_emissora.trim(), e.numero_serie.trim(),
       e.emissao || null, e.validade, e.finalidade || null, e.substitui_id || null, e.custo ?? null, e.observacoes || null,
       e.tipo === 'NUVEM' ? e.provedor_nuvem || null : null, e.tipo === 'NUVEM' ? e.conta_nuvem || null : null,
       e.tipo === 'NUVEM' ? e.credencial_responsavel_id || null : null, ctx.usuarioId],
    );
    const id = r.rows[0].id as number;
    if (e.tipo === 'A3' && e.midia) {
      const ex = await c.query('select id, certificado_id from cert_midia where numero_serie=$1', [e.midia.numero_serie.trim()]);
      if (ex.rowCount) {
        await c.query('update cert_midia set certificado_id=$1 where id=$2', [id, ex.rows[0].id]);
      } else {
        await c.query(`insert into cert_midia(tipo,fabricante,modelo,numero_serie,certificado_id,criado_por)
                       values($1,$2,$3,$4,$5,$6)`,
          [e.midia.tipo, e.midia.fabricante || null, e.midia.modelo || null, e.midia.numero_serie.trim(), id, ctx.usuarioId]);
      }
    }
    return id;
  });
}

export async function editarCertificado(ctx: Ctx, id: number, e: Partial<CertificadoEntrada>) {
  return tx(ctx, async (c) => {
    await c.query(
      `update cert_certificado set finalidade=coalesce($2,finalidade), custo=$3, observacoes=$4,
              provedor_nuvem=$5, conta_nuvem=$6, credencial_responsavel_id=$7, ac_emissora=coalesce($8,ac_emissora)
        where id=$1`,
      [id, e.finalidade || null, e.custo ?? null, e.observacoes || null, e.provedor_nuvem || null, e.conta_nuvem || null,
       e.credencial_responsavel_id || null, e.ac_emissora || null],
    );
  });
}

/** RF-10: revogação com motivo e data. */
export async function revogarCertificado(ctx: Ctx, id: number, motivo: string, data?: string | null) {
  if (!motivo?.trim()) throw new RegraError('Informe o motivo da revogação.');
  return tx(ctx, async (c) => {
    const ab = await c.query(`select count(*)::int n from cert_custodia where certificado_id=$1 and excluido_em is null
                              and situacao in ('ATIVA','EM_ATRASO','TERMO_PENDENTE')`, [id]);
    if (ab.rows[0].n) throw new RegraError('Registre a devolução das custódias em aberto antes de revogar.');
    await c.query(`update cert_custodia set situacao='NEGADA', observacoes=coalesce(observacoes,'')||' [cancelada por revogação]'
                    where certificado_id=$1 and situacao in ('AGUARDANDO_1','AGUARDANDO_2')`, [id]);
    await c.query(`update cert_certificado set revogado_em = coalesce($3::date::timestamptz, now()), motivo_revogacao=$2 where id=$1`,
      [id, motivo.trim(), data || null]);
  });
}

/** Exclusão lógica (RN-13). */
export async function excluirCertificado(ctx: Ctx, id: number) {
  return tx(ctx, async (c) => {
    const ab = await c.query(`select count(*)::int n from cert_custodia where certificado_id=$1 and excluido_em is null`, [id]);
    if (ab.rows[0].n) throw new RegraError('Certificado com histórico de custódia não pode ser excluído; use revogação.');
    await c.query('update cert_certificado set excluido_em=now() where id=$1', [id]);
  });
}

// ---------------------------------------------------------------------
// Importação em lote (RF-09): vários arquivos de uma vez
// ---------------------------------------------------------------------
export type ResultadoLote = { arquivo: string; status: 'SUCESSO' | 'DUPLICADO' | 'FALHA'; mensagem: string; id?: number };

export async function importarLote(
  ctx: Ctx,
  arquivos: { nome: string; buf: Buffer }[],
  senha: string | undefined,
  empresaPadraoId: number | null,
): Promise<ResultadoLote[]> {
  const empresas = await q('select id, cnpj from cert_empresa where excluido_em is null');
  const res: ResultadoLote[] = [];
  for (const a of arquivos) {
    try {
      const m = lerCertificado(a.buf, a.nome, senha);
      const emp = empresas.find((e) => e.cnpj === m.cnpjTitular)?.id ?? empresaPadraoId;
      if (!emp) { res.push({ arquivo: a.nome, status: 'FALHA', mensagem: `CNPJ ${m.cnpjTitular ?? '?'} não corresponde a nenhuma empresa do Grupo.` }); continue; }
      const dup = await existenteMesmaSerie(m.numeroSerie);
      if (dup) { res.push({ arquivo: a.nome, status: 'DUPLICADO', mensagem: `Já cadastrado como #${dup.id}.`, id: dup.id }); continue; }
      const id = await criarCertificado(ctx, {
        empresa_id: emp, tipo: m.tipoSugerido ?? 'A1', titular: m.titular, cnpj_titular: m.cnpjTitular,
        ac_emissora: m.acEmissora, numero_serie: m.numeroSerie, emissao: m.emissao, validade: m.validade,
      });
      res.push({ arquivo: a.nome, status: 'SUCESSO', mensagem: `${m.titular} — validade ${m.validade}`, id });
    } catch (e: any) {
      res.push({ arquivo: a.nome, status: 'FALHA', mensagem: e instanceof LeituraCertificadoError || e instanceof RegraError ? e.message : 'Erro inesperado.' });
    }
  }
  return res;
}

export async function listarACs() {
  return (await q(`select distinct ac_emissora from cert_certificado where excluido_em is null order by 1`)).map((r) => r.ac_emissora as string);
}

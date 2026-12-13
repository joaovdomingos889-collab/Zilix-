-- =====================================================================
-- Módulo de Certificados Digitais do Zilix — esquema
-- Regras críticas ficam no banco para que nenhuma rota as contorne.
-- Referências (RF/RN/RNF) apontam para a Especificação Funcional v1.1.
-- =====================================================================

create extension if not exists pgcrypto;

-- Contexto da requisição: a aplicação faz set_config('app.usuario_id'),
-- set_config('app.ip') e set_config('app.finalidade') no início de cada transação.
create or replace function cert_ctx_usuario() returns integer language sql stable as $$
  select nullif(current_setting('app.usuario_id', true), '')::integer $$;
create or replace function cert_ctx_ip() returns inet language sql stable as $$
  select nullif(current_setting('app.ip', true), '')::inet $$;
create or replace function cert_hoje() returns date language sql stable as $$
  select (now() at time zone 'America/Sao_Paulo')::date $$;

-- ---------------------------------------------------------------------
-- CNPJ (RF-01)
-- ---------------------------------------------------------------------
create or replace function cert_cnpj_valido(c text) returns boolean
language plpgsql immutable as $$
declare
  d int[]; s int; r int; i int;
  p1 int[] := array[5,4,3,2,9,8,7,6,5,4,3,2];
  p2 int[] := array[6,5,4,3,2,9,8,7,6,5,4,3,2];
begin
  if c is null or c !~ '^[0-9]{14}$' then return false; end if;
  if c ~ '^(.)\1{13}$' then return false; end if;
  d := array(select substr(c, g, 1)::int from generate_series(1,14) g);
  s := 0; for i in 1..12 loop s := s + d[i]*p1[i]; end loop;
  r := s % 11; r := case when r < 2 then 0 else 11 - r end;
  if r <> d[13] then return false; end if;
  s := 0; for i in 1..13 loop s := s + d[i]*p2[i]; end loop;
  r := s % 11; r := case when r < 2 then 0 else 11 - r end;
  return r = d[14];
end $$;

-- ---------------------------------------------------------------------
-- Tabelas
-- Colunas *_id que apontam para pessoa, departamento e equipamento referenciam o Zilix.
-- As chaves estrangeiras para o Zilix são criadas fora deste arquivo (stub em dev;
-- tabelas reais em produção), porque em produção zilix_* podem ser views.
-- ---------------------------------------------------------------------
create table cert_empresa (
  id                 serial primary key,
  razao_social       text not null,
  nome_fantasia      text,
  cnpj               char(14) not null unique check (cert_cnpj_valido(cnpj)),
  tipo               text not null check (tipo in ('MATRIZ','FILIAL')),
  matriz_id          integer references cert_empresa(id),
  unidade            text,
  regime_tributario  text,
  ativa              boolean not null default true,
  criado_em          timestamptz not null default now(),
  criado_por         integer,
  atualizado_em      timestamptz not null default now(),
  excluido_em        timestamptz,
  check (tipo = 'MATRIZ' or matriz_id is not null),
  check (matriz_id is null or matriz_id <> id)
);

create table cert_perfil_usuario (
  pessoa_id   integer not null,
  perfil      text not null check (perfil in
              ('ADMIN','GESTOR','APROVADOR_FINAL','CUSTODIANTE','SOLICITANTE','AUDITOR')),
  suplente_de integer,
  ativo       boolean not null default true,   -- remoção de perfil é lógica (RN-13)
  criado_em   timestamptz not null default now(),
  primary key (pessoa_id, perfil)
);

create table cert_certificado (
  id                        serial primary key,
  empresa_id                integer not null references cert_empresa(id),       -- RN-01
  tipo                      text not null check (tipo in ('A1','A3','NUVEM')),
  titular                   text not null,
  cnpj_titular              char(14),
  ac_emissora               text not null,
  numero_serie              text not null,
  emissao                   date,
  validade                  date not null,
  finalidade                text not null default 'e-CNPJ',
  substitui_id              integer references cert_certificado(id),            -- RF-08
  substituido               boolean not null default false,                     -- mantido por trigger
  revogado_em               timestamptz,                                        -- RF-10
  motivo_revogacao          text,
  custo                     numeric(12,2),
  observacoes               text,
  provedor_nuvem            text,   -- só NUVEM
  conta_nuvem               text,   -- só NUVEM
  credencial_responsavel_id integer,  -- só NUVEM
  criado_em                 timestamptz not null default now(),
  criado_por                integer,
  atualizado_em             timestamptz not null default now(),
  excluido_em               timestamptz,
  check (emissao is null or emissao <= validade),
  check (revogado_em is null or motivo_revogacao is not null),
  check (tipo = 'NUVEM' or (provedor_nuvem is null and conta_nuvem is null))
);
-- RF-07: um só certificado vigente por número de série
create unique index cert_certificado_serie_vigente
  on cert_certificado (upper(numero_serie))
  where excluido_em is null and revogado_em is null and not substituido;

create table cert_midia (
  id             serial primary key,
  tipo           text not null check (tipo in ('TOKEN','SMARTCARD')),
  fabricante     text,
  modelo         text,
  numero_serie   text not null unique,
  situacao       text not null default 'ESTOQUE'
                 check (situacao in ('EM_USO','ESTOQUE','DANIFICADA','EXTRAVIADA')),
  certificado_id integer references cert_certificado(id),
  criado_em      timestamptz not null default now(),
  criado_por     integer,
  atualizado_em  timestamptz not null default now(),
  excluido_em    timestamptz
);

create table cert_custodia (
  id                   serial primary key,
  certificado_id       integer not null references cert_certificado(id),
  certificado_tipo     text not null,                -- copiado do certificado (para índice RN-02)
  pessoa_id            integer not null,
  departamento_id      integer,
  unidade              text,
  equipamento_id       integer,  -- A1
  midia_id             integer references cert_midia(id),         -- A3
  tipo                 text not null check (tipo in ('PERMANENTE','TEMPORARIA')),
  finalidade           text,
  data_entrega         date not null default cert_hoje(),
  devolucao_prevista   date,
  devolucao_efetiva    date,
  condicao_devolucao   text,
  recebedor_id         integer,
  renovacao            boolean not null default false,  -- dispensa 2ª alçada
  situacao             text not null default 'AGUARDANDO_1' check (situacao in
                       ('AGUARDANDO_1','AGUARDANDO_2','TERMO_PENDENTE','ATIVA',
                        'EM_ATRASO','DEVOLVIDA','NEGADA','RECUSADA')),
  custodia_anterior_id integer references cert_custodia(id),   -- transferência (RF-15)
  revisao_pendente     boolean not null default false,          -- RN-15
  observacoes          text,
  criado_em            timestamptz not null default now(),
  criado_por           integer,
  atualizado_em        timestamptz not null default now(),
  excluido_em          timestamptz,
  check (tipo = 'PERMANENTE' or devolucao_prevista is not null),       -- RN-05
  check (devolucao_prevista is null or devolucao_prevista >= data_entrega),
  check (situacao <> 'DEVOLVIDA' or devolucao_efetiva is not null)
);
-- RN-02: um A3 tem no máximo uma custódia em aberto
create unique index cert_custodia_a3_unica
  on cert_custodia (certificado_id)
  where certificado_tipo = 'A3' and excluido_em is null
    and situacao in ('AGUARDANDO_1','AGUARDANDO_2','TERMO_PENDENTE','ATIVA','EM_ATRASO');
-- RN-03: no A1, uma custódia em aberto por equipamento
create unique index cert_custodia_a1_equip
  on cert_custodia (certificado_id, equipamento_id)
  where certificado_tipo = 'A1' and excluido_em is null
    and situacao in ('AGUARDANDO_1','AGUARDANDO_2','TERMO_PENDENTE','ATIVA','EM_ATRASO');

create table cert_aprovacao (
  id             serial primary key,
  custodia_id    integer not null references cert_custodia(id),
  alcada         smallint not null check (alcada in (1,2)),
  aprovador_id   integer not null,
  suplente       boolean not null default false,
  decisao        text not null check (decisao in ('APROVADA','NEGADA')),
  justificativa  text not null check (length(trim(justificativa)) >= 3),   -- RF-19
  decidido_em    timestamptz not null default now(),
  unique (custodia_id, alcada)
);

create sequence cert_termo_numero_seq;
create table cert_termo (
  id                       serial primary key,
  custodia_id              integer not null unique references cert_custodia(id),
  numero                   integer not null unique default nextval('cert_termo_numero_seq'),  -- RF-12
  gerado_em                timestamptz not null default now(),
  texto                    text not null,
  pdf_gerado_hash          text,
  situacao                 text not null default 'PENDENTE'
                           check (situacao in ('PENDENTE','ENVIADO','VISUALIZADO','ASSINADO','RECUSADO','EXPIRADO')),
  envelope_id              text unique,          -- DS-03
  enviado_em               timestamptz,
  assinado_em              timestamptz,
  forma_assinatura         text,
  arquivo_assinado         text,                 -- caminho no armazenamento (DS-05)
  certificado_conclusao    text,
  hash_sha256              text,
  ultimo_lembrete_em       timestamptz,
  escalonado_em            timestamptz,
  atualizado_em            timestamptz not null default now()
);

create table cert_solicitacao (            -- Fase 2 (RF-18 a RF-20)
  id                serial primary key,
  solicitante_id    integer not null,
  certificado_id    integer not null references cert_certificado(id),
  finalidade        text not null,
  periodo_inicio    date not null,
  periodo_fim       date not null,
  situacao          text not null default 'PENDENTE'
                    check (situacao in ('PENDENTE','APROVADA','NEGADA','ATENDIDA')),
  custodia_id       integer references cert_custodia(id),
  criado_em         timestamptz not null default now(),
  check (periodo_fim >= periodo_inicio)
);

create table cert_alerta (
  id              serial primary key,
  tipo            text not null check (tipo in ('VENCIMENTO','DEVOLUCAO_ATRASO','TERMO_NAO_ASSINADO',
                                                'TERMO_ESCALONADO','MIDIA_OCORRENCIA','REVISAO_DEPARTAMENTO')),
  certificado_id  integer references cert_certificado(id),
  custodia_id     integer references cert_custodia(id),
  midia_id        integer references cert_midia(id),
  marco           text not null,         -- 'D-90', 'D+3', '2026-12-12' (diário) etc.
  data_alvo       date,
  destinatarios   text[] not null default '{}',
  canal           text not null default 'EMAIL',
  situacao        text not null default 'PENDENTE'
                  check (situacao in ('PENDENTE','ENVIADO','FALHA','LIDO','TRATADO')),
  enviado_em      timestamptz,
  erro            text,
  criado_em       timestamptz not null default now()
);
-- idempotência da rotina diária: um alerta por origem + tipo + marco
create unique index cert_alerta_unico on cert_alerta
  (tipo, certificado_id, custodia_id, midia_id, marco) nulls not distinct;

create table cert_parametro (
  chave          text primary key,
  valor          jsonb not null,
  descricao      text,
  atualizado_em  timestamptz not null default now(),
  atualizado_por integer
);

create table cert_feriado (
  data       date primary key,
  descricao  text not null
);

create table cert_aceite_privacidade (     -- RNF-10
  pessoa_id  integer not null,
  versao     text not null,
  aceito_em  timestamptz not null default now(),
  ip         inet,
  primary key (pessoa_id, versao)
);

create table cert_execucao_rotina (        -- RNF-17
  id            serial primary key,
  rotina        text not null,
  iniciado_em   timestamptz not null default now(),
  finalizado_em timestamptz,
  sucesso       boolean,
  detalhes      jsonb
);

create table cert_auditoria (              -- RF-33
  id              bigserial primary key,
  ocorrido_em     timestamptz not null default now(),
  usuario_id      integer,
  ip              inet,
  entidade        text not null,
  registro_id     text,
  acao            text not null,
  valor_anterior  jsonb,
  valor_novo      jsonb,
  finalidade      text
);
create index cert_auditoria_ent on cert_auditoria (entidade, registro_id);
create index cert_auditoria_usr on cert_auditoria (usuario_id, ocorrido_em);

-- ---------------------------------------------------------------------
-- Log imutável: somente inserção (RF-33)
-- ---------------------------------------------------------------------
create or replace function cert_auditoria_imutavel() returns trigger language plpgsql as $$
begin
  raise exception 'cert_auditoria é somente inserção (RF-33)' using errcode = 'P0001';
end $$;
create trigger cert_auditoria_sem_update before update or delete or truncate on cert_auditoria
  for each statement execute function cert_auditoria_imutavel();

-- Auditoria genérica de toda alteração
create or replace function cert_auditar() returns trigger language plpgsql as $$
declare
  antes jsonb; depois jsonb; acao text; rid text;
begin
  if tg_op = 'INSERT' then
    depois := to_jsonb(new); acao := 'CRIAR';
  elsif tg_op = 'UPDATE' then
    antes := to_jsonb(old); depois := to_jsonb(new);
    if antes - 'atualizado_em' = depois - 'atualizado_em' then return new; end if;
    acao := case when (antes->>'excluido_em') is null and (depois->>'excluido_em') is not null
                 then 'EXCLUIR_LOGICO' else 'ALTERAR' end;
  end if;
  -- remove campos que não precisam ir ao log
  antes := antes - 'atualizado_em'; depois := depois - 'atualizado_em';
  rid := coalesce(depois->>'id', depois->>'chave', depois->>'pessoa_id', antes->>'id');
  insert into cert_auditoria(usuario_id, ip, entidade, registro_id, acao, valor_anterior, valor_novo)
  values (cert_ctx_usuario(), cert_ctx_ip(), tg_table_name, rid, acao, antes, depois);
  return new;
end $$;

-- Nenhum registro é excluído fisicamente (RN-13)
create or replace function cert_sem_exclusao_fisica() returns trigger language plpgsql as $$
begin
  raise exception 'Exclusão física proibida em %: use exclusão lógica (RN-13)', tg_table_name
    using errcode = 'P0001';
end $$;

create or replace function cert_toca_atualizado() returns trigger language plpgsql as $$
begin new.atualizado_em := now(); return new; end $$;

do $$
declare t text;
begin
  foreach t in array array['cert_empresa','cert_certificado','cert_midia','cert_custodia',
                           'cert_aprovacao','cert_termo','cert_solicitacao','cert_parametro',
                           'cert_perfil_usuario','cert_feriado','cert_aceite_privacidade'] loop
    execute format('create trigger %I_audit after insert or update on %I
                    for each row execute function cert_auditar()', t, t);
    execute format('create trigger %I_sem_delete before delete on %I
                    for each row execute function cert_sem_exclusao_fisica()', t, t);
  end loop;
  foreach t in array array['cert_empresa','cert_certificado','cert_midia','cert_custodia',
                           'cert_termo','cert_parametro'] loop
    execute format('create trigger %I_touch before update on %I
                    for each row execute function cert_toca_atualizado()', t, t);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- Situação do certificado: sempre derivada (RN-11)
-- ---------------------------------------------------------------------
create or replace view cert_certificado_v as
select c.*,
       e.razao_social as empresa_razao_social,
       e.cnpj         as empresa_cnpj,
       e.unidade      as empresa_unidade,
       (c.validade - cert_hoje()) as dias_para_vencer,
       case
         when c.revogado_em is not null then 'REVOGADO'
         when c.substituido               then 'SUBSTITUIDO'
         when c.validade < cert_hoje()    then 'VENCIDO'
         when c.validade <= cert_hoje() + 90 then 'A_VENCER'
         else 'ATIVO'
       end as situacao,
       case                                           -- RF-28
         when c.validade < cert_hoje()       then 'VERMELHO'
         when c.validade <= cert_hoje() + 30 then 'LARANJA'
         when c.validade <= cert_hoje() + 90 then 'AMARELO'
         else 'VERDE'
       end as semaforo
from cert_certificado c
join cert_empresa e on e.id = c.empresa_id
where c.excluido_em is null;

-- ---------------------------------------------------------------------
-- Regras de certificado
-- ---------------------------------------------------------------------
create or replace function cert_certificado_regras() returns trigger language plpgsql as $$
declare ant cert_certificado;
begin
  if tg_op = 'UPDATE' and old.revogado_em is not null then             -- RN-09
    raise exception 'Certificado revogado não pode ser alterado (RN-09)' using errcode = 'P0001';
  end if;
  if new.substitui_id is not null and (tg_op = 'INSERT' or new.substitui_id is distinct from old.substitui_id) then
    select * into ant from cert_certificado where id = new.substitui_id;
    if ant.empresa_id <> new.empresa_id then
      raise exception 'A renovação deve ser da mesma empresa do certificado anterior' using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;
create trigger cert_certificado_regras before insert or update on cert_certificado
  for each row execute function cert_certificado_regras();

-- RN-10 / RF-08: ao cadastrar renovação, marcar o anterior como substituído
create or replace function cert_marca_substituido() returns trigger language plpgsql as $$
begin
  if new.substitui_id is not null then
    update cert_certificado set substituido = true where id = new.substitui_id and not substituido;
  end if;
  return new;
end $$;
create trigger cert_marca_substituido after insert on cert_certificado
  for each row execute function cert_marca_substituido();

-- ---------------------------------------------------------------------
-- Regras de mídia
-- ---------------------------------------------------------------------
create or replace function cert_midia_regras() returns trigger language plpgsql as $$
declare t text;
begin
  if new.certificado_id is not null then
    select tipo into t from cert_certificado where id = new.certificado_id;
    if t <> 'A3' then
      raise exception 'Mídia física só existe para certificado A3' using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;
create trigger cert_midia_regras before insert or update on cert_midia
  for each row execute function cert_midia_regras();

-- RN-14: mídia extraviada ou danificada gera alerta imediato
create or replace function cert_midia_ocorrencia() returns trigger language plpgsql as $$
begin
  if new.situacao in ('EXTRAVIADA','DANIFICADA')
     and (tg_op = 'INSERT' or old.situacao is distinct from new.situacao) then
    insert into cert_alerta(tipo, midia_id, certificado_id, marco, data_alvo)
    values ('MIDIA_OCORRENCIA', new.id, new.certificado_id,
            new.situacao || ' ' || to_char(now() at time zone 'America/Sao_Paulo','YYYY-MM-DD HH24:MI'),
            cert_hoje())
    on conflict do nothing;
  end if;
  return new;
end $$;
create trigger cert_midia_ocorrencia after insert or update on cert_midia
  for each row execute function cert_midia_ocorrencia();

-- ---------------------------------------------------------------------
-- Regras de custódia
-- ---------------------------------------------------------------------
create or replace function cert_custodia_regras() returns trigger language plpgsql as $$
declare
  c cert_certificado_v;
  ap1 text; ap2 text; ts text;
  aberta text[] := array['AGUARDANDO_1','AGUARDANDO_2','TERMO_PENDENTE','ATIVA','EM_ATRASO'];
begin
  select * into c from cert_certificado_v where id = new.certificado_id;
  if c.id is null then
    raise exception 'Certificado inexistente' using errcode = 'P0001';
  end if;
  new.certificado_tipo := c.tipo;

  if tg_op = 'INSERT' then
    if c.situacao = 'REVOGADO' then
      raise exception 'Certificado revogado não aceita nova custódia (RN-09)' using errcode = 'P0001';
    end if;
    if c.situacao = 'VENCIDO' then
      raise exception 'Certificado vencido não pode receber nova custódia (RN-08)' using errcode = 'P0001';
    end if;
    if c.situacao = 'SUBSTITUIDO' then
      raise exception 'Certificado substituído não aceita nova custódia; use o certificado vigente' using errcode = 'P0001';
    end if;
    if exists (select 1 from zilix_colaborador where id = new.pessoa_id and situacao = 'DESLIGADO') then
      raise exception 'Colaborador desligado não pode receber custódia' using errcode = 'P0001';
    end if;
    if exists (select 1 from cert_perfil_usuario where pessoa_id = new.pessoa_id and perfil = 'ADMIN' and ativo) then
      raise exception 'Administrador não pode ser custodiante (segregação de funções)' using errcode = 'P0001';
    end if;
  end if;

  if c.tipo = 'A1' and new.equipamento_id is null then
    raise exception 'Custódia de A1 exige o equipamento em que está instalado (RN-03)' using errcode = 'P0001';
  end if;
  if c.tipo = 'A3' and new.midia_id is null then
    raise exception 'Custódia de A3 exige a mídia (token/cartão)' using errcode = 'P0001';
  end if;
  if c.tipo <> 'A3' and new.midia_id is not null then
    raise exception 'Somente A3 tem mídia física' using errcode = 'P0001';
  end if;

  -- transições de situação
  if tg_op = 'UPDATE' and new.situacao is distinct from old.situacao then
    if old.situacao in ('DEVOLVIDA','NEGADA','RECUSADA') then
      raise exception 'Custódia encerrada (%) não muda de situação', old.situacao using errcode = 'P0001';
    end if;
    if new.situacao in ('TERMO_PENDENTE','ATIVA') then
      select decisao into ap1 from cert_aprovacao where custodia_id = new.id and alcada = 1;
      select decisao into ap2 from cert_aprovacao where custodia_id = new.id and alcada = 2;
      if ap1 is distinct from 'APROVADA' or (not new.renovacao and ap2 is distinct from 'APROVADA') then
        raise exception 'Entrega sem as aprovações exigidas (RF-11)' using errcode = 'P0001';
      end if;
    end if;
    if new.situacao = 'ATIVA' and old.situacao = 'TERMO_PENDENTE' then
      select situacao into ts from cert_termo where custodia_id = new.id;
      if ts is distinct from 'ASSINADO' then
        raise exception 'Custódia só fica ativa com termo assinado (RN-04)' using errcode = 'P0001';
      end if;
    end if;
  end if;
  return new;
end $$;
create trigger cert_custodia_regras before insert or update on cert_custodia
  for each row execute function cert_custodia_regras();

-- Mídia acompanha a custódia (RF-14)
create or replace function cert_custodia_midia() returns trigger language plpgsql as $$
begin
  if new.midia_id is null then return new; end if;
  if new.situacao in ('ATIVA','EM_ATRASO','TERMO_PENDENTE') then
    update cert_midia set situacao = 'EM_USO'
     where id = new.midia_id and situacao = 'ESTOQUE';
  elsif new.situacao = 'DEVOLVIDA' and tg_op = 'UPDATE' and old.situacao <> 'DEVOLVIDA' then
    update cert_midia
       set situacao = case when new.condicao_devolucao ilike 'danific%' then 'DANIFICADA' else 'ESTOQUE' end
     where id = new.midia_id and situacao = 'EM_USO';
  end if;
  return new;
end $$;
create trigger cert_custodia_midia after insert or update on cert_custodia
  for each row execute function cert_custodia_midia();

-- RN-06: quem aprova não pode ser o custodiante
create or replace function cert_aprovacao_regras() returns trigger language plpgsql as $$
declare cu cert_custodia;
begin
  select * into cu from cert_custodia where id = new.custodia_id;
  if new.aprovador_id = cu.pessoa_id then
    raise exception 'Quem aprova a entrega não pode ser o próprio custodiante (RN-06)' using errcode = 'P0001';
  end if;
  if new.alcada = 2 and not exists (select 1 from cert_aprovacao
                     where custodia_id = new.custodia_id and alcada = 1 and decisao = 'APROVADA') then
    raise exception 'A 2ª alçada só decide depois da 1ª (RF-19)' using errcode = 'P0001';
  end if;
  if tg_op = 'UPDATE' then
    raise exception 'Decisão de alçada não pode ser alterada' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger cert_aprovacao_regras before insert or update on cert_aprovacao
  for each row execute function cert_aprovacao_regras();

-- ---------------------------------------------------------------------
-- Integração com o cadastro de colaboradores do Zilix
-- RN-07: não desligar quem tem custódia aberta
-- RN-15: mudança de departamento gera pendência de revisão
-- (Na integração real, instalar estes triggers na tabela de colaboradores do Zilix.)
-- ---------------------------------------------------------------------
create or replace function cert_colaborador_regras() returns trigger language plpgsql as $$
begin
  if new.situacao = 'DESLIGADO' and old.situacao <> 'DESLIGADO' and exists (
       select 1 from cert_custodia where pessoa_id = new.id and excluido_em is null
         and situacao in ('AGUARDANDO_1','AGUARDANDO_2','TERMO_PENDENTE','ATIVA','EM_ATRASO')) then
    raise exception 'Colaborador tem custódia de certificado em aberto: registre a devolução antes do desligamento (RN-07)'
      using errcode = 'P0001';
  end if;
  if new.departamento_id is distinct from old.departamento_id then
    update cert_custodia set revisao_pendente = true
     where pessoa_id = new.id and excluido_em is null
       and situacao in ('AGUARDANDO_1','AGUARDANDO_2','TERMO_PENDENTE','ATIVA','EM_ATRASO');
    insert into cert_alerta(tipo, custodia_id, marco, data_alvo)
      select 'REVISAO_DEPARTAMENTO', id, 'depto ' || to_char(now(),'YYYY-MM-DD HH24:MI:SS'), cert_hoje()
        from cert_custodia where pessoa_id = new.id and revisao_pendente
         and situacao in ('ATIVA','EM_ATRASO','TERMO_PENDENTE')
    on conflict do nothing;
  end if;
  return new;
end $$;
-- O trigger é criado na tabela de colaboradores: em dev, pelo 900_zilix_stub_vinculos.sql;
-- em produção, na tabela real do Zilix (ver README).

-- ---------------------------------------------------------------------
-- Parâmetros padrão (RF-26)
-- ---------------------------------------------------------------------
insert into cert_parametro(chave, valor, descricao) values
 ('alerta.vencimento.marcos', '[90,60,30,15,7,1,0]', 'Dias antes do vencimento em que o alerta é enviado (RF-22)'),
 ('alerta.vencimento.destinatarios', '["CUSTODIANTE","GESTOR_DEPARTAMENTO","GESTOR_CERTIFICADOS"]', 'Quem recebe o alerta de vencimento (RF-23)'),
 ('alerta.devolucao.destinatarios', '["CUSTODIANTE","GESTOR_DEPARTAMENTO","GESTOR_CERTIFICADOS"]', 'Quem recebe o alerta de devolução em atraso (RF-24)'),
 ('alerta.termo.destinatarios', '["CUSTODIANTE","GESTOR_CERTIFICADOS"]', 'Quem recebe o lembrete de termo não assinado (RF-25)'),
 ('alerta.ocorrencia.destinatarios', '["GESTOR_CERTIFICADOS","ADMIN"]', 'Quem recebe alerta de mídia extraviada/danificada (RN-14)'),
 ('termo.lembrete_dias_uteis', '3', 'Dias úteis até o lembrete de termo não assinado (RF-25)'),
 ('termo.escalonamento_dias_uteis', '7', 'Dias úteis até escalonar ao gestor (RF-25)'),
 ('aprovacao.sla_horas', '{"1": 24, "2": 24}', 'Prazo de resposta de cada alçada, em horas'),
 ('docusign.template_id', '""', 'Identificador do template oficial do termo no DocuSign (decisão pendente)'),
 ('termo.texto', to_jsonb(text $t$TERMO DE RESPONSABILIDADE Nº {{numero}} — CERTIFICADO DIGITAL

Eu, {{custodiante}}, CPF {{cpf}}, matrícula {{matricula}}, lotado(a) no departamento {{departamento}} ({{unidade}}), declaro ter recebido a custódia do certificado digital abaixo, de propriedade de {{empresa}}, CNPJ {{cnpj}}:

Tipo: {{tipo}} · Número de série: {{numero_serie}} · Autoridade Certificadora: {{ac}} · Validade: {{validade}}
{{detalhe_midia_equipamento}}
Custódia: {{tipo_custodia}} · Entrega: {{data_entrega}} · Devolução prevista: {{devolucao_prevista}}
Finalidade: {{finalidade}}

Comprometo-me a: (1) usar o certificado exclusivamente para a finalidade autorizada; (2) não copiar, ceder ou divulgar o certificado, sua senha ou PIN; (3) comunicar imediatamente à T.I. e ao Gestor de Certificados qualquer perda, dano ou suspeita de uso indevido; (4) devolvê-lo na data prevista ou quando solicitado, inclusive em caso de desligamento ou mudança de função.

Aprovações: 1ª alçada {{aprovador1}} · 2ª alçada {{aprovador2}}$t$), 'Texto do termo de responsabilidade (RF-12)'),
 ('privacidade.versao', '"2026-12"', 'Versão vigente do aviso de privacidade (RNF-10)')
on conflict do nothing;

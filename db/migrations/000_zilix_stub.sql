-- =====================================================================
-- STUB DO ZILIX — usar SOMENTE em desenvolvimento e testes.
--
-- O módulo de Certificados NÃO cria colaborador, departamento nem
-- equipamento: eles vêm do Zilix (especificação, seção Modelo de dados).
-- Estas tabelas imitam o mínimo que o módulo precisa. Na integração real,
-- troque-as por VIEWS com os mesmos nomes e colunas apontando para as
-- tabelas verdadeiras do Zilix (ver README, "Integração com o Zilix").
-- =====================================================================

create table if not exists zilix_departamento (
  id              serial primary key,
  nome            text not null,
  responsavel_id  integer,
  unidade         text
);

create table if not exists zilix_colaborador (
  id               serial primary key,
  nome             text not null,
  matricula        text unique,
  cpf              char(11),
  email            text not null unique,
  departamento_id  integer references zilix_departamento(id),
  unidade          text,
  cargo            text,
  gestor_id        integer references zilix_colaborador(id),
  situacao         text not null default 'ATIVO'
                   check (situacao in ('ATIVO','AFASTADO','DESLIGADO'))
);

alter table zilix_departamento
  drop constraint if exists zilix_departamento_responsavel_fk;
alter table zilix_departamento
  add constraint zilix_departamento_responsavel_fk
  foreign key (responsavel_id) references zilix_colaborador(id);

create table if not exists zilix_equipamento (
  id                    serial primary key,
  patrimonio            text unique,
  hostname              text,
  tipo                  text,
  usuario_principal_id  integer references zilix_colaborador(id),
  unidade               text
);

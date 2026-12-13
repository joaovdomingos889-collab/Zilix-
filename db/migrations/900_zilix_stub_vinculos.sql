-- =====================================================================
-- STUB DO ZILIX (somente desenvolvimento/testes): chaves estrangeiras e trigger
-- de colaborador apontando para as tabelas do stub.
-- Em produção, crie o equivalente sobre as TABELAS REAIS do Zilix (ver README).
-- =====================================================================
alter table cert_perfil_usuario add foreign key (pessoa_id) references zilix_colaborador(id),
                                add foreign key (suplente_de) references zilix_colaborador(id);
alter table cert_certificado    add foreign key (credencial_responsavel_id) references zilix_colaborador(id);
alter table cert_custodia       add foreign key (pessoa_id) references zilix_colaborador(id),
                                add foreign key (departamento_id) references zilix_departamento(id),
                                add foreign key (equipamento_id) references zilix_equipamento(id),
                                add foreign key (recebedor_id) references zilix_colaborador(id);
alter table cert_aprovacao      add foreign key (aprovador_id) references zilix_colaborador(id);
alter table cert_solicitacao    add foreign key (solicitante_id) references zilix_colaborador(id);
alter table cert_aceite_privacidade add foreign key (pessoa_id) references zilix_colaborador(id);

create trigger cert_colaborador_regras before update on zilix_colaborador
  for each row execute function cert_colaborador_regras();

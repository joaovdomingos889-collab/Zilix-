# Zilix — Módulo de Certificados Digitais

Este é o módulo do Zilix que controla os certificados digitais do Grupo Serbom (cerca de 24 CNPJs). Ele cobre o inventário, a cadeia de custódia com termo assinado, os alertas de vencimento e a trilha de auditoria. Implementa a **Especificação Funcional v1.1 (08/12/2026)**, e os identificadores RF/RN/RNF/UAT citados no código apontam para ela.

> O MVP **não** cobre uso indevido. Ele responde onde o certificado está, quando vence e quem assinou a responsabilidade. Não responde quem usou o certificado nem para quê (especificação, decisão D-01).

## O que está pronto

| Área | Requisitos | Onde |
|---|---|---|
| Empresas: CNPJ validado, hierarquia matriz/filial, importação por planilha com pré-visualização | RF-01 a RF-03 | `/empresas`, `npm run import:empresas` |
| Certificados A1/A3/nuvem, leitura automática do .pfx/.cer **em memória**, bloqueio de série duplicada, renovação, revogação e importação em lote | RF-05 a RF-10 | `/certificados` |
| Custódia: entrega, 1ª e 2ª alçada (com suplente e dispensa na renovação), termo em PDF numerado, assinatura DocuSign, devolução, transferência, contador de instalações A1 | RF-11 a RF-17, DS-01 a DS-07 | `/custodias`, `/minhas` |
| Rotina diária: situação, alertas D-90…D-0, atraso, termo sem assinatura e escalonamento | RF-21 a RF-26, RNF-17 | `npm run rotina:diaria`, `/parametros` |
| Painel com semáforo, relatórios combináveis, exportação Excel/PDF, calendário de custos | RF-27 a RF-32 | `/`, `/relatorios` |
| Log imutável, trilha por certificado, registro de acesso a dados pessoais | RF-33 a RF-35, RNF-12 | `/auditoria` |
| As 15 regras de negócio, aplicadas **no banco** (triggers e índices) e repetidas no servidor | RN-01 a RN-15 | `db/migrations/001_certificados.sql` |
| 6 perfis, com permissão verificada no servidor | Matriz de permissões | `src/lib/perms.ts` |

O que fica fora do escopo, como manda a especificação: guardar o .pfx ou a senha, interceptar o uso, emitir certificados e assinar documentos. A solicitação de uso feita pelo próprio colaborador (RF-18 a RF-20) é da Fase 2. A tabela já existe; na Fase 1 a entrega é aberta pelo Gestor e passa pelas mesmas duas alçadas.

## Stack

Next.js 15 (App Router) com TypeScript e PostgreSQL 15 ou superior. A interface é só HTML renderizado no servidor e funciona no celular. Sem ORM: o esquema está em SQL puro, para que as regras críticas fiquem no banco.

## Ver funcionando (demonstração)

Não precisa instalar banco de dados, só o **Node.js** (versão 20 ou mais nova, em https://nodejs.org).

**No Windows:** dê dois cliques em `INICIAR-DEMO.bat`. Ele instala o que falta na primeira vez e abre o navegador. Para parar, feche a janela preta.

**Pelo terminal (qualquer sistema):**

```bash
npm install
npm run demo
```

Depois abra **http://localhost:3000**. Escolha um usuário de teste na tela de login. Para experimentar o upload, use os certificados **falsos** gerados em `.demo/certificados-de-teste/` (senha `1234`). Os dados ficam na pasta `.demo/`; apague essa pasta para começar do zero. Para parar, aperte **Ctrl+C**.

Sugestão de roteiro: entre como **Gustavo** (Gestor), cadastre um certificado e registre a entrega para a Maria, aprovando a 1ª alçada. Saia, entre como **Diana** (Diretoria) e aprove a 2ª. Saia, entre como **Maria**, abra **Minhas custódias** e assine o termo. Volte como Gustavo e veja o **Painel**.

## Rodar localmente

```bash
npm install
cp .env.example .env.local        # ajuste DATABASE_URL; para dev use AUTH_MODE=dev e DOCUSIGN_MODE=simulado
npm run db:seed                   # cria o esquema, pessoas fictícias e 3 empresas de exemplo (APAGA o banco)
npm run dev                       # http://localhost:3000 — escolha um usuário de teste no login
npm test                          # roteiro de UAT automatizado (usa o banco DATABASE_URL_TEST)
```

No modo `DOCUSIGN_MODE=simulado`, o custodiante assina o termo numa tela local, em **Minhas custódias > Assinar**.

Usuários de teste do seed: Ana (Admin/T.I.), Gustavo (Gestor de Certificados), Diana (Aprovadora Final), Sérgio (suplente da Diana), Aurélio (Auditor), João e Maria (colaboradores do Fiscal).

## Cadastrar os certificados reais

O sistema começa vazio. Para fazer a carga inicial:

1. **Empresas:** preencha `modelos/modelo-empresas.xlsx` com os 24 CNPJs e importe em **Empresas > Importar planilha**. Antes de gravar aparece a pré-visualização com os erros.
2. **Certificados A1:** em **Certificados > Importar em lote**, selecione todos os .pfx e informe a senha. A empresa é identificada pelo CNPJ do certificado, e o resultado sai por arquivo (sucesso, duplicado ou falha). Os arquivos são lidos em memória e **não ficam no servidor**.
3. **Certificados A3:** use **Certificados > Cadastrar**, informe os dados (ou suba o .cer exportado do token) e o número de série da mídia.
4. **Custódias atuais:** em cada certificado, use **Registrar entrega** para quem está com ele hoje. A entrega passa pelas alçadas e o termo vai para assinatura, o que regulariza os termos retroativamente.
5. Em **Usuários**, atribua os perfis reais e **nomeie o suplente da 2ª alçada**.

## Integração com o Zilix e publicação

O módulo foi escrito para morar dentro do Zilix, não ao lado dele.

**Pessoas, departamentos e equipamentos vêm do Zilix.** O arquivo `db/migrations/000_zilix_stub.sql` cria três tabelas que imitam o Zilix e serve só para desenvolvimento. No banco real:

1. Crie três **views** com os nomes e as colunas que o módulo usa, apontando para as tabelas verdadeiras do Zilix: `zilix_colaborador`, `zilix_departamento` e `zilix_equipamento`. As colunas são as de `000_zilix_stub.sql`. Os campos de situação devem vir como `ATIVO`, `AFASTADO` ou `DESLIGADO`.
2. Rode as migrações sem o stub: `SKIP_ZILIX_STUB=1 npm run db:migrate`. Isso foi testado com as três views no lugar do stub.
3. Na **tabela real** de colaboradores do Zilix, crie o trigger equivalente ao `cert_colaborador_regras`, que está em `001_certificados.sql` e é instalado no stub por `900_zilix_stub_vinculos.sql`. Troque `new.situacao`, `new.departamento_id` e `new.id` pelos nomes reais das colunas. É esse trigger que bloqueia o desligamento de quem tem custódia aberta (RN-07) e marca a revisão quando a pessoa muda de departamento (RN-15).
4. Se quiser integridade referencial, crie as chaves estrangeiras de `900_zilix_stub_vinculos.sql` apontando para as tabelas reais.

**Interface:** há duas formas de entrar no Zilix.

- **Dentro do mesmo projeto**, se o Zilix também for Next.js: copie `src/app/*` para `src/app/certificados/*` do Zilix e `src/lib/*` para uma pasta do Zilix. O item de menu "Certificados" aponta para `/certificados`.
- **Como aplicação separada no mesmo domínio**, para qualquer stack do Zilix: publique este projeto atrás do mesmo proxy, num caminho como `zilix.serbom.com.br/certificados` (configure `basePath: '/certificados'` em `next.config.mjs`) ou num subdomínio, e adicione o item de menu "Certificados" no Zilix com o link. O login é o mesmo SerId, então o usuário não percebe a troca.

**Publicação em produção:**

```bash
npm ci && npm run build
SKIP_ZILIX_STUB=1 npm run db:migrate
npm start                      # porta 3000, atrás do proxy HTTPS do Zilix
```

Agende a rotina diária, que é idempotente:

```
CRON_TZ=America/Sao_Paulo
0 6 * * *  cd /opt/zilix-certificados && npm run rotina:diaria >> /var/log/zilix-cert-rotina.log 2>&1
```

## Variáveis de ambiente

A lista completa está em `.env.example`. As principais:

| Variável | Para quê |
|---|---|
| `DATABASE_URL` | PostgreSQL |
| `APP_URL` | Endereço público, usado nos links dos e-mails e no retorno do SSO e do DocuSign |
| `SESSION_SECRET` | Assina o cookie de sessão (`openssl rand -hex 32`) |
| `AUTH_MODE`, `OIDC_*` | Login pelo SerId via OpenID Connect. `dev` só em desenvolvimento |
| `SMTP_*` | E-mail dos alertas. Sem `SMTP_HOST`, os e-mails vão para o log |
| `DOCUSIGN_*` | Mesmas credenciais da integração do ImobGest/Ativa |
| `STORAGE_DIR` | Pasta privada dos termos gerados e assinados |

Nenhum segredo fica no repositório (RNF-09). O `.gitignore` também bloqueia `*.pfx` e `*.p12`.

## DocuSign

`src/lib/servicos/docusign.ts` isola a integração. Ao ligar em produção:

1. Troque `autenticar()` pela função de token já usada no ImobGest/Ativa.
2. Eleja o **template oficial** do termo e grave o ID em **Parâmetros > docusign.template_id**. Os campos preenchidos são: `empresa`, `cnpj`, `tipo`, `numero_serie`, `validade`, `custodiante`, `departamento`, `equipamento` e `prazo_devolucao`. Sem template, o sistema envia o PDF que ele mesmo gera, com o campo de assinatura.
3. Cadastre no DocuSign Connect o webhook `https://<APP_URL>/api/docusign/webhook` com HMAC, e informe a chave em `DOCUSIGN_WEBHOOK_HMAC_KEY`.

## Segurança

O que está implementado:

- Arquivo .pfx processado em memória e zerado depois da leitura. Senha e PIN nunca são guardados.
- Permissão verificada no servidor em toda página e ação, e as regras repetidas no banco.
- Log de auditoria só aceita inserção (trigger bloqueia UPDATE, DELETE e TRUNCATE).
- Exclusão física proibida em todas as tabelas do módulo.
- CPF mascarado, exceto para Admin e Auditor. Acesso a dados pessoais registrado.
- Sessão expira após 30 minutos sem uso. Admin e Gestor sem segundo fator são recusados. Cookies `httpOnly`. HSTS e outros cabeçalhos de segurança configurados.

Pendências **antes da produção**:

- **Revisão de segurança por alguém que não construiu o módulo.** A especificação exige.
- Confirmar o claim de MFA do SerId (`OIDC_MFA_CLAIM`) e se é o SerId que faz o bloqueio após 5 tentativas (RNF-08).
- Cifrar em repouso: ativar a criptografia do volume ou do banco (RNF-05) e restringir `STORAGE_DIR`.
- Em produção, criar um usuário de banco para a aplicação **sem** permissão de UPDATE ou DELETE em `cert_auditoria`, além do trigger.
- Backup diário com teste de restauração documentado (RNF-16).
- Substituir o texto do aviso de privacidade (`/privacidade`) pelo aviso padrão do Grupo.

## Testes

`npm test` executa automaticamente os casos **UAT-01 a UAT-18** e as regras de negócio (31 testes). UAT-19 e UAT-20 são de interface e precisam ser feitos à mão pela área:

- **UAT-19:** abrir no celular, consultar um certificado e assinar um termo.
- **UAT-20:** a partir do Painel ou da busca em Certificados, chegar em menos de 30 segundos à tela que mostra custodiante, validade e termo assinado.

## Decisões pendentes da Diretoria e das áreas

As propostas abaixo foram aceitas como ponto de partida em 12/12/2026. O detalhe está no documento de validação.

- Template oficial do DocuSign. Hoje existem 8 versões na conta.
- Suplente e SLA de cada alçada. O prazo já pode ser configurado em Parâmetros.
- Protocolo e claims do SerId.
- Prazo de retenção de logs e termos (proposta: 5 anos).
- Qual time mantém o módulo e quem faz a revisão de segurança.

# 18 — Perfis de acesso

## O problema

O papel (`Role`) era a única fonte de autorização: `agent`, `manager`, `tenant_admin`,
`super_admin`. Um enum fechado não cobre a realidade dos clientes — uma farmácia tem três
gerentes no mesmo nível, outra não tem gerente nenhum e precisa de um **atendente líder**
que enxerga a equipe sem mexer na conta.

## O desenho

O papel continua existindo, mas decide só duas coisas:

1. quem é o **dono do sistema** (`super_admin`), que passa por qualquer checagem porque é
   ele quem dá suporte entrando como o cliente;
2. o conjunto **inicial** de permissões, para quem ainda não tem perfil.

Quem autoriza é o **perfil de acesso** (`AccessProfile`), que cada cliente monta.

### Catálogo (`packages/shared/src/permissions.ts`)

Lista **fechada** de permissões (a fonte é o arquivo acima). Perfil nunca guarda permissão que o código não conheça —
senão vira texto livre no banco e ninguém mais sabe o que autoriza o quê.

| Grupo | Permissões |
|---|---|
| Atendimento | `conversations.view_all`, `conversations.transfer_any`, `conversations.take_over` ([assumir de outra pessoa](#assumir-atendimento-de-outra-pessoa); padrão só do Administrador), `conversations.switch_number` ([trocar o número de envio](troca-de-numero.md), API oficial; padrão de Administrador, Gerente e Atendente), `conversations.internal_note`, `conversations.edit_message`, `conversations.delete_message`, `conversations.delete_chat`, `conversations.close_internal`, `conversations.view_deleted`, `conversations.schedule_message`, `contacts.edit`, `contacts.import_export` |
| Conteúdo | `tags.manage`, `quick_replies.manage`, `flows.manage`, `variables.manage`, `agenda.manage`, `campaigns.manage` |
| Tickets | `tickets.create`, `tickets.handle`, `tickets.view_all`, `tickets.manage` — ver [Tickets internos](tickets.md#quem-vê-e-quem-atua) |
| Gestão | `reports.view`, `reviews.manage` ([feedback](feedback-de-atendimento.md); padrão de Administrador e Gerente), `team.manage`, `profiles.manage`, `settings.manage`, `internal_chat.audit` |
| Conta | `numbers.manage`, `billing.manage` |

`DEFAULT_PERMISSIONS` reproduz **exatamente** o acesso que cada papel já tinha antes dos
perfis. Em particular, `agent` inclui `quick_replies.manage` e `reports.view`: nenhum dos dois
era restrito, e tirá-los na migração seria perder acesso sem ninguém pedir. Depois disso,
`agent` ganhou `conversations.internal_note` (passagem de bastão entre atendentes): a migration
`agent_internal_note` acrescenta a permissão aos perfis "Atendente" padrão **não editados**
(`customized = false`); perfil editado pelo cliente fica como está. Do mesmo jeito, `agent` ganhou
`conversations.transfer_any`, `conversations.schedule_message` e `numbers.manage` (migration
`agent_default_permissions`) — o padrão do atendente hoje é: transferir/devolver atendimento de
outra pessoa, nota interna, editar mensagem, agendar mensagem, editar ficha do contato, respostas
rápidas, relatórios e números de WhatsApp. As três de apagar
(`delete_message`, `delete_chat`, `view_deleted`) entraram do mesmo jeito nos perfis padrão Gerente e
Administrador (migration `message_delete`) — regras em [Apagar mensagens](apagar-mensagens.md).
`variables.manage` (variáveis da empresa) idem, nos perfis padrão Gerente e Administrador não
editados (migration `global_variables`) — ver [Variáveis](variaveis.md).
`conversations.close_internal` (encerrar com "Não gerar relatório", fora dos relatórios) idem, nos
perfis padrão Gerente e Administrador não editados (migration `close_internal_audit`); o atendente
fica sem, para não "limpar" do relatório o atendimento demorado ou perdido — ver
[Encerramento interno](06-modelo-de-dados.md#encerramento-interno).
`internal_chat.audit` (ler qualquer conversa do chat interno) entrou só no perfil padrão
Administrador não editado (migration `ignored_contacts_internal_chat`) — ver [Chat interno](chat-interno.md).

### Papel `partner` (VogoPartner)

Login de parceiro ([37](37-vogopartners.md)): sem cliente próprio e **sem permissão de cliente** (`permissionsOf` devolve lista vazia). Só entra nas rotas marcadas com `@PartnerOk()` — lista explícita no `TenantGuard`, porque `@NoTenantOk` sozinho abriria ao parceiro qualquer rota de dono que tivesse esquecido o `@Roles`. Ao "entrar" num cliente dele vira admin daquele cliente (token com `impersonatorId` **e** `prt`); os poderes de dono "entrando como" (ritmo de envio, custo da linha, falar como Suporte) usam `isOwnerSession()`, que exclui o parceiro.

## Como é aplicado

**`JwtAuthGuard`** resolve a lista a cada requisição e deixa em `user.permissions`.

As permissões **não vão no token** de propósito: se fossem assinadas, tirar o acesso de alguém
só valeria quando o token expirasse — 15 minutos entrando onde já não deveria. O custo é uma
consulta por requisição, amortizada por um cache de 15s (`PermissionsService`), limpo inteiro
quando um perfil ou um vínculo muda.

**`@RequirePermission('x')` + `PermissionsGuard`** substituem `@Roles` onde a regra é "o que
pode fazer". `@Roles('super_admin')` continua onde a regra é "quem é" (área do dono).
`@RequirePermission('a', 'b')` aceita quem tiver **qualquer** delas (ex.: criar variável da
empresa com `variables.manage` ou `flows.manage`).

**Dentro dos services.** As regras de conversa viviam como `role !== 'agent'` espalhadas pelo
`conversations.service.ts` — quem vê os atendimentos da equipe, quem transfere os dos outros,
quem escreve nota interna. Elas agora leem permissão. **Sem isso o "atendente líder" não
existiria**: trocar só os decorators dos controllers o deixaria vendo apenas os próprios
atendimentos.

### Assumir atendimento de outra pessoa

Sem permissão, conversa **em atendimento com outra pessoa** trava o envio: só nota interna (cadeado)
ou transferir para si. Com `conversations.take_over` a trava some para quem tem:

- O composer fica aberto, com a faixa "**Fulano** está atendendo. Se você responder, o atendimento
  passa para você" e o botão **Assumir agora**.
- **Responder assume**: a mensagem sai e a conversa passa a ser de quem escreveu (`assigneeId`). O
  mesmo vale para "Assumir agora" (`POST /conversations/:id/claim`, que com a permissão aceita
  conversa com dono) e para abrir conversa pelo "Nova conversa" num contato que está com outra pessoa.
- Reagir a mensagem também é liberado (reagir não assume).
- Cada troca grava no histórico um evento `transferred` (ator = alvo = quem assumiu) com o motivo
  "Assumiu o atendimento de Fulano (respondendo | pelo botão)" — aparece na auditoria do atendimento.
- A troca é atômica: só acontece se a conversa ainda está com quem estava; se mudou de mãos no meio,
  o envio falha e pede para abrir de novo. Feedback com trava pendente
  ([feedback](feedback-de-atendimento.md#trava)) também barra o "Assumir agora".
- Não passa pela trava da fila (não está tirando ninguém da fila) e não muda contato isento nem
  grupo, que já não têm dono que trave.

Padrão: **Administrador** (todas as permissões; a migration `take_over_permission` acrescenta ao
perfil padrão de Administrador de todo cliente, editado ou não, porque a permissão não existia).
Gerente, Atendente e perfis próprios recebem em **Configurações → Perfis de acesso**.

## Regras que protegem o cliente de si mesmo

| Regra | Por quê |
|---|---|
| Sem perfil → vale o padrão do papel | ninguém perde acesso na migração |
| Perfil vazio concede **nada** | voltar ao padrão daria mais acesso do que o admin marcou na tela |
| Ninguém concede o que não tem (`grantable`) | senão quem tem `profiles.manage` cria um perfil com `billing.manage` e vira dono da conta |
| Administrador não é excluível nem renomeável | é a âncora de recuperação da conta |
| Gerente/Atendente padrão podem ser renomeados e excluídos | o cliente adapta ao vocabulário dele ("Porteiro", "Supervisor"); a identidade é `systemRole` (`manager`/`agent`), não o nome |
| Excluir perfil com gente dentro devolve essas pessoas ao padrão do papel | `onDelete: SetNull`; a tela mostra quantas pessoas serão afetadas antes de confirmar |
| Perfil padrão excluído não volta sozinho | a ausência é escolha do cliente; `GET /profiles` só realinha ao catálogo os que existem |

A tela desabilita as caixas que o editor não pode conceder, mas **a API corta de novo**: a
tela é conveniência, não segurança.

Na Equipe, cada perfil é um cartão (`components/settings/AccessProfiles.tsx`): pessoas no perfil,
"N de 25 permissões" (ou "Acesso total"), uma barra por área (Atendimento, Conteúdo, Gestão, Conta)
e "Ver permissões" com a lista por extenso. O editor agrupa as permissões por área, com contador,
"Marcar área" e "Marcar todas / Limpar" — o marcar em bloco só mexe no que o editor pode conceder.

## API

| Método | Rota | Permissão | Descrição |
|---|---|---|---|
| GET | `/profiles` | — | Lista (com `systemRole`); realinha ao catálogo os padrão não editados |
| GET | `/profiles/catalog` | — | Catálogo + permissões de quem pediu |
| POST | `/profiles` | `profiles.manage` | Cria (filtra por `grantable`). `accessTemplate?` = [acesso padrão](#acesso-padrão-do-perfil) |
| PATCH | `/profiles/:id` | `profiles.manage` | Edita (filtra por `grantable`). `accessTemplate`: objeto grava, `null` tira |
| POST | `/tenants/me/profiles/:id/apply-access` | `team.manage` | Reaplica o acesso padrão em quem tem o perfil → `{ applied }` |
| DELETE | `/profiles/:id` | `profiles.manage` | Exclui (recusa só o Administrador) |
| PATCH | `/tenants/me/agents/:id` | `team.manage` | `profileId` vincula; `""` desvincula. `name`: admin da conta renomeia qualquer pessoa; gerente, só atendentes. `email`/`role` (`agent`\|`manager`): mesma regra de alcance, `role` só pelo admin; revogam as sessões e invalidam o cache de permissões |
| POST | `/tenants/me/agents/bulk` | `team.manage` | Cadastro em massa: `{ profileId?, people: [{ name, email, profileId? }] }` (1–50) — ver [Cadastro em massa](#cadastro-em-massa) |
| PATCH | `/auth/me` | — | `{name}`: cada um edita o próprio nome (Configurações → Meu perfil) |

## Interface

**Equipe** ganhou a seção **Perfis de acesso** e a coluna "Papel" virou **Perfil de acesso**,
com seletor por pessoa. `useCan('x')` esconde o que a pessoa não pode fazer.

### Cadastro em massa

**Equipe → Adicionar várias**: uma tabela com uma linha por pessoa — **nome, e-mail e perfil de
acesso de cada uma**. "Adicionar linha" cria outra já no perfil da última (cadastrar 5 atendentes
seguidos não pede 5 escolhas). **Colar de uma planilha** preenche a tabela: uma pessoa por linha,
separada por tab, `;` ou `,`, em qualquer ordem — o e-mail é achado pelo `@`, o perfil pelo nome
(sem diferenciar acento/maiúscula: "gerente" = "Gerente"), o resto é o nome; sem perfil
reconhecido, entra no da última linha. Cada campo só acusa (falta o nome / falta o e-mail / e-mail
inválido) **depois que a pessoa sai dele** ou ao clicar em Convidar — digitando, nunca; linha
colada já vem conferida. Com linha errada, Convidar não envia e marca todas; linha vazia é ignorada.

Sempre **por convite** (e-mail + link copiável, que aparece na lista de links da Equipe, um por
pessoa). Mesmas regras do cadastro individual, **por pessoa**: perfil do cliente, sem
Administrador, sem dar permissão que quem cria não tem, gerente não cria gerente.

API: `people: [{ name, email, profileId? }]`; `profileId` do lote vale para quem não trouxer o
seu. Cada linha é independente: e-mail já usado na plataforma ("E-mail já cadastrado"), repetido
na lista ("Repetido na lista", sem diferenciar maiúsculas) ou perfil que não pode ser dado volta
como erro daquela linha, e as demais são criadas. O limite de usuários do plano (`maxAgents`) é
conferido para o **lote inteiro antes de criar qualquer uma** — passou, nada é criado. Na tela,
ficam só as linhas que deram erro, com o motivo, para corrigir e mandar de novo. Até 50 por vez;
convites saem em sequência.

## Perfis na criação do cliente

`POST /tenants` já cria os três perfis padrão na mesma transação, cada um com seu `systemRole`
(migration `20270106000000_access_profile_system_role` preencheu os existentes pelo nome).
`POST /tenants/me/agents` aceita `profileId`: o perfil define o acesso e o papel técnico é derivado
dele (perfil padrão de gerente → `manager`; qualquer outro → `agent`). Com um **modelo de perfil**, Gerente/Atendente vêm com a matriz do modelo
(`customized`) e membros novos entram no perfil do papel — ver [20](20-modelos-de-perfil.md).

**Editar uma pessoa já criada** (lápis na Equipe) mostra o mesmo seletor **Perfil de acesso** da
criação, no lugar do antigo "Papel". `PATCH /tenants/me/agents/:id` com `profileId` passa pela mesma
validação da criação: o perfil tem de ser deste cliente, não pode ser o de admin e não pode ter
permissão que quem edita não tem. Gerente também não atribui perfil de gerente. O papel técnico
acompanha o perfil; quando muda (atendente ↔ gerente), as sessões da pessoa são encerradas, porque o
papel vai no token. A tela de **Acesso** usa o mesmo endpoint e segue a mesma regra.

## Próximo passo

Restrição por número (item 7 de [16](16-lacunas-primeiro-cliente.md)) encaixa aqui: é escopo
de dados, não ação, então provavelmente vira um campo do vínculo usuário↔número e não uma
permissão do catálogo.

## Restrição por número (escopo de dados)

Permissão é **ação**; "quais números esta pessoa atende" é **escopo de dados**. Por isso não
entrou no catálogo: `numbers.manage` ("pode configurar números") é outra coisa, e misturar as
duas faria um perfil chamado "atendente da filial Centro" que, ao ser reaproveitado em outro
cliente, restringiria as pessoas erradas.

Vive na tabela `user_numbers` (vínculo usuário↔número) e na tela de **Equipe**, no ícone de
telefone ao lado de cada pessoa. Só aparece quando o cliente tem **dois ou mais números** —
com um só não há o que escolher.

### A regra central

**Nenhum número marcado = opera todos.** Esse é o estado de quem nunca foi restringido e do
cliente com um número só. Se vazio significasse "nenhum", o primeiro deploy trancaria a
equipe inteira para fora do atendimento. `number-scope.ts` existe para essa regra ficar num
lugar só, testada.

### Onde é aplicado

| Ponto | Comportamento |
|---|---|
| Lista de conversas e contadores | filtradas pelos números da pessoa |
| Filtro por número na tela | interseccionado com o escopo; pedir um número que não opera devolve lista vazia, nunca ignora o pedido |
| Qualquer rota `/conversations/:id/…` | `ConversationScopeGuard` |
| Lista de números (`GET /numbers`) | só os números da pessoa: o seletor "Todos os números" das conversas e os demais seletores (agendadas, Kanban, transmissões, nova conversa) nem mostram os outros |

O guard responde **404, não 403**: um 403 confirmaria que a conversa existe, e para quem não
pode vê-la ela não deveria ser distinguível de uma inexistente. Ele fica no controller, em um
ponto só, porque são dez rotas `:id` hoje e vão aparecer mais — a que esquecessem de checar
seria o furo.

O dono do sistema nunca é restringido: é ele quem dá suporte entrando como o cliente.

### Número reservado

"Nenhum marcado = todos" tinha um furo: cadastrar o número do gerente (ou da administração)
deixava esse número visível para toda a equipe sem marcação, até alguém lembrar de restringir
cada pessoa. Agora o número pode ser **reservado** (Números → caixa "Reservado", só o admin da
conta; a API recusa os demais com 403):

| Quem | Vê o número reservado? |
|---|---|
| Marcado nele em Equipe | sim |
| Sem marcação nenhuma (atendente, gerente) | **não** — opera todos os **não** reservados |
| Admin da conta sem marcação | sim (responde pela conta) |
| Dono do sistema / entrando como | sim |

A regra vive em um ponto só: `PermissionsService.scope` troca o "vazio" pela lista dos números
abertos (`openNumbersOf`, cache de 15 s limpo ao reservar, criar ou excluir número). Daí em diante
tudo que já respeitava o escopo (lista e contadores, `ConversationScopeGuard`, `GET /numbers`,
transferência, fila, redistribuição, relatórios, contatos) respeita o reservado sem código novo. Só o
bloco **Distribuidor** do fluxo tem consulta própria e foi ajustado. Todos os números reservados e a
pessoa sem marcação = nenhum número (`NO_NUMBER`), nunca "todos".

`linkedNumberIds` (no `AuthUser`) guarda o que está marcado em Equipe sem esse recorte: é ele que
decide se quem cadastra um número novo passa a operá-lo (só quem já é restrito). Efeito colateral
consciente: o relatório diário por e-mail é "do cliente inteiro", então quem não vê o reservado deixa
de recebê-lo.

Banco: `whatsapp_numbers.reserved` (migration `20270208000000_reserved_numbers_default_filter_release_away`).

### Número padrão (filtro ao abrir)

A tela de conversas abre filtrada nos números padrão da pessoa (`users.defaultNumberIds`, vários
permitidos). Ex.: o concierge opera Portaria e Concierge, mas entra vendo só Concierge; troca para
"Todos" quando precisa.

- Onde configura: **Equipe → Números → "Abre filtrado"** (estrela ao lado de cada número que a
  pessoa opera; vale para qualquer um da equipe, inclusive admin, porque não dá nem tira acesso), ou
  a própria pessoa no filtro das conversas → **Salvar como meu padrão** (`PUT /tenants/me/default-numbers`).
- Quando aplica: no login, e sempre que o filtro guardado no navegador for de outra pessoa
  (computador compartilhado da portaria). Quem não tem padrão entra em "Todos os números". O filtro
  guardado diz de quem é (`numbersFor` no store `atendo-ui`, v2).
- Só vale o que a pessoa ainda opera: `/auth/me` devolve `defaultNumberIds` já cruzado com o escopo.
- O filtro das conversas agora aceita **vários números** (`numberId=a,b` em `GET /conversations` e
  `/conversations/counts`; `narrowTo` cruza cada um com o escopo).

### Departamentos (outro escopo de dados)

Mesmo desenho, em `auth/department-scope.ts` + `user_departments`: sem departamento = vê tudo; participante de algum (que não seja admin da conta) vê o seu alcance + os sem departamento — o gestor (`conversations.view_all`) alcança também os departamentos abaixo do dele, nunca os de cima ([Hierarquia](departamentos.md#hierarquia)). Os números de departamentos fora do alcance também saem da lista dela. Aplicado nos mesmos pontos da tabela acima. Detalhes em [Departamentos](departamentos.md).

## Onde cada permissão aparece na tela

A API sempre recusou o que o perfil não permite — o problema era a **tela continuar oferecendo**: a pessoa clicava, batia num 403 e parecia defeito do sistema. Auditoria feita permissão a permissão:

| Permissão | Na tela |
|---|---|
| `conversations.view_all` | aba "Atendendo" vs "Minhas", seletor de atendente na lista |
| `conversations.transfer_any` | menu Transferir/Devolver no cabeçalho do chat |
| `conversations.internal_note` | modo nota interna |
| `conversations.edit_message` | lápis no hover de qualquer mensagem de texto enviada — própria, de colega, do celular ou do robô (na fila sempre; enviada até 15 min, só Evolution) — [Editar mensagens](editar-mensagens.md). Ligada nos três perfis padrão (migration `edit_message`) |
| `conversations.delete_message` | lixeira no hover de qualquer mensagem (sem ela, só nas próprias com menos de 2 dias) |
| `conversations.delete_chat` | botão "Limpar histórico" no cabeçalho do chat |
| `conversations.close_internal` | caixa "Não gerar relatório" nos modais de encerrar (individual e em massa) |
| `conversations.view_deleted` | olho no aviso "Mensagem apagada por…" para ver o original |
| `conversations.schedule_message` | relógio na barra do campo (agendar) e o X de cancelar na faixa de agendadas. Vendido à parte: no padrão só o Administrador tem ([Agendamento de mensagens](agendamento-de-mensagens.md)) |
| `contacts.edit` | ficha do contato fica só de leitura, com o motivo escrito |
| `contacts.import_export` | item **Contatos** some do menu (importar/exportar planilha). Padrão: Administrador e Gerente — a base inteira numa planilha é dado sensível. A migração `20261220020000_transfer_message_contacts_io` deu a permissão aos perfis padrão não editados |
| `tags.manage`, `flows.manage`, `agenda.manage`, `team.manage`, `reports.view`, `billing.manage` | item somem do menu lateral; `reports.view` também barra a rota direta |
| `quick_replies.manage` | botões de editar em /respostas |
| `numbers.manage` | botões em Números e o atalho em Configurações |
| `settings.manage` | horário de funcionamento e fluxos padrão |
| `variables.manage` | seção "Variáveis globais" em Configurações (editar/excluir) e o "+ Criar nova variável global" nos menus de variável — este também aparece para `flows.manage` (listar/inserir é de todos) |
| `profiles.manage` | edição de perfis |
| `campaigns.manage` | ainda sem tela (módulo sem interface) |

**Três checagens usavam o papel em vez da permissão** (`role !== 'agent'`) e foram trocadas: ver a fila da equipe, transferir e nota interna. Era o que impedia um "atendente líder" com perfil personalizado de enxergar a equipe — e o que deixava um gerente continuar vendo depois de o acesso ser retirado.

## Tela de acesso

Pedido de 11/11/2026: "todo tipo de delegação de acesso deve ser centralizado num canto só". Antes
eram quatro lugares (perfil na Equipe, números num modal, participantes em Configurações →
Departamentos, "quem recebe" em Números). Agora é **Equipe → Acesso** de cada pessoa
(`components/settings/AccessModal.tsx`; clicar no perfil, nos departamentos ou nos números da linha
abre a mesma janela):

| Bloco | O que define | Grava |
|---|---|---|
| 1. O que pode fazer | perfil de acesso (lista de ações); botão **Acesso total** marca todos os números (inclusive reservados), tira os departamentos e escolhe um perfil que vê todas as conversas | `profileId` |
| 2. Números | por número: **Vê** (todos — menos reservados — ou só os marcados), **Abre filtrado** (estrela) e **Recebe auto.** (só o admin da conta) | `numberIds`, `defaultNumberIds`, `receiveNumberIds` |
| 3. Departamentos | setores da pessoa | `departmentIds` |

Tudo vai num `PATCH /tenants/me/agents/:id`. `receiveNumberIds` é a visão por pessoa da lista por
número (`number_receivers`, onde vazio = todos que veem): desmarcar num número sem lista cria a lista
com todos que veem menos ela; tirar o único da lista também (vazia voltaria a incluí-la); número que
ela não vê fica de fora da conta. Administrador da conta: só "abre filtrado" (o resto é acesso total).

Trocar o perfil no bloco 1 para um que tem [acesso padrão](#acesso-padrão-do-perfil) mostra **Aplicar**,
que preenche os blocos 2 e 3 com o padrão (ainda é preciso salvar).

Os outros lugares viraram **só leitura** com link para cá: participantes em Configurações →
Departamentos e "Recebe automaticamente" em Números. Continuam fora desta tela o que é do **número**
(Reservado, departamento das conversas) e da **empresa** (empresas/unidades).

## Acesso padrão do perfil

Pedido de 11/11/2026: "sempre que for mexer em regra escalável tem que ser replicada em perfil, para
criar em massa — se eu tiver que configurar isso tudo na mão acaba com minha escala". **Regra do
projeto**: toda configuração de acesso por pessoa precisa existir também no acesso padrão do perfil.

`access_profiles.accessTemplate` (JSONB, migration `20270214000000_profile_access_template`; null =
sem padrão, como antes). Formato em `tenants/access-template.ts`:

| Campo | Na tela de Acesso |
|---|---|
| `allNumbers` / `numberIds` | Vê (todos menos reservados / só os marcados) |
| `defaultNumberIds` | Abre filtrado |
| `receiveAll` / `receiveNumberIds` | Recebe auto. — `receiveAll` = de tudo que vê, inclusive números criados depois |
| `departmentIds` | Departamentos |

- **Onde se define**: Equipe → Perfis de acesso → editar → caixa **Acesso padrão** (mesma tabela da
  tela de Acesso, `components/settings/AccessGrid.tsx`). Recebe auto. só o admin da conta define (para
  os demais a API mantém o que estava). O Administrador não tem padrão (vê tudo).
- **É cópia, não vínculo**: aplicado, vira o acesso da pessoa, que pode ser ajustado sem mexer no
  perfil; mudar o perfil não muda quem já o tem.
- **Quando se aplica** (`applyProfileAccess` em `tenants.module.ts`):
  - ao criar a pessoa — individual (com senha ou convite) e [em massa](#cadastro-em-massa);
  - na tela de Acesso, ao trocar para o perfil → botão **Aplicar**;
  - **Reaplicar** no cartão do perfil → todas as pessoas do perfil (confirma antes: substitui os ajustes
    individuais). Gerente só reaplica em atendentes; dono do sistema fica de fora.
- **Duplicar** (ícone de cópia no cartão do perfil): abre "Duplicar perfil" com nome "X (cópia)",
  descrição, permissões e acesso padrão copiados; salva como perfil novo (`POST /profiles`). A API corta
  as permissões que quem duplica não pode conceder. A cópia é um perfil comum (sem `systemRole`): quem
  for criado nela tem papel técnico `agent`, mesmo copiando o Gerente — o que vale são as permissões.
- Ids velhos (número excluído, departamento apagado) são ignorados, nunca erro. Recebimento que deixaria
  um número sem ninguém é pulado em vez de travar o cadastro.

## Quais números cada pessoa atende

Fica em **Equipe → coluna Números**. Nenhum marcado = **todos**, que é o padrão de quem nunca foi restringido.

Antes isto era um ícone de telefone solto na coluna de ações **que sumia quando o cliente tinha menos de dois números** — ou seja, a funcionalidade existia no banco e não tinha como ser configurada por quem tem um número hoje e dois amanhã. Agora é coluna com o resumo escrito.

Isto é **escopo de dados, não permissão**: "pode configurar números" (`numbers.manage`) é outra coisa, e nenhuma permissão restringe por número.

## Gestão da conexão do número

`numbers.manage` diz **se** a pessoa mexe em números; o escopo de números diz **em quais**.
Conectar (QR Code), reconectar, desconectar, trocar provider, editar, sincronizar agenda e
excluir passam pelos dois (`canManageNumber` em `number-scope.ts`):

| Quem | Gerencia |
|---|---|
| Admin da conta (`tenant_admin`) e dono entrando como cliente | qualquer número da conta, mesmo se restringido no atendimento |
| Demais com `numbers.manage` | só os números que operam (nenhum marcado = todos) |
| Sem `numbers.manage` | nenhum |

Quem é restrito e cadastra um número novo passa a operá-lo automaticamente — senão perderia o
QR do número que acabou de criar. `GET /numbers` devolve `manageable` por número e a tela de
Números só mostra os botões de gestão onde a API vai aceitar.

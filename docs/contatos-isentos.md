# Contatos isentos ("não gera relatório")

Lista, por cliente, de telefones cujos atendimentos **não entram em relatório**: diretoria,
fornecedores, o celular da própria loja. A conversa segue o **atendimento normal** — Aguardando →
Atendendo (com dono) → Encerrado —, mas fica fora de todo relatório de desempenho, não aciona
automação nem pesquisa e encerra sem resultado. Na tela aparece com o selo **Sem relatório**.

Até 27/10/2026 o isento virava "chat livre" (sempre aberto, sem dono, fora da fila). Mudou a pedido
do cliente: "se o número está aguardando atendimento e é marcado como não gera relatório, ele não pode
mudar de status ou fila por ser marcado — aguardando continua aguardando até que comecem a atender".
**Chat livre** (aberto, sem dono, fora da fila) ficou só para **grupo** ([Grupos](grupos.md)) e para as
conversas isentas marcadas antes da mudança que ainda estão abertas sem dono (`LIVRE` na API,
`isFreeChat` no front).

## Regras

| Regra | Onde |
|---|---|
| Na entrada (`InboundService.ingestInbound`), o telefone do remetente é conferido na lista **com e sem o nono dígito** (`phoneVariants`) | `ignored-contacts/ignored-contacts.ts` (`isTicketExempt`) |
| **Números da própria conta** são isentos automaticamente, sem cadastro: quando um número conectado da loja escreve para outro (`whatsapp_numbers` do tenant, não excluído, com e sem o nono dígito), é a equipe conversando — sem isto o robô de um responderia o outro, em pingue-pongue | `isTicketExempt` |
| Isento: a conversa nasce/fica `ticketExempt = true` e segue a regra comum de status — nasce em **Aguardando**, reabre ao voltar a falar depois de encerrada, marca espera (`awaitingSince`), tem dono ao assumir/responder | `inbound.service.ts` |
| Sem automação: a entrada volta como `quiet`, então o processor não dispara fluxo, boas-vindas, horário ou agenda; pesquisa de satisfação não é reivindicada | `inbound.service.ts` / `inbound.processor.ts` |
| **Exceção — fluxo iniciado à mão:** se um atendente disparou um fluxo na conversa e ele está esperando resposta (Pergunta, Menu, IA), a mensagem do isento vai para esse fluxo (`exemptRunOnly` → `FlowEngineService.onExemptInbound`). Nada além disso: sem gatilho, boas-vindas, faixa de horário ou agenda; robô pausado continua mudo. Antes de 02/12/2026 a resposta era ignorada e o fluxo travava na pergunta para sempre (caso do disparo "Pedir avaliação Google" para clientes cadastrados como isentos). Conversa livre (grupo / "Conversa livre") continua sem exceção | `inbound.service.ts` / `inbound.processor.ts` / `flow-engine.service.ts` |
| Continua passando pelo ledger (`UsageService.record`) — é tráfego real e é cobrado como qualquer mensagem | `inbound.service.ts` |
| Responder pelo painel **assume** como qualquer atendimento (só a conversa livre — grupo — não assume). **O dono não trava** (ver abaixo) | `ConversationsService.send` (`ehLivre`) |
| Encerrar: **sem resultado** (`outcome = none`), sem venda, sem pesquisa e sem o fluxo padrão de encerramento (só o escolhido explicitamente); o evento `closed` sai com `ignoreInReports = true`. Não exige `conversations.close_internal` — a marca já foi decidida por quem tem `settings.manage`. O aviso de encerramento (Configurações → Encerramento), se ligado, sai normalmente. Em massa: entra com o resultado escolhido, mas o evento também vai com `ignoreInReports` | `conversations.controller.ts` (`status`) / `ConversationsService.setStatus` / `closeMany` |
| Abas e contadores: isento aparece e conta em Aguardando/Atendendo/Encerrado como qualquer conversa (regra de posse inclusa). **Atendendo** mostra também as conversas livres (grupo; isentas antigas sem dono), com o selo **Livre**; a visão **Conversas livres** (`GET /conversations?free=1`) lista todos os isentos e livres, em qualquer status | `ConversationsService.list` (`LIVRE`, `comLivres`) / `counts` |
| Relatórios: conversa `ticketExempt` sai de **todas** as métricas — volume, TMA/TMR (1ª resposta), encerramentos, perdidos, ranking, auditoria de atendimentos, mensagens enviadas/recebidas, comparativo por empresa. Vendas registradas (`sales`) continuam contando: é dinheiro que entrou | `reports.module.ts` (`not c."ticketExempt"`, `semIsento`) |

### Dono não trava

Desde 08/11/2026: em **todo** contato isento (cadastrado na lista ou número da própria conta), quem
está atendendo **não bloqueia** os outros. Caso real: alguém
escreveu para o número de um colega (isento por ser da equipe), não encerrou, e mais ninguém
conseguia falar com ele — "fulano está atendendo".

- **Responder** (`send`) numa conversa isenta com outro dono: a conversa passa para quem respondeu
  (`in_progress`), sem erro, e fica no histórico um evento `transferred` (ator = alvo = quem
  respondeu, motivo "Respondeu contato isento que estava com outra pessoa"). Não passa pela regra da
  fila automática (como já era no isento).
- **Nova conversa** (`POST /conversations/start`) com o contato isento em atendimento com outra
  pessoa: não devolve `409 already_assigned`; segue para o `send`, que troca o dono.
- **Tela**: o composer não mostra o cadeado "fulano está atendendo" no isento (`ownedByOther` ignora
  `ticketExempt`). Departamento e número continuam valendo (quem não vê o departamento/número segue
  sem acesso).
- Atendimento comum (gera ticket) não muda: dono continua travando.
- A conversa já **nasce** isenta quando criada pelo painel ou pelo sistema (`start`, `sendToContact`,
  `sendToPhone`): antes ela nascia sem a marca e só ficava isenta quando o contato respondia —
  nesse meio-tempo o dono travava e o atendimento podia entrar em relatório.

### Conversa livre

Opção por contato da lista (`ignored_contacts.freeChat`, migration `20270210000000_exempt_free_chat`;
caixa **Conversa livre** em cada linha da tela, `PATCH /ignored-contacts/:id { freeChat }`, ou ao
cadastrar). Para quem fala com a equipe a toda hora — síndico, gestor, diretoria — e não é atendimento:
antes cada plantão encerrava, a próxima mensagem reabria em Aguardando, alguém assumia, outro tinha de
pegar de quem assumiu… (caso da ID Vida Urbana, 10/11/2026).

| | Isento comum (padrão) | Conversa livre |
|---|---|---|
| Status | segue a fila: Aguardando → Atendendo → Encerrado | sempre **aberta** (`in_progress`), sem dono |
| Responder | assume (sem travar os outros) | **não assume**: qualquer um que vê o número responde |
| Encerrar | sim, sem resultado | não há o que encerrar (botão some, como no grupo) |
| Mensagem nova | reabre/marca espera | não reabre nem marca espera; ligação perdida também não |
| Fila, Distribuidor, redistribuição, saiu do plantão | só se estiver em Aguardando | nunca |
| Relatórios e robô | fora | fora |

É o mesmo "chat livre" do grupo (`LIVRE` na API, `isFreeChat` no front) — que até 27/10 era o
comportamento de todo isento; agora é escolha por contato, porque outro cliente pediu que o isento comum
continuasse na fila. Regra única em `exemptMode` (`ignored-contacts.ts`: `none` / `exempt` / `free`),
usada na entrada ao vivo, na resposta pelo celular, na recuperação de histórico, na ligação e na conversa
aberta pelo painel (`novaConversaPorModo`).

Ligar: **todas** as conversas do telefone (inclusive encerradas) ficam abertas e sem dono, na hora.
Desligar (ou tirar da lista): as que estavam livres voltam para **Aguardando**.

### Modo do número

Além da lista por contato, cada **número conectado** tem um modo de atendimento
(`whatsapp_numbers.attendanceMode`, migration `20270228000000_number_attendance_mode`). Configura em
**Números** (cartão de cada número) ou em **Modo em todos os números** (cabeçalho da mesma tela). Só o
admin da conta.

| Modo | Fila / dono / encerrar | Relatório | Robô e pesquisa |
|---|---|---|---|
| `normal` (padrão) | sim | sim | sim |
| `exempt` — Sem relatório, com fila | sim (encerra sem resultado) | não | não |
| `free` — Livre, sem relatório | não: sempre aberta, sem dono | não | não |
| `free_reported` — Livre, com relatório | não: sempre aberta, sem dono | **volume de conversas e mensagens** (TMA, encerramentos, vendas por encerramento não se aplicam; "Aguardando/Atendendo agora" do painel não contam) | não |

- **Soma com a lista de contatos** (`combineModes`, `ignored-contacts.ts`): vale o mais livre e o mais
  "sem relatório" dos dois. Contato isento num número `free_reported` = livre **sem** relatório.
- **Na conversa**: a livre de número `free_reported` é `ticketExempt = true` (comporta-se igual à livre:
  fora da fila, sem dono, sem encerrar) **e** `freeReported = true`, que os relatórios usam para contá-la
  (`CONTA_FORA` e `(not ticketExempt or freeReported)` em `reports.module.ts`).
- **Mudar o modo** (`PATCH /numbers/:id {attendanceMode}` ou `PUT /numbers/attendance-mode {attendanceMode}`)
  reaplica às conversas **abertas** do número (`reapplyMode`). As encerradas seguem o modo quando o contato
  voltar a falar — abrir milhares de encerradas de uma vez pesaria no banco sem mudar a tela.
- **Lista de conversas**: números livres (`free`/`free_reported`) não têm abas. Quando o filtro de números
  (ou todos os números visíveis, sem filtro) é só de números livres, as abas Aguardando/Atendendo/Encerrado
  somem e a lista mostra **todas** as conversas desses números (visão `?free=1`, que inclui tudo dos números
  livres em qualquer status). Com algum número de fila na visão, as abas voltam; as conversas dos números
  livres saem das abas e dos contadores (`NUMERO_LIVRE` em `conversations.service.ts`) e aparecem em
  "Não gera ticket".

### Entrar e sair da lista

- **Entrou**: as conversas que já existem com aquele telefone só ganham `ticketExempt = true`.
  **Status, dono e espera não mudam** — aguardando continua aguardando; quem estava atendendo
  continua. O painel recebe o evento `conversation`.
- **Saiu**: só tira a marca. A conversa livre de antes (aberta sem dono, que ninguém via na aba)
  volta para **Aguardando**.
- A entrada confere a lista a cada mensagem, então uma lista mexida por fora (banco) se acerta
  sozinha na próxima mensagem (`aplicarIsencao`, com a mesma regra).

## Tela

**Configurações → Atendimento → Contatos isentos de ticket** (`/configuracoes/contatos-isentos`).
Adicionar por telefone digitado (com DDI) ou buscando um contato existente e clicando na linha dele (a linha inteira isenta); remover pela lixeira.
Exige `settings.manage`.

**Atalhos** (mesma permissão; grupo não tem, porque é sempre livre), com confirmação (`components/chat/ExemptConfirm.tsx`):
- **Menu do card** na lista de conversas (clique direito ou ⋮): *Não gerar relatório* / *Voltar a gerar relatório*.
- **Cabeçalho da conversa aberta**: botão *Não gerar relatório* (sino cortado); na conversa isenta, o selo **Sem relatório** (ao lado do status) é clicável e oferece voltar a gerar relatório.

Na lista, o card do isento tem o status normal e o selo **Sem relatório**; a conversa livre tem a
faixa cinza e o selo **Livre**. Nos filtros (ícone de ajustes), o seletor **Ticket** tem três opções:

- **Todos** (padrão): as abas como descrito acima, isentos e livres juntos.
- **Gera ticket**: só contatos que abrem atendimento, na aba escolhida; isentos e livres saem da lista
  e dos contadores das abas (`GET /conversations?ticket=1`, `/conversations/counts?ticket=1`).
- **Não gera ticket**: a visão Conversas livres — todos os isentos e livres, em qualquer status
  (`?free=1`), com o contador ao lado.

Na conversa aberta, **Encerrar** abre uma confirmação curta (`CloseModal` → `ExemptCloseModal`): sem
resultado, sem pesquisa, fora dos relatórios. Na conversa livre (grupo) não há Encerrar.

## Dados

- `ignored_contacts` — `{tenantId, phone (só dígitos), label, createdById, createdAt}`, único por `(tenantId, phone)`.
- `whatsapp_numbers.attendanceMode` — `normal | exempt | free | free_reported` (padrão `normal`).
- `conversations.freeReported` — livre que conta no relatório (número `free_reported`).
- `conversations.ticketExempt` — índice `(tenantId, ticketExempt, lastMessageAt desc)` para a visão Conversas livres.

Migração: `20261230000000_ignored_contacts_internal_chat`. A mudança de 27/10/2026 não tem migration:
as isentas antigas abertas sem dono continuam livres até a próxima mensagem do contato (aí voltam para
Aguardando) ou até alguém **Assumir** (responder sem assumir não muda, como no grupo).

## API

| Método | Rota | Permissão | O quê |
|---|---|---|---|
| GET | `/ignored-contacts` | `settings.manage` | Lista, mais novos primeiro, com o contato do painel (`contact`) quando o telefone já existe |
| POST | `/ignored-contacts` | `settings.manage` | `{phone}` ou `{contactId}`, `label?`. 409 se o telefone (com/sem nono dígito) já está |
| DELETE | `/ignored-contacts/:id` | `settings.manage` | Tira da lista (só a marca; a livre antiga volta para Aguardando) |
| DELETE | `/ignored-contacts/contact/:contactId` | `settings.manage` | O mesmo, pelo contato (atalho da conversa). 404 se não está na lista; 409 se é número da própria conta (isento sem cadastro) |
| PATCH | `/numbers/:id` `{attendanceMode}` | `numbers.manage` + admin da conta | Modo do número (ver [Modo do número](#modo-do-número)) |
| PUT | `/numbers/attendance-mode` `{attendanceMode}` | `numbers.manage` + admin da conta | Mesmo modo em todos os números; devolve `{updated}` |
| GET | `/conversations?free=1` | (escopo normal da lista) | Visão Conversas livres ("Não gera ticket"). `/conversations/counts` devolve `free` |
| GET | `/conversations?ticket=1` | (escopo normal da lista) | Filtro "Gera ticket": tira isentos e livres. Vale também em `/conversations/counts?ticket=1` (contadores das abas; `free` não muda) |

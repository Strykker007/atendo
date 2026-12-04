# Grupos restritos (opt-in estrito)

Grupos do WhatsApp entram no sistema como **destino de transmissão** e, com o recurso de plano
`groups_inbox`, como **conversa livre** no painel ([abaixo](#grupos-nas-conversas)) — sempre só os
que o admin marcou um a um. Grupo nenhum abre atendimento.

## Regras

| Regra | Onde |
|---|---|
| **Descarte imediato no webhook**: todo evento de grupo (`@g.us`) — mensagem, status, edição, presença, `groups.*`, `group-participants.update` — sai do corpo **antes de enfileirar**. Não vira job, não grava no banco, não gera log, não abre conversa. Lote misto segue só com as conversas. Exceção: mensagem, recibo e edição de grupo marcado **Conversas** (`inbox`) | `whatsapp/group-filter.ts` (`stripGroupEvents`), chamado em `WebhooksController.evolution` |
| Grupo **autorizado** para transmissão também é descartado na entrada: ele é só destino. A lista dos `inbox` vem de memória (`GroupInboxRegistry`, 1 min por instância, buscada só quando o corpo traz algo de grupo) — consultar o banco por mensagem de grupo seria o custo que o filtro evita. O histórico continua ignorando `@g.us` | `group-filter.ts`, `group-inbox.ts` |
| **Opt-in estrito**: grupo listado nasce `authorized = false`. Só entra em transmissão o marcado, do mesmo número da transmissão | `GroupsController`, `CampaignsService.create` |
| Ressincronizar não apaga grupo marcado (transmissão **ou** conversas), mesmo que o número tenha saído dele | `GroupsController.sync` |
| Desmarcado depois de criada a transmissão → o alvo falha com "Grupo não está mais autorizado" | `GroupSender.send` |
| Só QR Code (Evolution). A API oficial da Meta não envia para grupos | `GroupsController.sync`, `CampaignsService` |

## Tela

**Configurações → Empresa → Números de WhatsApp → Grupos autorizados** (`/configuracoes/grupos`).
Escolhe o número (só QR), **Buscar grupos do WhatsApp** (`POST /groups/sync`, número conectado)
e marca/desmarca cada grupo em duas colunas: **Transmissão** (`authorized`) e **Conversas**
(`inbox`, desabilitada sem o recurso `groups_inbox`). Ressincronizar preserva as marcações; grupo
de que o número saiu é removido se estava desmarcado nas duas (o marcado fica, para o admin ver e desmarcar). Gerir exige
`numbers.manage` e poder gerenciar aquele número (`canManageNumber`).

Na **Nova transmissão** (QR), a seção Público mostra os grupos autorizados do número como chips:
somam aos contatos.

## Envio (antiban)

Grupo não é contato nem tem conversa, então não passa pela fila de saída (que é por conversa).
`campaigns/group-sender.ts` reaplica as **mesmas travas**, na mesma ordem:

1. cota do plano (`UsageService.canSend`) e assinatura da empresa;
2. teto proativo do dia do número (`SendPacer.dailyStatus`) — conta no mesmo contador;
3. aquecimento da sessão (QR lido há < 72h: contatos novos por hora, cada grupo conta como um);
4. ritmo do número como envio automático (`SendPacer.reserve`: espaçamento e teto por hora);
5. "digitando…" pelo tempo do texto, como o automático da fila;
6. depois de entregue: contador do dia, ritmo pós-envio e **ledger** (`UsageService.record` com
   `messageId = null` — não há linha em `messages`).

O despachante da campanha (`campaign.processor.ts`) cuida do resto, igual aos contatos: **uma
mensagem por vez com 20–60 s sorteados**, horário de funcionamento, teto de transmissão por 24h
do número (contatos + grupos somam) e pausa automática com 3 falhas seguidas (contatos e grupos
na mesma linha do tempo). Grupos vão depois dos contatos. Quando uma trava pede para esperar, o
alvo continua pendente e a campanha volta à fila.

Variáveis: `{{saudacao}}`, `{{empresa}}` e as da empresa funcionam; `{{contact.*}}` sai vazio
(num grupo não há "primeiro nome" de quem lê).

Progresso: grupos contam em `stats` como enviados/falhas (sem entregue/lido — o status de
mensagem de grupo também é descartado no webhook). Falhas aparecem em `problemas` como
"Grupo <nome>".

## Dados

- `whatsapp_groups` — `{tenantId, numberId, jid ('…@g.us'), name, size, authorized, authorizedAt, authorizedById}`, único por `(numberId, jid)`.
- `campaign_group_targets` — alvo de grupo da transmissão: `{campaignId, groupId, status, externalId, error, sentAt}`, único por `(campaignId, groupId)`.

## API

| Método | Rota | Permissão | O quê |
|---|---|---|---|
| GET | `/groups?numberId=` | `numbers.manage` ou `campaigns.manage` | Grupos listados (dos números que a pessoa usa), autorizados primeiro |
| POST | `/groups/sync` | `numbers.manage` | `{numberId}` → busca no WhatsApp (`GET /group/fetchAllGroups`) e devolve a lista |
| PATCH | `/groups/:id` | `numbers.manage` | `{authorized: boolean}` — marca/desmarca |

## Grupos nas conversas

Recurso de plano **`groups_inbox`** ("Grupos nas conversas"). O admin marca **Conversas** no
grupo (`PATCH /groups/:id/inbox`, `numbers.manage` + `@RequireFeature('groups_inbox')`), e as
mensagens dele passam a chegar ao painel. Independente da marcação de transmissão.

| Regra | Onde |
|---|---|
| Passa pelo filtro do webhook só se: grupo `inbox`, número não excluído e plano da conta com `groups_inbox`. Plano rebaixado ou desmarcado = volta a ser descartado em até 1 min (TTL da lista; na réplica que recebeu o PATCH, na hora) | `GroupInboxRegistry` |
| O grupo vira contato com `isGroup = true`, `phone` = jid (`…@g.us`) e nome da lista de grupos (`nameSource = manual`: o pushName de cada mensagem é de quem escreveu, não renomeia o grupo) | `InboundService.createGroupContact` |
| Conversa **sempre livre** (`ticketExempt`): sem fila, sem dono, sem pesquisa, sem automação (`quiet`), fora dos relatórios — mesmas regras dos [contatos isentos](contatos-isentos.md) | `inbound.service.ts` (`contact.isGroup`) |
| Quem escreveu fica em `messages.senderName`/`senderPhone` (pushName e telefone do `key.participant`, ou do `participantAlt` quando o participante vem como @lid; sem telefone se só houver @lid). A bolha mostra o nome acima do texto; a prévia da conversa sai como "Nome: texto"; a citação usa o nome | `remetenteDoGrupo` (`evolution.provider.ts`), `ChatPane` |
| Mensagem e recibo passam pelo ledger (`UsageService.record`) como qualquer outra | `inbound.service.ts` |
| Responder pelo painel envia para o jid do grupo. Não é "contato frio" (o admin liberou o grupo): não gasta vaga do dia | `ConversationsService.assertColdAllowed` |
| Grupo não entra na exportação de contatos nem no público de transmissão por contato (`not ct."isGroup"`) — para transmissão, grupo só entra pelos autorizados | `contacts.module.ts`, `segmentation.service.ts` |
| Histórico anterior (sync) não é importado para grupo | `ehMensagemDeConversa` (`evolution.provider.ts`) |

### Menções

Quando alguém marca **o número da conversa** com @ num grupo, a mensagem ganha `mentionsMe = true`,
e o chat mostra o botão "@", que leva até ela ([Frontend → Botões de ir ao fim e de menção](08-frontend.md#botões-de-ir-ao-fim-e-de-menção)).

| Regra | Onde |
|---|---|
| A Evolution manda os mencionados em `contextInfo.mentionedJid`: dentro do tipo da mensagem (`extendedTextMessage`, `imageMessage`…) ou, em texto puro, no topo do webhook. Vira `InboundMessage.mentions` | `mencionados` (`evolution.provider.ts`) |
| O WhatsApp está migrando todos para o **LID**: a menção chega como `193716698529990@lid`, não como telefone. Grupo antigo ainda manda `<telefone>@s.whatsapp.net` | — |
| O LID do próprio número só aparece numa mensagem **digitada no celular** dentro de um grupo (`key.participant`). A entrada guarda em `whatsapp_numbers.waLid` (`InboundMessage.ownLid`) | `lidDoJid` (provider), `ingestFromDevice` |
| `mentionsMe`: algum mencionado é o telefone do número (com e sem o nono dígito) ou o `waLid`. Sem `waLid` aprendido, menção por @lid **não** marca (não chuta) | `mencionaONumero` (`conversations/mentions.ts`) |
| Mensagem que chegou antes desta regra (02/12/2026) fica `mentionsMe = false`: o botão "@" vale para o que chegar daqui em diante | migration `20270303000000_group_mentions` |
| No texto a menção chega como `@193716698529990`/`@5534…`: a bolha troca pelo nome de quem está no grupo (`nomearMencoes`, lista de [Mencionar pelo painel](#mencionar-pelo-painel)); número que não é do grupo fica como veio | `MessageBubble → TextoDaMensagem` |

### Avisos do grupo

Quem entrou, saiu, foi adicionado, removido ou virou admin aparece como uma **linha no meio da
conversa**, como no WhatsApp: "Vitória adicionou João", "Maria saiu do grupo", "Pedro entrou no
grupo" (pelo link, ou sem autor informado), "Vitória tornou João admin".

| Regra | Onde |
|---|---|
| Vem do evento `group-participants.update` da Evolution (`WEBHOOK_EVENTS_GROUP_PARTICIPANTS_UPDATE`). Passa pelo filtro do webhook **só** para grupo liberado nas conversas, como as mensagens; o de outros grupos morre antes da fila | `group-filter.ts` |
| Ações: `add`/`remove` (com autor diferente do participante), entrou/saiu (autor = o próprio, ou sem autor), `promote`/`demote`. `modify` (troca de número) é ignorado | `parseGroupParticipants` (`evolution.provider.ts`), `acaoDoEvento` (`group-event.ts`) |
| Nome de cada pessoa, nesta ordem: o rótulo do próprio número, o contato da empresa, o nome com que ela já escreveu no grupo, o nome que a Evolution conhece, o telefone formatado. Só @lid: o worker busca o telefone na Evolution (`phoneFromLid`); sem nada, "um participante" | `InboundService.nomesNoGrupo` |
| Linha `type: 'system'`, `direction: 'in'`. **Fora do ledger**, não conta como não lida, não abre espera, não toca o "plim", não aciona fluxo nem atendimento. Sobe a conversa na lista (prévia = o texto do aviso), sem voltar o relógio | `InboundService.applyGroupEvent`, `LinhaDeAviso` (`ChatPane`) |
| Grupo liberado que ainda não tem conversa no painel: o aviso é descartado (não cria conversa) | `applyGroupEvent` |
| Sem id do WhatsApp para o evento: `externalId = group:<grupo>:<ação>:<participantes>:<minuto>`. Reenvio do webhook ou da fila não duplica a linha (`@@unique([numberId, externalId])`) | `chaveDoEvento` |

**Avisos técnicos não viram bolha.** Até 29/11/2026 eles apareciam como "Conteúdo não suportado"
no nome de quem fez a ação (`mensagemTecnica`, `evolution-content.ts`):

- `messageHistoryNotice`: quem adicionou alguém compartilhou as últimas mensagens com ele. Era o
  "Vitória mandou uma mensagem" no lugar do "Vitória adicionou…";
- só a chave do grupo (`senderKeyDistributionMessage`), sem conteúdo;
- cabeçalho do álbum (`albumMessage`). Cada foto chega como mensagem própria;
- a **cópia HD** de foto ou vídeo e o vídeo da **foto com movimento** (`associatedChildMessage` com
  `pairedMediaType` 2/4/6/12 ou `associationType` 5/10/12/22). O WhatsApp manda a versão normal e,
  segundos depois, a HD; mostra uma bolha só. A mídia "filha" que não é cópia aparece como mídia;
- `keepInChatMessage` ("manteve a mensagem" em conversa temporária).

Vale para todas as conversas, não só grupos, e também para o histórico importado. Em produção
(60 dias até 29/11/2026) eram ~8,4 mil cabeçalhos de álbum e ~4,8 mil cópias HD nessa situação.
As linhas antigas continuam no banco.

Limitações conhecidas: "marcar como lida" e reação enviadas pelo painel num grupo podem não
chegar ao WhatsApp (a Evolution pede o participante da mensagem, que não mandamos); falha é
silenciosa e não afeta a conversa.

## Mencionar pelo painel

<a id="mencionar-pelo-painel"></a>Como no WhatsApp: numa conversa de grupo, digitar **@** no campo da mensagem lista quem está
no grupo (↑↓ e Enter/Tab, ou clique; Esc fecha). Escolher insere **@Nome** no texto. No envio, cada
"@Nome" escolhido vira `@<número>` e o jid vai em `mentions` — é assim que o WhatsApp entende: no
celular de quem lê aparece o nome em azul e a pessoa é notificada. "@Ana" digitado à mão, sem
escolher na lista, não marca ninguém.

| Peça | Onde |
|---|---|
| Participantes: `GET /conversations/:id/group-members` → `GroupMember[]` (`jid`, `phone` ou null quando só há @lid, `name`, `admin`); `[]` fora de grupo. Cache de 2 min por grupo na API, 5 min na tela | `GroupMembersService`, Evolution `GET /group/participants` (`participantesDoGrupo`) |
| Nome: contato salvo → nome com que a pessoa escreveu no grupo → nome do WhatsApp → `+telefone` (ou "Participante 1234" no @lid sem telefone). O próprio número fica de fora | `GroupMembersService.list` |
| Sugestão no campo (mesmo componente do @ da nota interna, com outra lista) | `useGroupMention` + `useMention(…, fonte)` |
| Envio: `SendDto.mentions` (até 50 jids `…@s.whatsapp.net`/`…@lid`; fora de grupo é descartado) → `message.raw.mentions` → `OutboundMessage.mentions` → Evolution `mentioned` (jid inteiro, para ela não "corrigir" o nono dígito) em texto e legenda de mídia | `conversation-commands.service`, `outbound.processor`, `mencoes()` |
| Nome repetido no grupo: o rótulo ganha o final do número ("Ana 4567") para a troca no envio não confundir as duas | `useGroupMention` |

Meta não tem grupo: o campo nunca sugere e o provider ignora `mentions`.

# 04 — Providers WhatsApp

## Nomenclatura na interface

Na tela, os providers se chamam **Meta Cloud API** (`meta`) e **Conexão Web** / **WhatsApp QR
Code** (`evolution`). Nem a tela nem os textos/docs usam termos que desvalorizem a conexão QR
— nos textos ela é "QR" / "Conexão Web". Os identificadores internos
(`unofficial` na categoria de cobrança, `cold_send_unofficial`) continuam como estão: renomear
exigiria migração do enum e mudaria o contrato da API.

## O contrato

Tudo que fala com o WhatsApp implementa `WhatsAppProvider` (`apps/api/src/modules/whatsapp/providers/provider.interface.ts`):

```ts
interface WhatsAppProvider {
  kind: 'meta' | 'evolution';
  connect(ctx): Promise<{ status; qrCode? }>;   // registra/valida o número
  disconnect(ctx): Promise<void>;
  destroy?(ctx): Promise<void>;                 // remove definitivamente (opcional)
  getStatus(ctx): Promise<NumberStatus>;
  send(ctx, OutboundMessage): Promise<SendResult>;
  markRead(ctx, externalMessageId): Promise<void>;
  revoke?(ctx, { to, externalId }): Promise<void>; // "apagar para todos" de mensagem nossa. Só Evolution (`DELETE /chat/deleteMessageForEveryone`, key com fromMe: true); a Cloud API da Meta não tem — ver apagar-mensagens.md
  react(ctx, { to, targetExternalId, targetFromMe, emoji }): Promise<void>; // emoji vazio = retirar. Meta: mensagem `type: 'reaction'`; Evolution: `POST /message/sendReaction` com a key (remoteJid + fromMe + id)
  fetchHistory?(ctx, { phone, before, limit, knownExternalIds }): Promise<HistoryPage>; // histórico anterior à mais antiga que temos. Só Evolution (`POST /chat/findMessages`) — ver historico-de-mensagens.md
  verifyWebhook(headers, rawBody): void;        // lança se inválido
  parseWebhook(body): ParsedWebhook;            // → InboundMessage[], StatusUpdate[], connection?
}
```

`ctx` (`NumberContext`) traz `numberId`, `tenantId`, `phone`, `externalId` e `config` (credenciais já descriptografadas).

**Regra de ouro:** UI, banco, filas e relatórios só conhecem `InboundMessage` / `OutboundMessage` (`packages/shared/src/messages.ts`). Qualquer detalhe da Meta ou da Evolution fica dentro do adapter.

## Como a troca funciona

O número tem um campo `provider` e um `providerConfig` (criptografado). `ProviderRegistry.get(number.provider)` devolve o adapter certo em tempo de execução. Não há restart nem deploy.

`NumbersService.switchProvider(numberId, provider, config)`:

1. `disconnect()` no provider atual (best-effort).
2. Atualiza `provider`, `externalId` e `providerConfig` (criptografado).
3. `connect()` no novo → devolve status (e QR, na Evolution).
4. Salva o status. Conversas e mensagens não são tocadas — a chave é o telefone do contato.

Na UI: *Números → Trocar provider*. Endpoint: `PUT /numbers/:id/provider`.

## Comparação

| | Meta Cloud API (oficial) | Evolution API (QR code) |
|---|---|---|
| Número | Precisa estar numa WABA (conta comercial Meta); não pode estar em uso no app comum | Qualquer número, inclusive o pessoal |
| Conexão | Token permanente + `phone_number_id` | QR code (emula WhatsApp Web via Baileys) |
| Custo por mensagem | Resposta na janela de 24h: **R$ 0**. Template: cobrado por mensagem entregue, por categoria | R$ 0 |
| Iniciar conversa | Só com template aprovado | Livre |
| Risco | Nenhum | Banimento do número; viola ToS da Meta |
| Estabilidade | Alta | Quebra quando o WhatsApp muda protocolo; depende de atualização da lib |
| Grupos | Não | Sim (ignoramos no atendimento) |

## Meta Cloud API

**`providerConfig`:** `{ accessToken, phoneNumberId, wabaId }`.

**Onde pegar:** developers.facebook.com → seu app → WhatsApp → Configuração da API. O token deve ser de um **System User** (permanente), com permissão `whatsapp_business_messaging`.

**Webhook:** configure no app da Meta a URL pública `https://<seu-dominio>/webhooks/meta` e o verify token igual a `META_WEBHOOK_VERIFY_TOKEN`. Assine o campo `messages`. Em dev use um túnel (ngrok, cloudflared).

**Assinatura:** cada POST vem com `X-Hub-Signature-256: sha256=<hmac>`. Calculamos o HMAC do **corpo bruto** (`rawBody: true` no Nest) com `META_APP_SECRET` e comparamos em tempo constante. Se `META_APP_SECRET` estiver vazio, a verificação é pulada (só para dev).

**Janela de 24h:** `Conversation.lastInboundAt` guarda a última mensagem do contato. `ConversationsService.send` recusa mensagem livre fora da janela — o atendente precisa mandar um template. O template vai em `OutboundMessage.template` com `category` (`utility | marketing | authentication`) que define o custo.

**Templates (HSM):** `MetaProvider.listTemplates` lê `GET /{wabaId}/message_templates?status=APPROVED` (paginado, até 1.000) e normaliza com `parseMetaTemplate` → `MessageTemplate`. Variáveis posicionais (`{{1}}`) e nomeadas (`{{first_name}}`, enviadas com `parameter_name`) são suportadas. **Cabeçalho de mídia** (imagem, vídeo, PDF): o atendente anexa o arquivo na tela (`POST /uploads` → `TemplateChoice.headerMediaKey`, conferida como do tenant); a mensagem guarda a chave em `mediaUrl` e o adapter sobe o binário para a Meta e monta o parâmetro `header` com o `id` (`OutboundMessage.template.headerMedia` diz o tipo). **Botões dinâmicos** (`MessageTemplate.dynamicButtons`): link com `{{1}}` no fim da URL e "Copiar código" (cupom, até 15 caracteres) — o valor vai em `TemplateChoice.buttons` pela posição do botão e vira `{ type: 'button', sub_type: 'url' | 'copy_code', index }`. Continuam `unsupported`: cabeçalho de localização, botões de formulário/catálogo e templates de autenticação. O envio monta os `components` em `whatsapp/templates.ts` (`buildTemplateSend`), que também limpa os valores (sem quebra de linha/tab, ≤ 1024 — a Meta recusaria na entrega com 132018) e gera o texto que fica no histórico do painel. Quem usa: **Nova conversa** (`POST /conversations/start`), o **composer** quando a janela fecha (`POST /conversations/:id/messages` com `template`), as **transmissões** (a escolha é validada ao criar — arquivo e botões obrigatórios) e o **lembrete da Agenda** fora da janela ([Agendamento](13-agendamento.md)). A lista é cacheada 5 min por número (`NumbersService.templates`).

**Trocar o token (Meta):** Números → **Credenciais** no número oficial abre o mesmo formulário da troca de provider já na Meta; salvar com novo `accessToken` (e os mesmos IDs) regrava a configuração e reconecta (`PUT /numbers/:id/provider` aceita Meta → Meta). Erro *Token da Meta expirado ou inválido* (código 190) = token temporário do painel ou token revogado: gere outro no System User.

**Conectar (Meta):** `connect` valida o token/`phone_number_id` e faz `POST /{wabaId}/subscribed_apps` — sem a inscrição do app na WABA a Meta não manda webhook do número, mesmo com o webhook configurado no app. É idempotente; o health check (`getStatus`) só lê o número.

**Erros da Meta:** `describeMetaError` (`providers/provider-error.ts`) troca os códigos que o atendente precisa entender (131047 janela fechada, 131026 sem WhatsApp, 131049/131050 marketing, 132xxx template, 133010 número não registrado, 190 token…) por texto em português — no envio e no status `failed` do webhook. Código desconhecido usa `error_data.details` da Meta.

**Categorias de cobrança (`BillingCategory`):** `service` = resposta livre na janela (grátis); `utility`, `marketing`, `authentication` = templates (pagos); `unofficial` = Evolution (grátis).

## Evolution API

**`providerConfig`:** `{ instanceName }`. O nome é gerado: `atendo-<8 chars do tenant>-<telefone>`.

**Ciclo do QR (o que o adapter faz em `connect()`):** se a instância está `open`, não faz nada (reabrir criaria uma segunda sessão e o WhatsApp derrubaria a primeira). Se está `close`, faz `logout` antes de `connect` para descartar credenciais mortas e obter um pareamento novo. Caso contrário cria/conecta e devolve o QR.

**Como conectamos:** `POST /instance/create` com `qrcode: true` e um `token` que nós geramos → resposta já traz o QR em base64. Se a instância existe, `GET /instance/connect/:name` gera QR novo.

**Webhook global:** no compose, `WEBHOOK_GLOBAL_URL=http://host.docker.internal:4000/webhooks/evolution`. Todas as instâncias mandam para lá; o campo `instance` do corpo diz qual número é.

### Menus interativos (botões e listas)

`OutboundMessage.interactive` = `{ options: [{id, title, description?}], listButton?, header?, footer? }`. O motor de fluxos (Menu, Agendar, confirmações) e os lembretes de agenda usam isso.

| Provider | Como sai | Como volta |
|---|---|---|
| **Meta** | até 3 opções → **botões**; 4–10 → **lista** (`interactive.type = list`) | `messages[].type = 'interactive'` com `button_reply`/`list_reply` → `InboundMessage.interactiveReplyId` + `text` = título |
| **Evolution** | Padrão: texto + **lista numerada** ("1 - Corte", "2 - Barba"). Com `EVOLUTION_MENU_BUTTONS=true` (exige a imagem com o [patch do `<biz>`](#versão-da-evolution)) e **até 3 opções**: `POST /message/sendButtons` com botões `{ type: 'reply', displayText, id }` (`menuButtonsPayload`: título = cabeçalho ou 1ª linha, resto na descrição) → botões clicáveis; 400/404 cai na lista numerada. 4+ opções continuam numeradas (a Evolution não tem lista nativeFlow). Desligado por padrão: sem o `<biz>` o WhatsApp entrega e o aparelho não mostra nada — ligar depois de ver num aparelho real | `interactiveResponseMessage`/`buttonsResponseMessage` → id da opção; ou número, ou texto da opção |

O motor aceita a resposta por **id do botão, número ou texto** (`FlowEngineService.choose`). Assim o mesmo fluxo funciona nos dois providers e ganha botões de verdade quando o cliente migra para a Meta. No histórico do painel a mensagem interativa aparece como texto + opções numeradas.

### Chave Pix ("Copiar chave Pix")

`OutboundMessage.pix` = `{ holderName, keyType, key }` (chave cadastrada em `pix_keys`, enviada pelo atendente com `pixKeyId`). `text` sempre traz título, tipo e a chave sozinha na última linha (é o que o contato segura para copiar) — é o histórico e o que sai onde não há cartão. O cartão com botão no painel (`content`) só é gravado com o cartão ligado.

| Provider | Como sai |
|---|---|
| **Evolution** | Padrão: o `text` pelo `sendText`. Com `EVOLUTION_PIX_BUTTON=true` (exige a imagem com o [patch do `<biz>`](#versão-da-evolution)): `POST /message/sendButtons` com botão `{type:'pix', currency:'BRL', name, keyType, key}` → cartão nativo com **Copiar chave Pix** (versão sem o botão `pix` recusa com 400/404 e cai no texto). Sem o patch o WhatsApp devolve `delivered` e o aparelho **não exibe nada** — sem erro, não há como cair no texto sozinho; por isso o padrão é desligado. Com o patch, o cartão aparece no **celular** (confirmado em 25/11/2026). **WhatsApp Web/Desktop** mostra só "mensagem de visualização única": o botão só é desenhado porque vai dentro do envelope `viewOnceMessage`, que o Web não abre (pela Meta oficial não há esse envelope). Por isso, logo depois do cartão sai **a chave sozinha em texto** (`sendText`, sem citação nem digitando) — é o que o contato copia no Web. Falha nesse texto só loga (o cartão já saiu; o retry reenviaria tudo). O eco dele volta pelo webhook e entra no histórico como mensagem enviada (caminho do celular, `ingestFromDevice`) |
| **Meta** | só o `text` — a Cloud API não tem botão de copiar fora de template/`order_details` |

### Sessão zumbi ("Connection Closed")

A Evolution pode dizer `open` enquanto o WebSocket com o WhatsApp já morreu (típico depois de o host dormir). Todo envio devolve `428 Connection Closed`. Tratamento automático: o `OutboundProcessor` detecta a mensagem, chama `provider.restart()` (`POST /instance/restart/:name`) e deixa o retry do BullMQ reenviar.

Variante sem erro de conexão: depois de um `stream:error 503` a guarda reconecta ("recovered"), a sessão **recebe** normalmente, mas todo `sendText` estoura o prazo (`Evolution não respondeu em N s`). Nada saía e nada reiniciava — AC Farma, 25/11 20:16 → 26/11 10:08, ~76 mensagens perdidas. Agora o `OutboundProcessor` conta timeouts seguidos por número no Redis (`wa:send-timeouts:<id>`, janela de 10 min, zerado a cada envio que passa) e, no **3º seguido**, reinicia a instância pela mesma vaga do `claimRestart` (1 por número a cada 2 min). As mensagens que estouraram continuam como falha (o envio pode ter saído — não se reenvia às cegas). Além disso, um job a cada 5 min (`NumbersHealthProcessor`) confere o status real de cada número no provider e corrige o banco (a UI mostra "desconectado" e o botão de reconectar). Número em `pending_qr` também é conferido, mas só sobe para `connected`: depois de um **Reiniciar** a Evolution pode mandar `connecting` sem o `open` em seguida, e o painel ficava preso em "aguardando QR" com o WhatsApp funcionando. Se nem o restart resolver, reinicie o container (`docker compose restart evolution`) — as sessões ficam no banco da Evolution e reconectam sem QR.

**Por que o restart não resolvia** (Drogaria Pontual, 13/10/2026: ~1h20 sem enviar nem receber, 6 envios falhos): logo depois de ler o QR, a instância sincronizava ~1.000 contatos; o pool do Prisma da Evolution (padrão 9 conexões para 34 instâncias) esgotou (`P2024` / `deadlock detected`) e a reconexão pedida pelo WhatsApp (`stream:error 515`) nasceu morta com o estado `open`. O restart da 2.3.7 fecha o socket (já fechado: o `end()` do Baileys sai em `if (closed) return`, sem evento de close) e chama o connect, que vê `open` e não faz nada — dezenas de restarts sem efeito. Correções:
- `infra/evolution/patch-evolution-restart.mjs`: desde a etapa 3 delega à **guarda de conexão** ([29](29-reconexao-evolution.md)), que aposenta o socket atual e cria UM novo com as credenciais salvas (sem QR), juntando restarts simultâneos. A versão anterior (abaixo) esperava 3 s e criava outro socket se nenhum tivesse aparecido; "Socket novo" é outro objeto em `client` — o zumbi mantém `ws.isOpen` verdadeiro, e a 1ª versão (que olhava só isso) não reconectava (Drog. Kelly I, 17/10/2026). Mudou o patch: **rebuild da imagem da Evolution e restart do container**, que reconecta todos os números — fazer de madrugada.
- `DATABASE_CONNECTION_URI` da Evolution com `connection_limit=40&pool_timeout=30` (o Postgres dela aceita 100);
- `NumbersService.claimRestart`: no máximo um restart por número a cada 2 min entre todos os workers — automático **ou pelo painel** (`POST /numbers/:id/restart` responde 429 dentro da janela, [28](28-estabilizacao-conexao.md)). Antes era um por envio falho, e o manual não tinha trava; com o restart que recria o socket isso abriria sockets duplicados.

### Sincronização ao reconectar

Quando o número volta a `connected` vindo de outro status (QR lido de novo, sessão restabelecida),
o WhatsApp entrega **em lotes** as mensagens que chegaram enquanto ele estava fora — pode levar
minutos, e não há evento de "terminou". `numberConnectionChanged` grava `whatsapp_numbers.syncStartedAt`
e o painel mostra por **10 minutos** (`NUMBER_SYNC_NOTICE_MS`, `components/numbers/NumberSyncNotice.tsx`)
a faixa "sincronizando as mensagens recebidas enquanto estava fora" em todas as telas (dá para
fechar) e o selo no card em Números. As mensagens entram normalmente pelo webhook, uma a uma.

### Parou de receber (envia, mas nada chega)

As chaves que decifram o que **chega** podem corromper sem derrubar a sessão: o envio segue, a tela
mostra "Conectado", e a Evolution descarta cada mensagem recebida (`Message ignored with
messageStubParameters` no log) — junto somem as confirmações de entrega. Nenhum evento avisa.
Caso real: Drog. Kelly I, 12/10/2026, um dia sem receber até o cliente notar.

**Detecção** (`whatsapp/receive-stall.ts`, rodando no health check a cada 5 min): depois do último
sinal de vida do número (mensagem recebida ou entrega/leitura confirmada) e do último QR lido
(`sessionStartedAt`), saíram **≥ 3 mensagens para ≥ 2 contatos** há mais de 15 min, e nenhuma foi
confirmada. Marca `whatsapp_numbers.receiveStalledAt` e emite `number`. Um contato só com o celular
desligado não marca.
**Nota interna não é sinal de vida**: ela nasce `delivered` e nunca vai ao WhatsApp — antes contava,
e uma nota escrita na conversa zerava a detecção (Drogaria Marttins, 19/10/2026: parada desde 11:57,
nunca marcada por causa de uma nota às 15:22).

**Desmarcar**: na hora, na primeira mensagem de cliente que chega ou entrega/leitura confirmada
(`InboundService.voltouAReceber`, emite `number`) — sem esperar o health check. No health check, número
já marcado **não é reavaliado pelas regras** (isso fazia o aviso sumir e voltar a cada hora): só
desmarca com sinal de vida depois da marcação ou com QR lido de novo (`sessionStartedAt` novo).

**Segunda regra — silêncio anormal** (para número com pouco envio, onde a de cima demora horas a
juntar 3 mensagens): nenhum sinal de vida há **60 min** num horário em que, **no mesmo dia da semana
passada**, o número recebeu **≥ 5 mensagens** na mesma hora (`silenceVsLastWeek`/`isSilentTooLong`),
**e** há ao menos **uma enviada sem confirmação** depois do último sinal — silêncio sozinho (loja
parada, feriado) não acende o aviso.
Mesmo dia da semana para noite, domingo e loja fechada não virarem alarme; feriado pode dar falso
positivo (só aviso, limpa quando chegar algo). Caso Drog. Kelly I, 17/10/2026: parou às 11:12; a
regra antiga marcaria às 13:51, esta às ~12:15.

**Na tela:** faixa vermelha no topo para todos ("parou de receber mensagens") — o **×** oculta neste
navegador até uma nova ocorrência (chave `número@receiveStalledAt` em `localStorage`,
`atendo-aviso-sem-receber`) — e, em Números, o card com o passo a passo:
1. **Reiniciar conexão** (`POST /numbers/:id/restart` → `POST /instance/restart` da Evolution): fecha e
   reabre a sessão com as mesmas credenciais, sem QR. Resolve conexão travada.
2. Se continuar sem receber, **Desconectar + Conectar (QR)**: pareamento novo gera chaves novas — é o
   que resolve chave corrompida, porque o reinício reaproveita as mesmas.

O que chegou enquanto estava parado não volta: a Evolution já descartou.

**Causa encontrada (19/10/2026)** — fila do Baileys 7.0.0-rc.9 que trava, não chave corrompida, na
maioria dos casos: mensagens, recibos e notificações passam por uma única fila serial sem prazo; o
processador de mensagens offline morre na primeira exceção; e mensagem que falha fica sem ack, então o
servidor a reentrega a cada reconexão (por isso reiniciar não resolvia e o QR, que cria aparelho novo,
resolvia). Gatilho visto nos logs: mensagens `category='peer'` do próprio celular do cliente falhando
no processamento. Corrigido na imagem `v2.3.7-atendo.4` (`infra/evolution/patch-baileys-recv.mjs`):
prazo de 120 s por tarefa da fila, loop offline que segue depois de erro e NACK para mensagem que
falha sem ter recebido recibo. O upstream corrigiu no rc.10 (deadlocks, mutex, ack). Ver
[23 › 10](23-evolution-desempenho.md).

### Autenticação do webhook

A Evolution **não** manda header de autenticação no webhook global; ela manda `apikey` **no corpo**, e esse valor é o token da instância. Então:

1. Ao criar a instância passamos `token = HMAC-SHA256(EVOLUTION_API_KEY, instanceName)`.
2. No webhook, lemos `body.instance`, recalculamos o HMAC e comparamos com `body.apikey` em tempo constante.

Sem consulta ao banco, sem segredo extra, e uma instância comprometida não afeta as outras. Para testes manuais, o header `apikey: <EVOLUTION_API_KEY>` também é aceito.

### Eventos que tratamos

| Evento | O que fazemos |
|---|---|
| `messages.upsert` | Mensagens de contatos e do celular do cliente (`fromMe`), reações e edições. Grupos `@g.us` nem chegam à fila: `stripGroupEvents` os tira no controller ([Grupos restritos](grupos.md)). Tipos: ver [Tipos de mensagem recebida](#tipos-de-mensagem-recebida) |
| `messages.edited` | Edição de mensagem (ver tabela de tipos) |
| `contacts.upsert` / `contacts.update` | Nome da agenda do celular → `contacts.name` com origem `agenda` (ver [De onde vem o nome do contato](#de-onde-vem-o-nome-do-contato-contactsnamesource)). Enfileirados com 30 s de atraso |
| `messages.update` | Status (texto ou número do Baileys): `SERVER_ACK`/2→sent, `DELIVERY_ACK`/3→delivered, `READ`/4 e `PLAYED`/5 (áudio ouvido)→read, `ERROR`/0→failed. `InboundService.applyStatus` não deixa regredir (e ignora falha tardia de algo já entregue) e reemite a mensagem pelo evento `message` do socket |
| `connection.update` | `open`→connected; `connecting` é **transitório** (o WhatsApp reinicia o socket logo após parear) e não derruba um número já conectado; `close` com `statusReason` **401/402/403/406** → fechamento definitivo (a Evolution não reconecta e apaga as credenciais: aparelho removido ou conta restrita). Todo evento é registrado e o atrasado não sobrescreve o mais novo ([28](28-estabilizacao-conexao.md)). Traz `wuid` (número real que escaneou): se for diferente do cadastrado, o telefone é corrigido |
| `qrcode.updated` | QR novo → painel atualiza pelo socket |
| `call` | Ligação recebida (`WEBHOOK_EVENTS_CALL=true` nos dois compose). `parseCall` → `ParsedWebhook.calls` → `InboundService.applyCall`: vem só com `@lid` → telefone por `phoneFromLid` (`/chat/findMessages` pelo `remoteJid` @lid → `remoteJidAlt`); acha o contato (variantes do 9º dígito) e a conversa dele no número e emite `call` no socket com quem liga e para qual número. Não grava mensagem nem passa pelo `UsageService` (não é mensagem). A Evolution **não atende**: só avisa. Ver [Ligações](ligacoes.md) |
| `group-participants.update` | Entrou/saiu/adicionou/admin num grupo (`WEBHOOK_EVENTS_GROUP_PARTICIPANTS_UPDATE=true` nos dois compose; vale só depois do deploy da Evolution, [27](27-deploy-evolution.md)). Só o de grupo liberado nas conversas passa pelo filtro. `parseGroupParticipants` → `ParsedWebhook.groupEvents` → `InboundService.applyGroupEvent`: linha `type: 'system'` na conversa do grupo, fora do `UsageService`. Ver [Avisos do grupo](grupos.md#avisos-do-grupo) |
| `presence.update` | "Digitando…"/"gravando áudio…" do contato (`composing`/`recording`; o resto vira `paused`). Não grava nada: acha a conversa do contato no número e emite `typing` no socket. Exige `WEBHOOK_EVENTS_PRESENCE_UPDATE=true` no compose **e** assinatura: o WhatsApp só manda o "digitando" de quem você assinou (`presenceSubscribe`), e a Evolution só assina nos chatbots dela. Por isso `POST /conversations/:id/read` (abrir a conversa) chama `NumbersService.subscribePresence` → `POST /chat/sendPresence` com `presence: 'paused'` (assina sem o contato ver nada), no máximo uma vez a cada 2 min por contato. A assinatura cai quando a sessão da Evolution reconecta; reabrir a conversa assina de novo. Grupos ignorados. **Meta não tem equivalente** — a Cloud API não avisa quando o contato digita, então números oficiais nunca mostram o indicador |

### Tipos de mensagem recebida

Nada deve virar bolha vazia. Cada adapter traduz o payload para `type` + `text` + `media` + `content` (`MessageContent` no shared: `buttons` | `list` | `location` | `contacts`). O corpo sempre vai em `text` — busca, prévia, IA, opt-out e fluxos continuam funcionando sem conhecer a estrutura.

| Recebido | Evolution (Baileys) | Meta | Vira |
|---|---|---|---|
| Texto | `conversation`, `extendedTextMessage` | `text` | `text` |
| Mídia | `image/video/ptv/audio/document/stickerMessage` (figurinha também é baixada) | `image/video/audio/document/sticker` | `image`… + `media` |
| Localização | `locationMessage`, `liveLocationMessage` | `location` | `location` + `content.kind='location'` |
| Contato (vCard) | `contactMessage`, `contactsArrayMessage` (telefone pelo `waid`) | `contacts` | `contact` + `content.kind='contacts'` |
| Botões / template | `buttonsMessage`, `templateMessage` (hydrated), `interactiveMessage` (nativeFlow: `cta_copy`, `cta_url`, `cta_call`, `quick_reply`) | — (empresa não recebe) | `interactive` + `content.kind='buttons'` |
| Lista | `listMessage`, `interactiveMessage` com `single_select` | — | `interactive` + `content.kind='list'` |
| Resposta a botão/lista | `buttonsResponseMessage`, `listResponseMessage`, `templateButtonReplyMessage`, `interactiveResponseMessage` | `interactive` (`button_reply`/`list_reply`/`nfm_reply`), `button` | `text` + `interactiveReplyId` |
| Enquete | `pollCreationMessage*` | — | `text` ("📊 pergunta + opções") |
| Reação | `reactionMessage` | `reaction` | marca a reagida (não é mensagem) |
| Edição | `protocolMessage` com `editedMessage` → `ParsedWebhook.edits` → `InboundService.applyEdit` troca o `text` da original | — | não cria mensagem |
| Apagar / config. de temporárias | outros `protocolMessage` | — | descartado |
| Edição no formato novo (cifrada) | `secretEncryptedMessage` com `secretEncType` 2 = MESSAGE_EDIT — hoje é **a forma comum** de o celular mandar edição (1.804 em 7 dias em produção, 03/11/2026, contra quase nenhuma aberta). A Evolution não decifra: `lerEdicaoCifrada` entrega `edits[].encrypted` e o `applyEdit` decifra com o `messageSecret` do `raw` da original (`evolution-edit-crypto.ts`: HKDF-SHA256 rótulo "Message Edit" + AES-256-GCM; protobuf `protocolMessage.editedMessage`). A chave usa o **@lid** do contato, que a Evolution troca pelo telefone antes do webhook (`remoteJid = remoteJidAlt`); sem @lid no evento, o `InboundProcessor` busca a chave guardada na Evolution (`storedKeyJids` → `/chat/findMessages`, pelo id do evento e, se preciso, da original) — uma chamada por edição. Original fora do banco ou sem `messageSecret`: descartada. Outros `secretEncType` (edição de evento…): descartados (`eventoCifrado`) | — | não cria mensagem |
| Edição pelo evento próprio | `messages.edited` (`WEBHOOK_EVENTS_MESSAGES_EDITED`, ligado nos dois compose): `protocolMessage` puro ou embrulhado em `{key, message}` → mesmo `lerEdicao` → `applyEdit` | — | não cria mensagem; formato desconhecido gera `warn` no log com o payload (800 caracteres) para ajustar o parser |
| Qualquer outro | fallback `textoQualquer` (`providers/payload-text.ts`): primeiro `conversation`/`text`/`caption`/`hydratedContentText`/`contentText`/`body`/… achado no payload | idem (`unsupported`, `system`, tipos novos) | `text`; só sem texto nenhum fica `unknown` |

Envelopes (`ephemeralMessage`, `viewOnceMessage*`, `documentWithCaptionMessage`, `editedMessage`) são desembrulhados antes (`desembrulhar` em `providers/evolution-content.ts`), e o `contextInfo` (citação, anúncio, encaminhada) é procurado em qualquer nó da mensagem.

**Citação (responder mensagem)**:
- *Recebida* — Evolution: o `contextInfo` vem pendurado no tipo da mensagem **ou**, quando a resposta é texto puro (`conversation`), no topo do webhook, fora de `message` — o parser olha os dois (`contextoDaCitacao`); sem isso a resposta a status digitada no celular chegava como texto solto (o mesmo vale para o `externalAdReply` do clique em anúncio, `referralOf`). Mensagens gravadas antes da correção: `pnpm --filter @atendo/api quoted:backfill` simula a partir do `raw` salvo, `-- --apply` grava (`scripts/backfill-quoted.ts`). `contextInfo.stanzaId` → `quotedExternalId`, `contextInfo.quotedMessage` → `quotedPreview` (texto ou rótulo da mídia, `providers/quoted.ts`), `remoteJid/participant = status@broadcast` → `quotedFromStatus`; em status com foto/vídeo, `quotedMedia` (`kind`, `mimeType` e a miniatura `jpegThumbnail` em base64). Meta: `context.id` → `quotedExternalId` (a Meta não manda o conteúdo citado; sem a citada no banco a bolha mostra só o rótulo genérico).
- *Gravada* — `Message.quotedId` (id no provider), `quotedMessageId` (FK para a citada, resolvida por `externalId` + tenant no `InboundService`/`send`; null se ela não está no banco), `quotedPreview`, `quotedFromStatus`, `quotedMediaUrl`/`quotedMediaMime` (foto/vídeo do status citado no nosso storage). O `present()` monta `quoted: QuotedRef` (autor, tipo, resumo, `mediaUrl` assinada, `mediaType`) a partir da citada ou, sem ela, do `quotedPreview`.
- *Mídia do status* — depois de gravar a mensagem, o `InboundProcessor` chama `fetchQuotedMedia` (Evolution: `getBase64FromMediaMessage` com o próprio `quotedMessage`, que traz url + mediaKey) e guarda no storage. Se falhar (status já expirou, payload sem mediaKey), guarda a miniatura `jpegThumbnail`. O `quotedMediaMime` já entra na criação da mensagem (a tela mostra "carregando"); sem mídia nem miniatura, o worker o limpa (`quotedMediaFailed`). Falha aqui nunca derruba a mensagem. Migração `20261029000200_quoted_status_media`.
- *Enviada* — o painel manda `quotedExternalId`; o `OutboundProcessor` repassa `message.quotedId`. Meta: `context: { message_id }` em qualquer tipo. Evolution: `quoted: { key: { id } }` em `sendText`, `sendMedia` e `sendWhatsAppAudio` (a Evolution acha a citada no próprio banco pelo id). Se o contato apagou ou editou a citada, a Evolution guarda o conteúdo dela como `null` (status `EDITED`) e o Baileys quebra ao montar a citação — `Cannot read properties of undefined (reading 'undefined')`, antes de enviar nada. Nesse erro (`citacaoQuebrada`) o `EvolutionProvider.send` reenvia uma vez **sem a citação** e registra um aviso no log: o texto chega, só sem a resposta vinculada. Antes disso a mensagem falhava sem retry (39 de 9,4 mil respostas com citação em 7 dias, até 14/11/2026).

**Encaminhada**: Evolution lê `contextInfo.isForwarded` + `forwardingScore`; Meta lê `context.forwarded` / `context.frequently_forwarded` (sem score — `frequently` vira 5). Vai para `Message.forwarded`/`forwardingScore`. Mensagem encaminhada traz `context` sem `id` na Meta: não é citação.

**Encaminhar pelo painel** (`POST /conversations/:id/messages/:messageId/forward`) é um envio comum por destino. Nenhum dos dois providers aceita marcar o envio como encaminhado (a Cloud API não tem o campo; os endpoints REST da Evolution não expõem `contextInfo`), então o contato recebe uma mensagem normal — o selo "Encaminhada" existe só no nosso histórico.

### Mídia

Os providers **nunca precisam de URL pública** do nosso storage:

| Sentido | Meta | Evolution |
|---|---|---|
| Receber | `GET /{media-id}` devolve URL temporária; baixamos com o token | `POST /chat/getBase64FromMediaMessage/:instance` devolve base64 |
| Enviar | Upload do binário em `POST /{phone_number_id}/media` → envia pelo `id` | `sendMedia` / `sendWhatsAppAudio` com o conteúdo em base64 |

O `InboundProcessor` chama `provider.fetchMedia()` depois de gravar a mensagem; se falhar, a mensagem fica com `error = "Mídia indisponível: …"` e a UI mostra isso (a mensagem de texto nunca se perde por causa da mídia). O `OutboundProcessor` lê o arquivo do storage e passa como `MediaPayload` para `provider.send()`. Ver [03 — Arquitetura › Storage](03-arquitetura.md#storage-de-mídia).

## Origem do lead (atribuição de anúncio)

Quando o contato chega por um anúncio **Click-to-WhatsApp** (Instagram/Facebook), a primeira mensagem traz metadados do anúncio. Cada adapter normaliza isso em `InboundMessage.referral` (`LeadReferral` no shared):

| Provider | De onde vem | O que traz |
|---|---|---|
| Meta | `message.referral` | `source_type` (ad/post), `source_id`, `source_url`, `headline`, `body`, `ctwa_clid`, mídia do anúncio — completo e confiável |
| Evolution | `contextInfo.externalAdReply` (ou `conversionSource`) | `title`, `body`, `sourceUrl`, `sourceId`, `ctwaClid` — depende do que o protocolo expõe; às vezes parcial |

Na ingestão (`ConversationsService.ingestInbound`):
1. `Conversation.origin` = `ad` | `post` | `link` | `organic` (padrão) e `originData` = o referral inteiro.
2. Lead de anúncio ganha automaticamente as tags **"Anúncio"** e **"Anúncio: <título>"** (criadas por tenant, cor laranja). Isso alimenta filtro e relatório sem configuração.
3. Se o referral chegar em mensagem posterior de uma conversa orgânica aberta, a origem é atualizada.

Na UI: chip laranja "Anúncio" na lista e no cabeçalho (com o título e link para o anúncio); filtro por origem abaixo das tags. Relatórios: `groupBy: 'origin'` e `groupBy: 'campaign'` (título do anúncio), filtro `origin`.

`ctwa_clid` fica guardado para, no futuro, enviar conversões de volta ao Ads Manager (Conversions API).

## Editar nome e telefone

Botão **Editar** no cartão do número (tela Números, quem tem `numbers.manage` e gerencia o número):
nome e telefone, pelo `PATCH /numbers/:id { label, phone }`.

- **Telefone só no QR Code.** Na API oficial o telefone é o que a Meta informa no cadastro: o campo
  aparece travado e a API recusa (400).
- No QR Code o telefone digitado no cadastro não é usado para conectar (quem manda é o celular que lê
  o QR), e ao conectar o `connection.update` traz o `wuid` e o telefone real é gravado por cima
  (`numberConnectionChanged`). A edição serve para corrigir antes disso ou quando o evento não trouxe
  o telefone. O telefone importa para a isenção automática dos números da própria conta
  ([Contatos isentos](contatos-isentos.md)) e para reconhecer o número ao recadastrar.
- Conferido **com e sem o nono dígito** contra os outros números da conta, **inclusive excluídos**
  (`@@unique([tenantId, phone])`): outro número ativo → 409 com o nome dele; excluído → 409 pedindo
  para recadastrar em "Novo número", que traz o excluído de volta com o histórico.
- Não mexe no `externalId`/`instanceName` da Evolution nem na sessão: o número continua conectado.

## Adicionando um terceiro provider

1. Crie `providers/<nome>.provider.ts` implementando `WhatsAppProvider`.
2. Adicione o valor no enum `WhatsAppProvider` do `schema.prisma` e em `WhatsAppProviderKind` no shared; rode `pnpm db:migrate`.
3. Registre no `ProviderRegistry` e no `WhatsAppModule`.
4. Adicione a opção no `ProviderForm` do front.

Nada mais precisa mudar.


## Proteção contra bloqueio e banimento

O WhatsApp pune padrão de robô no número **QR**: rajada de mensagens, intervalo
sempre igual e volume alto num número recém-conectado. Três defesas, configuradas por
número na tela **Números**:

| Defesa | Como funciona |
|---|---|
| **Intervalo entre envios** | Faixas `instant` (só oficial — **padrão da Meta**), `short` 3–4s, `moderate` 3–6s (3000–6000ms, **padrão da Evolution**), `medium` 25–60s, `long` 60–250s. Vale entre quaisquer dois envios do número (todas as conversas), por isso o padrão antigo (`short` para todos) fazia a fila virar minutos com vários atendentes; a migration `send_delay_mais_rapido` passou `short` → `fast` (Meta → `instant`). `fast` (1–2s) **não é mais oferecido** (risco de banimento): a migração `send_delay_sem_rapido` passou quem estava nele — e QR em `instant` — para `moderate`; o valor continua no enum só como legado (anda a 3–6s) e o `PATCH /numbers/:id` recusa `fast`, e `instant` fora da Meta (400, `sendDelayAllowed`). Criar o número ou trocar de provider aplica o padrão do provider (`defaultSendDelay`). O valor é **sorteado dentro da faixa a cada envio** — intervalo fixo é assinatura de robô. Conta da **entrega** da mensagem anterior, e a 1ª mensagem com o número ocioso também espera um sorteio ([Envio](envio.md)) |
| **Teto diário** | **Desligado.** Saiu da tela; a migration `sem_teto_diario` zerou `sendDailyLimit` (0 = sem teto) em todos os números. O código ainda respeitaria um valor > 0 só em envio proativo (`countsTowardDailyLimit`), mas nada o configura |
| **Aquecimento** | O antigo (`warmupStartedAt`, rampa por dia) está **desligado**. Vale desde 10/2026 o aquecimento **por sessão**: 7 dias desde o QR, com contatos novos e automáticas por hora limitados — ver [Envio › Aquecimento](envio.md#aquecimento) |

Implementação: `sending-policy.ts` (puro e testado) decide faixa, teto e rampa;
`SendPacer` reserva a vaga do próximo envio no Redis com **script Lua atômico** — com
vários workers, ler e gravar em duas etapas faria dois jobs disparem juntos, que é
exatamente a rajada que se quer evitar.

Quando um envio precisa esperar, o job volta para a fila com atraso (`moveToDelayed`) em
vez de segurar o worker parado. A vaga é reservada **uma vez só** e guardada em
`pacedUntil` no job: sem isso, cada reentrada reservaria uma vaga nova e o job se
empurraria para frente indefinidamente, sem nunca enviar.

Envio que falha no provider **não** conta no teto do dia — o teto é sobre o que realmente
saiu.

Além destas, a fila aplica limites por minuto do número, intervalo mínimo e rajada por
conversa, ordem por conversa e pausa quando o número cai — ver [Envio](envio.md).


### Identificação do aparelho

`CONFIG_SESSION_PHONE_CLIENT: Windows` e `CONFIG_SESSION_PHONE_NAME: Chrome` na Evolution (os dois
`infra/docker-compose*.yml`). Sem isto a Evolution se apresenta como **"Evolution API"** — no
handshake e em *Dispositivos conectados* do celular —, marca explícita de cliente automatizado.
**Só vale para sessões novas**: número já pareado continua com o nome antigo até ler o QR de novo.

### Checklist antes do QR

O `QrModal` só mostra o QR depois de a pessoa confirmar três pontos que o sistema não mede e que
mais derrubam número: uso humano do chip há ≥ 14 dias, registro no WhatsApp há > 24 h, aparelhos
antigos removidos **antes** de ler o QR. Não fica gravado; serve para obrigar a leitura.

### Proxy

Não usado: a instância sai pelo IP do servidor. Avaliar proxy brasileiro (Evolution `/proxy/set`
por instância) só se o servidor estiver fora do Brasil.

### Quando o WhatsApp derruba o número (`401 device_removed`, `403`, `402`, `406`)

O WhatsApp pode encerrar sozinho a sessão do "aparelho conectado" (a Evolution): o
`connection.update` chega com `state: close` e `statusReason: 401` (`stream:error` `conflict
device_removed`). Ou alguém removeu o aparelho no celular, ou o WhatsApp desconfiou do uso
(conexão via QR, denúncias/bloqueios, conteúdo contra a política comercial). Caso real que
motivou isto: Drogaria Total, duas quedas em 17 h no primeiro dia de uso, reconexão 2 min
depois da segunda — e a conta terminou restrita, com o padrão de envio saudável (≈ tantas
enviadas quanto recebidas, sem campanha).

- **Detecção** (`InboundService.numberConnectionChanged`): fechamento definitivo — 401, ou 402/403/406
  (conta restrita/banida, antes tratados como desconexão comum, sem pausa) — com o número **conectado** grava
  `waRemovedAt`, `waRemovedCount` e `reconnectBlockedUntil` (`whatsapp/number-removal.ts`,
  migração `20261029000600_number_wa_removed`). O "Desconectar"/"Excluir" do painel marca
  `disconnected` **antes** do logout, então o 401 do próprio logout não conta como queda.
- **Pausa de reconexão**: 2 h na primeira queda; 24 h se cair de novo dentro de 24 h.
  `POST /numbers/:id/connect` responde **409 `reconnect_paused`** durante a pausa; com
  `{ force: true }` reconecta (fica no log quem confirmou). Não é bloqueio duro: o negócio
  pode precisar do número, mas decide sabendo do risco.
- **Tela** (`components/numbers/WaRemovedNotice.tsx`): faixa fina no topo (`WaRemovedBanner`)
  enquanto o número segue fora (até 24 h), card no número em **Números** e, ao reconectar dentro
  da pausa, o modal "Reconectar o número" com os botões "Reconectar mais tarde" e "Reconectar agora".
  **Tom sempre neutro** (cinza, `bg-field`), sem vermelho e sem as palavras risco, banimento,
  restrição ou denúncia: "o WhatsApp encerrou a conexão… é comum e se resolve reconectando", as
  causas comuns e a sugestão de esperar até o fim da pausa. Na 2ª queda em 24 h, só acrescenta
  "se continuar desconectando, fale com o suporte". O 409 da API diz "Sugerimos esperar um pouco
  antes de reconectar". Motivo (12/11/2026): os avisos vermelhos falando em banimento assustavam
  os clientes, e em 30 dias 22 das 29 quedas voltaram só reconectando. O mesmo tom vale para
  "Mensagens recebidas não estão chegando" (`ReceiveStalledNotice.tsx`) e para o checklist antes
  do QR (`QrModal.tsx`).

### Versão da Evolution

A imagem é **fixa**: `infra/evolution/Dockerfile` parte de `evoapicloud/evolution-api:v2.3.7`
(amd64 e arm64) e os dois `infra/docker-compose*.yml` fazem `build: ./evolution`
(`atendo/evolution-api:v2.3.7-atendo.4`). Com `:latest` cada deploy podia trocar o cliente WhatsApp Web
sem teste — e é ele que o WhatsApp tenta detectar. Para atualizar: testar a nova tag com um número
de teste, depois trocar o `FROM` e fazer o deploy **próprio da Evolution** (`scripts/deploy-evolution.sh`,
[27](27-deploy-evolution.md)) — o deploy comum não reconstrói nem reinicia a Evolution.

**Patch do nó `<biz>`** (`infra/evolution/patch-baileys-biz.mjs`): o Baileys da imagem (7.0.0-rc.9)
manda `interactiveMessage` sem o nó `<biz>` que o WhatsApp exige para botões nativos — a mensagem
volta `delivered` e o aparelho não mostra nada. O patch acrescenta o nó no `relayMessage`
(`native_flow_name="payment_info"` para Pix; `native_flow v=9 mixed` para copiar/link/ligar).
Se a âncora mudar numa versão nova, o build falha de propósito.

**Patches de segurança** ([26](26-backport-cve-2026-48063.md)): backport da CVE-2026-48063 no Baileys
(`patch-baileys-cve-2026-48063.mjs`) e gatilhos de texto `requestPlaceholder`/`onDemandHistSync` só
pelo próprio celular (`patch-evolution-placeholder-triggers.mjs`). Os testes de
`infra/evolution/verify-patches.test.mjs` rodam no build: se falharem, a imagem não é gerada.

**Patches de estabilidade** (`v2.3.7-atendo.4`, [23 › 9 e 10](23-evolution-desempenho.md)):
- `patch-evolution-creds-read.mjs`: leitura da credencial que falha (banco sobrecarregado) não vira
  credencial nova gravada por cima da pareada — o connect falha e a guarda tenta de novo;
- `patch-baileys-recv.mjs`: recebimento que não trava (fila com prazo, offline que não morre, NACK);
- `patch-evolution-baileys-logger.mjs`: nome da instância (`instance`) em toda linha de log do Baileys;
- `patch-baileys-status-ack.mjs` (`v2.3.7-atendo.6`, [23 › 13](23-evolution-desempenho.md)): ack da stanza
  `<status>` (stories). Sem ele o WhatsApp derruba o stream a cada ~50 min e, quando os status
  pendentes se acumulam, o número para de receber. Em teste só na Balneário pelo canário
  ([27 › Canário](27-deploy-evolution.md#canário)).
- `patch-evolution-read-lid.mjs` (`v2.3.7-atendo.7`, 09/12/2026): "marcar como lida" aceita chat `@lid`
  ([Leitura](#leitura)). Tag nova no canário do compose; promover pelo roteiro do [27](27-deploy-evolution.md).
- No compose, `DATABASE_SAVE_IS_ON_WHATSAPP: "false"` desliga o cache `IsOnWhatsapp` que o `.env` da
  imagem liga (consulta que varria a tabela inteira a cada mensagem).

## Mensagem enviada pelo celular do cliente

O WhatsApp entrega as mensagens que **saem** do número no mesmo evento das recebidas
(`messages.upsert` com `key.fromMe`). O parser descartava todas, e isso misturava dois casos
bem diferentes:

| Caso | O que deve acontecer |
|---|---|
| O painel acabou de enviar | descartar — a mensagem já está no banco |
| O cliente digitou no celular dele | **entrar no histórico como enviada** |

Descartar os dois deixava o painel com metade da conversa: aparecia o que o contato escreveu
e sumia o que o cliente respondeu do aparelho.

Hoje o parser marca `fromMe` e quem decide é o `ConversationsService`:

- o eco do próprio painel cai na **idempotência por `externalId`** (já está no banco);
- o resto vira mensagem `out` sem autor, por `ingestFromDevice`.

Três cuidados nesse caminho:

1. **Não aciona automação.** Disparar um fluxo por algo que o próprio cliente escreveu seria
   o robô respondendo ao dono do número. O `InboundProcessor` pula fluxos, agenda e
   descadastro quando `fromMe`.
2. **Não mexe em `lastInboundAt` nem nas não-lidas.** Quem falou foi o cliente, não o contato
   — e `lastInboundAt` reabriria a janela de 24h da Meta sem o contato ter escrito.
3. **Cria a conversa se não houver.** Conversa iniciada pelo celular precisa existir no
   painel, senão a resposta do contato abriria outra e o histórico nasceria partido.
4. **Não dá nome ao contato.** Nessas mensagens o `pushName` é de quem enviou — o dono do
   número —, não do contato: conversa iniciada pelo celular criava o contato chamado "Tiago".
   O parser não manda `contactName` quando `fromMe`, e `ingestFromDevice` cria o contato sem
   nome; o nome certo chega na primeira mensagem do contato. A migração
   `20261016000000_nome_contato_pushname_proprio` limpou os que já tinham nascido assim.

### Lida no celular zera as não-lidas do painel

Quando o cliente abre a conversa no WhatsApp do celular, a Evolution repassa o recibo do
aparelho como `messages.update` com `READ` numa mensagem **recebida** (`fromMe: false`). Em
`InboundService.applyStatus`, "lida" numa mensagem `in` recalcula `unreadCount` da conversa
para o número de recebidas **depois** dela (só diminui: recibo atrasado não apaga mensagem
nova) e emite `conversation` pelo socket — lista e quadro atualizam o badge. A Meta não manda
recibo de mensagem recebida, então no número oficial o badge só zera abrindo no painel.

### Leitura

O sentido inverso (painel → WhatsApp), como no WhatsApp Web:

- **Abrir a conversa** (`POST /conversations/:id/read`) com não lidas manda o recibo de leitura das
  recebidas (até 50, as mais recentes) por `NumbersService.markRead` — só Evolution conectada e só
  1:1 (recibo de grupo pede o participante). Em segundo plano: não segura a abertura.
- **Responder** marca a última recebida (`OutboundProcessor.markLastInboundRead`, uma vez por mensagem).

**Chat `@lid` (09/12/2026):** a Evolution 2.3.7 só aceitava em `/chat/markMessageAsRead` key de
telefone ou grupo e **descartava em silêncio** a de `@lid` — e ~99% das mensagens 1:1 já chegam como
`@lid`. Por isso nada era marcado como lido: o celular do número seguia com as não lidas mesmo depois
de responder pelo painel. Corrigido pelo patch `infra/evolution/patch-evolution-read-lid.mjs`
(imagem `atendo.7`); sem ele, a leitura continua funcionando só nos chats gravados por telefone.

### De onde vem o nome do contato (`contacts.nameSource`)

Prioridade **manual > agenda > whatsapp**:

| Origem | Quem grava | Pode ser trocado por |
|---|---|---|
| `manual` | ficha (`PATCH /conversations/contacts/:id`, só quando o nome muda), bloco Salvar do fluxo com destino *nome*, `sendToPhone` com nome | só outra edição manual. Apagar o nome na ficha volta para `whatsapp` |
| `agenda` | eventos `contacts.upsert`/`contacts.update` da Evolution (`InboundService.applyContactName`) ou, na criação do contato, `phonebook_entries` | outra sincronização da agenda e edição manual |
| `whatsapp` | `pushName` da mensagem recebida (nunca de mensagem `fromMe`) | qualquer um, inclusive o próximo pushName |

A regra fica em `conversations/contact-name.ts` (`pushNameTrocaNome`, `nomeDaAgendaTroca`, `trocaNaAgenda`, `agendaParaRestaurar`), testada em `test/contact-name.test.ts`.

**Agenda do celular.** Lido no código da Evolution 2.3.7: `contacts.upsert`/`contacts.update` trazem em `pushName` o `contact.name` do Baileys (nome salvo na agenda) — mas a Evolution **também** dispara esses eventos a cada mensagem, com o pushName dela (vazio quando `fromMe`), e manda o próprio número quando não há nome. Por isso:

- o parser descarta `@lid`, grupos, vazio e nome que é só o número (`nomeDeContatoValido`);
- o webhook enfileira esses eventos com **30 s de atraso**, para a mensagem que os originou já estar gravada (a fila roda com concorrência 10);
- se o contato já mandou mensagem com exatamente esse pushName, é pushName → ignorado (o caminho das mensagens cuida);
- senão é agenda: grava em **`phonebook_entries`** (agenda do número: `numberId` + telefone + nome) e, se a pessoa já é contato, aplica a ela como `agenda`;
- **não cria contato** — a agenda tem milhares de pessoas e não aparece no painel.
- **número reservado não nomeia contato** (02/12/2026). Exemplo: o celular pessoal do dono, conectado
  para ele atender. A agenda fica guardada só naquele número, mas não renomeia o contato
  (`applyContactName`) nem dá nome a contato novo (`createContact` ignora `phonebook_entries` de
  número reservado). O contato é **um só na conta**: o nome que o dono salvou no celular dele aparecia
  para quem atende pela Portaria. Nas conversas do próprio número reservado, o contato fica com o
  nome de perfil do WhatsApp. Os nomes que vazaram antes disso são desfeitos por
  `scripts/prod/ops/2026-12-02-agenda-reservada-nomes.sql`.

**A Evolution guarda UM nome por contato** e o sobrescreve com o nome de perfil do WhatsApp quando a pessoa manda mensagem — o nome da agenda some de lá. `phonebook_entries` é a nossa cópia e não pode seguir essa troca:

- a troca pelo pushName de mensagem é barrada pela regra acima (o nome já veio em mensagem);
- a pessoa pode trocar o nome de perfil **sem mandar mensagem**, e a Evolution avisar como se fosse agenda. Por isso toda troca em `phonebook_entries` guarda o nome anterior (`previousName`, `trocaNaAgenda`) e sai no log (`agenda <numberId> …1234: "A" → "B"`). Quando chega mensagem com pushName **igual** ao nome atual e há anterior, a troca era o perfil: volta para o anterior, no contato também se o nome dele veio dessa agenda (`agendaParaRestaurar`, log `warn`). Até essa mensagem chegar, o contato fica com o nome de perfil;
- caso real que motivou isto (06/10/2026): celular pareado em 03/10, contato mandou mensagem em 04/10, `phonebook_entries` só passou a existir em 06/10 — o nome da agenda já tinha sido sobrescrito na Evolution e não havia cópia. Contato que perdeu o nome assim só volta repareando o QR (reenvia a agenda) ou com nome manual na ficha.

**Sincronização periódica da agenda** (`whatsapp/contacts-sync.ts`). O webhook perde o que chega com a instância fora do ar ou durante deploy; por isso, **diariamente às 03:00 no fuso `America/Sao_Paulo`** o worker relê a agenda inteira de cada número Evolution conectado (`provider.listContacts` → `POST /chat/findContacts` sem filtro, mesmo filtro do webhook) e passa só o que mudou desde a última vez (`InboundService.syncPhonebook`, comparando com `phonebook_entries`) pela **mesma** regra do `applyContactName`. Também não cria contato. Em *Números*, **Sincronizar agenda** (`POST /numbers/:id/contacts/sync`, `numbers.manage`) põe um número na fila na hora — **no máximo uma vez por dia por número** (`jobId` fixo: clicar de novo não empilha; o job concluído fica guardado 24 h e, antes disso, a API responde 429 *"já foi sincronizada hoje, tente de novo em N h"*; falha não conta). A Meta não expõe agenda — `listContacts` não existe lá. A agenda sincronizada aparece na busca do **Nova conversa** (seção "Agenda do celular"), para iniciar conversa com quem ainda não é contato.

O scheduler mantém o id `contacts-sync` e usa `{ pattern: '0 3 * * *', tz: 'America/Sao_Paulo' }`, substituindo o intervalo anterior. Nomes recebidos e já salvos são comparados com `trim` e espaços em branco repetidos reduzidos a um; novas gravações usam essa normalização. Assim, `Flávia Rezende` e `Flávia  Rezende` não geram atualização diária.

Na sincronização em massa, os IDs dos contatos alterados são acumulados por número, sem emitir durante cada atualização. Ao terminar o lote (inclusive em falha parcial), uma consulta por tenant busca as conversas afetadas e emite **uma vez por conversa**, deduplicada. O webhook `contacts.upsert/update` mantém a emissão imediata. O botão manual e o limite de uma sincronização a cada 24 horas permanecem iguais.

**Contato novo nasce com o nome da agenda.** Ao criar o contato (primeira mensagem dele, ou a primeira enviada pelo celular do cliente), `InboundService.createContact` consulta `phonebook_entries` do tenant — de preferência a agenda do número onde a conversa acontece (`escolherDaAgenda`) — e cria com origem `agenda`; sem registro, usa o pushName (`whatsapp`). Assim o reparear por QR, que traz a agenda inteira, só é preciso **uma vez**: o que for salvo no celular depois chega pelo mesmo evento.

**Contato que nasce sem nome** (conversa começada pelo celular do cliente): o processor pergunta à Evolution (`POST /chat/findContacts`, `provider.contactName`). O que ela guardou mistura agenda e pushName, então entra como `whatsapp`.
 Antes, **toda mensagem recebida trocava o nome pelo pushName**, desfazendo a correção feita na ficha. A migração `20261017000000_contact_name_source` marcou como `manual` quem tinha nome diferente do pushName da última mensagem recebida (nome que só pode ter vindo da ficha, de fluxo ou de cadastro).

Vale só para a Evolution: na API oficial o número não é operado por um aparelho.

### Índices no banco da Evolution

A Evolution v2 cria a tabela `Message` só com índice em `instanceId`, e busca mensagens por campos de dentro do JSON `key`. Com ~3,5 mi de linhas, cada busca varria a instância inteira (até 350 mil linhas) e o `evolution-db` levou o servidor a 100% de CPU (16/10/2026). Índices criados à mão em produção (`CREATE INDEX CONCURRENTLY`, ficam no volume; recriar se o banco da Evolution for restaurado do zero):

```sql
CREATE INDEX CONCURRENTLY "Message_instanceId_keyId_idx"            ON "Message" ("instanceId", ("key"->>'id'));
CREATE INDEX CONCURRENTLY "Message_instanceId_remoteJid_idx"        ON "Message" ("instanceId", ("key"->>'remoteJid'));
CREATE INDEX CONCURRENTLY "Message_instanceId_messageTimestamp_idx" ON "Message" ("instanceId", "messageTimestamp");
-- o Prisma da Evolution (findMessages) filtra por `key #> '{campo}' = jsonb`, que os de cima não cobrem
CREATE INDEX CONCURRENTLY "Message_instanceId_keyIdJson_idx"        ON "Message" ("instanceId", ("key" #> '{id}'));
CREATE INDEX CONCURRENTLY "Message_instanceId_remoteJidJson_idx"    ON "Message" ("instanceId", ("key" #> '{remoteJid}'));
CREATE INDEX CONCURRENTLY "Message_instanceId_remoteJidAltJson_idx" ON "Message" ("instanceId", ("key" #> '{remoteJidAlt}'));
```


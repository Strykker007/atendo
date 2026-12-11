# 05 — Planos, uso e cobrança

## Objetivo

Duas coisas ao mesmo tempo: **não ter prejuízo** (custo da Meta e infra cobertos) e **não perder cliente** (avisar antes de bloquear, dar caminho de upgrade).

## Onde o custo realmente está

| Origem | Custo | Observação |
|---|---|---|
| Meta — resposta livre (janela 24h) | R$ 0 | É o caso típico de atendimento |
| Meta — template | Cobrado por mensagem entregue | Marketing é o mais caro; utility/auth baratos |
| Evolution | R$ 0 por mensagem | Custo é o servidor (rateado em `WhatsAppNumber.infraCostMonth`) |

Conclusão: para um SaaS de **atendimento** o limite de mensagens serve mais para criar tiers e proteger infra; o custo variável real é template. Por isso templates têm cota **separada** e nunca devem ser ilimitados em plano fixo.

## Planos

Tabela `plans`. `limits` é jsonb com o formato `PlanLimits` (`packages/shared/src/plans.ts`):

```ts
{
  maxNumbers: 3,                  // números de WhatsApp (conexões) — null = ilimitado
  maxAgents: 6,                   // atendentes/gerentes ativos — null = ilimitado
  maxFlows: 10,                   // fluxos ATIVOS (rascunho desativado não conta) — ausente/null = ilimitado
  maxQuickReplies: 200,           // respostas rápidas — ausente/null = ilimitado
  maxCompanies: 3,                // empresas/unidades (docs/empresas.md) — ausente/null = ilimitado
  includedMessagesMonth: 10000,   // mensagens ENVIADAS incluídas — null = ilimitado
  includedTemplatesMonth: 500,    // templates incluídos — null = ilimitado (custo Meta sem teto!)
  // includedConversationsMonth: null = ilimitado; AUSENTE = 0 (planos antigos limitavam por mensagem)
  overagePricePerMessage: 0.02,   // null = não permite excedente
  overagePricePerTemplate: 0.6,
  hardLimit: false,               // true = bloqueia ao estourar; false = cobra excedente
  graceDays: 7,                   // tolerância após falha de pagamento
  features: ['flows', 'scheduling'] // funcionalidades plugáveis (docs/10 e 13); ausente = nenhuma
  // 'proactive_messaging' = falar primeiro com quem não escreveu em 24h, só pelo número oficial (envio.md#envio-frio)
  // 'consultant_ranking' = ranking de consultores + metas mensais (metas.md)
  // 'satisfaction_surveys' = pesquisa de satisfação no encerramento + relatório (pesquisa-de-satisfacao.md)
  // 'pix_payments' = Pix automático no orçamento, baixa pelo webhook do Asaas da empresa (orcamentos.md#pix-automático)
  // 'groups_inbox' = grupos marcados "Mostrar nas conversas" aparecem no painel como chat livre (grupos.md#grupos-nas-conversas)
  //   Os dois entraram em TODOS os planos existentes (migração 20261130000100) para ninguém perder o ranking que já usava
}
```

Seed cria três: Starter (fixo, `hardLimit: true`), Pro e Business (híbridos com excedente).

Incluído ilimitado (`null`) nunca bloqueia nem gera excedente (`quota.ts`, `reconcile`) e não dispara alerta de 80%/100%. Na tela de Planos, conversas/mês, mensagens/mês e templates/mês têm o mesmo marcador "Ilimitado" dos limites de quantidade; templates ilimitados mostram aviso de custo.

IA não tem um `aiEnabled` à parte: liga/desliga pelas funcionalidades `ai_copilot` (sugestão, reescrita, resumo), `ai_transcribe` (transcrição de áudio), `ai_vision` (leitura de fotos pela IA, [agente](agente-ia.md#fotos-do-cliente)) e `ai_flows` (IA no robô), como qualquer recurso cobrado à parte. **`ai_flows` e `sales_ai` exigem `ai_transcribe`** (`PLAN_FEATURE_REQUIRES`, desde 10/12/2026): a IA precisa entender os áudios do cliente ([transcrição automática](transcricao-de-audio.md#transcrição-automática-para-a-ia)).

### Modalidade de cobrança e planos gratuitos

Colunas em `plans` (não em `limits`, porque mudam o comportamento do gateway):

| Campo | Valores | Efeito |
|---|---|---|
| `billingCycle` | `free \| monthly \| yearly \| custom` | `monthly`/`yearly` viram price recorrente no Stripe e vão para o checkout. `free` e `custom` **nunca** têm price e não aparecem para o cliente em `/plano` |
| `isFree` | bool | Sempre igual a `billingCycle = free` — a API mantém os dois em sincronia (`plan-rules.ts → normalizePlan`) |
| `durationDays` | int ou null | Só em gratuito: dias de degustação. `null` = **gratuito permanente** |
| `priceYear` | decimal ou null | Só em anual: valor cobrado por ano. `priceMonth` guarda o **equivalente mensal** (`priceYear / 12`), que é o que MRR, margem e reajuste somam |

**Gratuito** (cortesia, degustação, freemium):

- Ao salvar, a API zera os preços, força `billingModel: fixed`, `hardLimit: true` e anula os excedentes — plano sem fatura não tem onde cobrar excedente, e `hardLimit: false` viraria uso sem limite.
- Só o dono atribui (Clientes → plano). O checkout recusa plano gratuito/personalizado: sem isso um cliente pagante se rebaixaria sozinho para a cortesia.
- Ao atribuir (`StripeService.assignPlan`): assinatura `active` na hora, `priceMonth = 0`, `externalId = null`, período = degustação (ou um mês rolante, se permanente). **Se o cliente tinha assinatura paga no Stripe, ela é cancelada antes** (sem proporcional); se o cancelamento falhar, nada muda. O webhook desse cancelamento é ignorado para não tirar o cliente da cortesia.
- Sem Stripe não há fatura nem `invoice.created`, logo nenhum excedente é cobrado.
- Criar cliente já num plano gratuito: assinatura nasce `active` (os pagos seguem nascendo `trialing`).
- Job diário (`expireFreePlans`, junto da reconciliação): degustação vencida → `suspended` + e-mail "seu período gratuito terminou" (recebe mensagens, não envia; o cliente assina um plano pago em `/plano` e o webhook reativa). Permanente → só rola `currentPeriodEnd` um mês. O job lê o `durationDays` **atual** do plano: tornar o plano permanente estende quem já está nele.

**Vencimento** (`Subscription.currentPeriodEnd`): coluna *Vencimento* em Clientes — vermelho se vencido, âmbar até 7 dias; gratuito permanente mostra "Não vence". O dono edita a data em Clientes → Editar **só quando a assinatura não tem gateway** (personalizado, gratuito, atribuída à mão); com Stripe/Asaas o webhook é a fonte e o campo fica só leitura. Em degustação gratuita a data é a que o `expireFreePlans` usa — mudar estende ou encurta o teste. Nos demais planos sem gateway a data é **controle**: a data vencida sozinha não suspende; o dono muda o status. **Exceção — mensalidade cobrada pelo painel de Vencimentos** (Pix avulso no Asaas, fatura com item `group`): vencida sem pagamento, o cliente vira `past_due` com a carência do plano contada do vencimento (mínimo 2 dias a partir da marcação, para o e-mail de aviso chegar antes) e o job diário suspende quando ela acaba (`AsaasService.markOverdueDues`, no webhook `PAYMENT_OVERDUE` e no job `reconcile`, antes do `suspendOverdue`). Pagou → `settleConsolidated` volta a `active`. Item só de empresa (`company`) não mexe na assinatura do cliente. Até 16/11/2026 esse caso ficava `active` para sempre.

**Grupo de empresas:** o cliente pode pagar por empresa (plano × empresas ativas, `subscriptions.units`) e cada empresa pode ter assinatura própria, com painel de vencimentos e pagamento em boleto/PIX único — ver [Empresas → Cobrança](empresas.md#cobrança).

**Personalizado** (`custom`): valor negociado e cobrado por fora. Sem Stripe, sem checkout; o dono atribui em Clientes como hoje (status manual).

**Trocar a modalidade** de um plano com assinantes é recusado (400): deixaria assinatura no Stripe cobrando um plano gratuito, ou cliente "pago" sem cobrança. O caminho é criar outro plano e mover os clientes. Sem assinantes, virar gratuito/personalizado arquiva o price no Stripe; mensal↔anual cria um price novo com o intervalo certo.

### Limites de quantidade

`UsageService.assertRoom(tenantId, limite, adicionando)` conta o uso atual e recusa com 403 quando passaria do teto (`null`/ausente = ilimitado). O que já existe acima do limite (ex.: plano rebaixado) continua funcionando — o limite só barra criar/ativar.

| Limite | Conta | Onde é checado |
|---|---|---|
| `maxNumbers` | números ativos | `POST /numbers` (`@RequireLimit`) |
| `maxAgents` | agentes + gerentes ativos | `POST /tenants/me/agents` (`@RequireLimit`) |
| `maxFlows` | fluxos com `isActive` | criar ativo, ativar no `PATCH`, ativar em lote (o lote inteiro é recusado se não couber). Duplicar/importar criam desativados e não contam |
| `maxQuickReplies` | respostas rápidas | criar, duplicar e importar (tudo ou nada) |
| `maxCompanies` | empresas/unidades cadastradas | `POST /companies` (`@RequireLimit`) |

### Onde o custo é cadastrado

O "custo do mês" do Financeiro soma três coisas, e duas delas precisavam de cadastro:

| Custo | Onde se cadastra | Natureza |
|---|---|---|
| **Por cliente do plano** (`plans.costMonth`) | Planos → campo *Custo por cliente* | estimativa do dono: suporte, infra rateada, licenças |
| **Por linha** (`whatsapp_numbers.infraCostMonth`) | Números → *Custo mensal desta linha*, visível **só para o dono** (inclusive entrando como o cliente) | servidor, chip, taxa do provider |
| **Por mensagem** (`provider_pricing`) | tabela, por enquanto só no seed | medido no ledger a cada envio |

Os dois primeiros não existiam em lugar nenhum: `infraCostMonth` estava no banco mas **nenhuma rota escrevia nele**, então o custo de infra era sempre zero, e não havia custo por plano. Resultado: a margem do Financeiro era, na prática, a receita.

O campo da linha é descartado quando quem edita não é o dono — silenciosamente, porque um 403 confirmaria que o campo existe. Como o dono mexe nisso **entrando como o cliente**, a checagem aceita também o token de impersonação (que carrega papel de admin do cliente).

Com custo cadastrado, **Planos** passa a mostrar a margem por plano no cartão e o **Financeiro** mostra margem por plano ao lado do MRR. Sem custo, a margem não aparece: "margem = receita" é mentira confortável, e é o tipo de número que vira decisão de preço.

### Criar e editar planos (dono do sistema)

Tela **Planos**, na área do dono. Até então o catálogo só existia no seed: criar um pacote para um cliente exigia mexer no código, e por isso nenhum plano novo nascia — a transmissão em massa ficou pronta e trancada por falta de um plano que a liberasse.

A tela cobre tudo que o `PlanLimits` aceita: interruptor **Plano gratuito** (permanente ou por N dias — desabilita e zera o preço), modalidade (mensal, anual, personalizado), limites de números, usuários, fluxos ativos e respostas rápidas (cada um com "Ilimitado"), unidade de cobrança (conversa ou mensagem), incluídos, excedentes, bloquear x cobrar, tolerância no pagamento, funcionalidades plugáveis e os três controles de IA (interações incluídas, excedente e **teto de custo**).

Na lista, plano gratuito leva o selo **Gratuito** e mostra "N dias grátis" ou "Gratuito permanente"; anual mostra o valor por ano.

**Stripe:** ao salvar (mensal/anual), o produto e o preço recorrente são criados automaticamente. Quando a cobrança está ligada e o plano fica sem preço, o cartão mostra "sem Stripe" — porque sem preço o cliente não consegue assinar, e descobrir isso no clique do checkout é tarde.

**Mudar o valor de um plano existente** cria um preço novo no Stripe e arquiva o anterior: preço é imutável lá. **Quem já assina continua no antigo** até trocar de plano — reajustar por baixo seria mexer no que o cliente contratou sem avisar.

### Reajuste de quem já assina

No Stripe o preço de uma assinatura **não muda sozinho**: sem nada, quem entrou hoje pagaria o preço de hoje daqui a dez anos. Era a única parte do faturamento que só andava para trás.

Ao mudar o preço de um plano que tem assinante, a tela pergunta o que fazer com ele:

| Opção | O que acontece |
|---|---|
| **Manter** (padrão) | Ninguém é tocado. O valor novo vale só para quem assinar daqui para frente. |
| **Avisar e reajustar** | Grava a data (`plans.priceAppliesToExistingAt = hoje + aviso prévio`, padrão 30 dias) e manda o e-mail **na hora do agendamento** — a graça do aviso prévio é o cliente ter tempo de decidir, inclusive de sair. |
| **Aplicar agora** | Sem aviso. Existe para corrigir preço digitado errado, não para reajustar. |

A rotina diária (`BillingProcessor`, 03:00 UTC) aplica os reajustes vencidos: troca o `price` do item da assinatura no Stripe com **`proration_behavior: 'none'`** — o valor novo entra na próxima fatura inteira, em vez de gerar uma cobrança quebrada no meio do mês —, grava `subscriptions.priceMonth` e manda a confirmação. Falha de um cliente não impede os outros, e o plano sai da fila mesmo assim: quem não migrou continua aparecendo como "no preço antigo" em vez de o sistema insistir calado todo dia.

`subscriptions.priceMonth` é **o preço contratado por aquele cliente** e é a fonte da verdade do que ele paga: alimenta o painel dele, o MRR e a margem. Somar `plans.priceMonth` inflaria a receita com um valor que ninguém está pagando. É gravado em toda atribuição de plano (criação pelo dono, troca de plano, webhook do Stripe — neste último vindo do valor real do item da assinatura).

Verificado em modo de teste com assinatura real no Stripe: agendamento mantém o cliente em R$ 597 e avisa; aplicação troca para R$ 697 com **zero itens de proporcional** e próxima fatura de R$ 697; e uma mudança sem aplicar deixa o cliente intacto no Stripe, marcado como "1 no preço antigo".

**Apagar** só é permitido quando ninguém assina; com assinante, a API responde 400 e a tela desabilita o botão, porque apagar levaria junto o histórico de faturamento. O caminho é **desativar**: some do checkout e quem já assina continua. Ao apagar, o produto também é arquivado no Stripe.

### Personalização por cliente

Um cliente fica no plano base (ex.: *Starter I*) com **valor, limites e vigência negociados só para ele** — sem criar um plano por cliente. Tela: **Clientes → coluna Plano → "Personalizar"** (só o dono). Tabela `plan_overrides`, uma por cliente.

| Campo | Regra |
|---|---|
| Mensalidade | Opcional (vazio = preço do plano). Por unidade no grupo consolidado (× `units`); em plano anual é o equivalente mensal (cobra × 12). Plano gratuito e assinatura viva no Stripe não aceitam (400) — no Stripe o valor é o `price` do catálogo. |
| Limites | Só os marcados sobrescrevem: `maxNumbers`, `maxAgents`, `maxFlows`, `maxQuickReplies`, `maxCompanies`, `includedMessagesMonth`, `includedConversationsMonth`, `includedTemplatesMonth`, `includedAiInteractionsMonth`, `includedSalesAnalysesMonth` (`null` = ilimitado; IA não tem ilimitado). `features` substitui a lista inteira do plano. Excedente, `hardLimit` e carência não são personalizáveis — isso é outro plano. |
| Vigência | `expiresAt` opcional (último dia, inclusive, horário de Brasília). Sem data = vale enquanto o cliente estiver no plano. |

**Vale só no plano em que foi feita** (`plan_overrides.planId`): trocar de plano desliga (o negociado era para aquele plano), voltar a ele religa se ainda estiver na vigência.

Onde é aplicada — sempre antes da regra do plano:

- **Limites**: `UsageService.limits()` devolve o plano com a personalização por cima (`mergeLimits`, em `packages/shared`). É a única porta: `PlanLimitGuard`, `FeatureGuard`, `canSend`, alertas, excedente da reconciliação, IA e `/billing/usage` leem dali. A vigência vale na leitura, sem esperar job.
- **Valor**: materializado em `subscriptions.priceMonth` (o preço contratado que vencimentos, MRR, margem e o painel do cliente já leem) e levado ao Asaas (`PUT /subscriptions/:id`, próximas cobranças) **antes** de gravar — se o Asaas recusar, nada muda. Checkout do Asaas no mesmo plano, `syncGroupUnits` e `assignPlan` (voltar ao plano personalizado) usam o valor negociado.
- **Reajuste**: quem tem valor negociado sai do reajuste do plano (aviso, aplicação e contagem "no preço antigo").
- **Fim**: a rotina diária (`PlanOverridesService.expireDue`) devolve o preço de tabela do plano à assinatura e ao Asaas e marca `endedAt`; falha no Asaas não marca, e tenta de novo no dia seguinte. Remover a personalização faz o mesmo na hora.

O cliente vê "Condições personalizadas (até …)" em Plano e uso (`customPlan` em `/billing/usage`).

Atalho de desconto: no diálogo, digitar **"% off"** preenche a mensalidade com o preço do plano menos o percentual (e digitar o valor mostra o % equivalente). O que fica gravado é o valor.

### Empresa de dono do sistema

Empresa com dono do sistema marcado e ativo ignora o plano: todos os recursos, sem limites nem
quota de envio. **IA segue o plano** (incluído + teto; passou, saldo de IA) (`ownerLimits`, [donos-do-sistema.md › Acesso amplo](donos-do-sistema.md#acesso-amplo)).
A assinatura e o ledger seguem normais.

### Promoções

"Quem assinar até a data tal ganha x% por N meses." Tela: **Planos → Promoções** (só o dono). Tabela `promotions`: `discountPercent` (até 99%), `durationMonths`, `planIds`, janela de adesão `startsAt`–`endsAt` (último dia inclusive, horário de Brasília), `isActive` para encerrar antes.

Não tem motor próprio: **ao assinar, a promoção vira uma personalização do cliente** (`plan_overrides` com `priceMonth` = preço do plano − x%, `expiresAt` = hoje + N meses, `promotionId`). Daí em diante vale tudo da seção anterior: valor no Asaas, fora do reajuste, volta ao preço de tabela quando o prazo acaba.

- **Automático**: checkout do Asaas (aplica e grava a personalização só depois que o Asaas aceitou a assinatura com o desconto) e **Novo cliente** criado pelo dono (nasce com o desconto; o prazo conta da criação, inclusive o teste). Troca manual de plano na tela Clientes não aplica.
- **Um cliente, à mão**: Clientes → Personalizar → **Aplicar promoção**. Exceção do dono: vale fora da janela de adesão e em plano que não está na promoção; o % incide sobre o preço do plano atual do cliente, por N meses a partir de hoje. Substitui a personalização que houver (valor, limites e vigência).
- **Todos de uma vez**: Planos → Promoções → **Aplicar a todos**: vai para todo cliente ativo que assina hoje um dos planos da promoção. Ficam de fora (e a tela lista quem e por quê) os que já têm personalização valendo — não se mexe em acordo feito —, os que já têm esta promoção, os desativados e os do Stripe.
- A promoção **não guarda lista de clientes**: quem tem o desconto é quem tem a personalização; quem ganhou e quando está no livro de descontos.
- **Não acumula**: quem já tem personalização valendo no plano escolhido fica com ela. Duas promoções no mesmo plano: vale a maior.
- **Uma vez por cliente**: quem já aproveitou uma promoção (`plan_overrides.promotionId`) não aproveita a mesma de novo trocando de plano.
- **Stripe**: sem promoção (o valor é o `price` do catálogo); com o Stripe como gateway, `/billing/plans` não anuncia promoção.
- **Plano anual**: o desconto vale sobre a cobrança anual feita dentro do prazo.
- Editar ou apagar a promoção vale para quem assinar dali em diante; quem já ganhou mantém até o fim do prazo dele.

O cliente vê a promoção no card do plano em Plano e uso (`promotion` em `/billing/plans`, já com as regras aplicadas para ele).

### Livro de descontos

Tabela `discount_grants`: **uma linha por concessão** de valor diferente do de tabela — promoção ou negociado —, para contabilidade. Nunca é apagada nem reescrita; só ganha `closedAt` quando termina antes do previsto. Plano, cliente e promoção são copiados por nome no momento (`planName`, `tenantName`, `promotionName`), e apagar qualquer um deles não apaga o registro (FK `SET NULL`).

| Quando | `kind` / `source` |
|---|---|
| Checkout do Asaas com promoção | `promotion` / `checkout` |
| Novo cliente com promoção | `promotion` / `tenant_create` |
| Dono aplica promoção a um cliente | `promotion` / `manual` (com quem concedeu) |
| Aplicar a todos | `promotion` / `bulk` (com quem concedeu) |
| Dono salva valor personalizado (só quando valor ou vigência mudam) | `negotiated` / `manual` |
| Cliente volta ao plano que tem valor negociado vigente | o da personalização / `plan_return` |

Encerra (`closedAt`) a que estava correndo: nova concessão para o mesmo cliente, personalização removida ou sem valor, troca de plano (inclusive para gratuito). O fim pelo prazo não precisa de nada: `endsAt` já diz.

Cada linha guarda preço de tabela, valor concedido, % (negativo = acima da tabela), unidades do grupo, início, fim previsto e quem concedeu (`null` = automático). `DiscountLedgerService` é o único que escreve, e só depende do Prisma.

**Financeiro → Descontos**: desconto vigente/mês (da mesma fonte do MRR: personalizações valendo hoje), desconto do mês e do período pelo livro (`grantDiscountIn`: diferença × unidades em cada mês em que a concessão valeu), a tabela completa e **Exportar CSV** (`;`, vírgula decimal, UTF-8 com BOM — abre direto no Excel). O KPI de MRR mostra quanto deixa de entrar em descontos.

## Preços do provider

Tabela `provider_pricing` — `(provider, country, category, unitPrice, validFrom)`. `PricingService.unitCost` pega a linha mais recente com `validFrom <= agora`. Quando a Meta reajustar, **insira** uma linha nova (não edite a antiga: o histórico do ledger continua correto).

O custo do ledger é **estimativa**; o cliente vê ao lado o valor real apurado pela Meta em [Gasto com a Meta](gasto-meta.md).

## Ledger — fonte da verdade

Cada mensagem (entrada e saída) grava uma linha em `message_usage`:

```
tenantId, numberId, messageId, provider, direction, billingCategory, providerCost, occurredAt
```

É append-only. Tudo abaixo deriva dele.

## Contadores rápidos (Redis)

`usage:<tenant>:<YYYY-MM>:messages|messagesIn|templates`. Incrementados no `record()`. São o que o `QuotaGuard` lê antes de cada envio — sem tocar no Postgres a cada mensagem.

`UsageService.reconcile()` (job diário 03:00 UTC via BullMQ scheduler) recalcula a partir do ledger e grava em `usage_counters` + Redis. Se o Redis for zerado, a reconciliação corrige.

## Quota antes de enviar

`UsageService.canSend(tenantId, 'messages' | 'templates')`:

```
sem assinatura          → bloqueia
suspended / canceled    → bloqueia
usado < incluído        → ok
hardLimit = false e overagePrice ≠ null → ok (vai cobrar excedente)
senão                   → bloqueia com mensagem "Limite do plano atingido (N/mês)"
```

O front mostra um banner no lugar do campo de digitação quando estourou (`ChatPane`).

Limites de **quantidade** (números, atendentes, fluxos ativos, respostas rápidas): ver *Limites de quantidade* acima. `PlanLimitGuard` + `@RequireLimit('maxNumbers')` nos endpoints de um item só; `UsageService.assertRoom` nos de lote.

## Alertas

Ao passar de **80%** e **100%** da unidade do plano (mensagens **ou** conversas) ou de templates, `usage_alerts` registra (chave única por tenant/período/métrica/threshold — nunca dispara duas vezes) e manda e-mail aos admins.

**Banner e bloqueio da caixa de resposta na tela:** `GET /billing/usage` devolve `quota` (`quotaStatus` em `quota.ts`) — `unit`, `ratio` (maior uso/incluído entre a unidade do plano e templates; `null` = ilimitado), `metric`, `blocked` + `reason` (a **mesma** decisão de `decideCanSend` usada no envio), `templatesBlocked` e `overage`. O front (`UsageBanner`, `ChatPane`) só lê `quota`; **não recalcula** a partir de `limits`/`used`. Recalcular no front já mostrou "92% do plano" (e travaria o chat) para um plano por conversa ilimitado, porque dividia mensagens enviadas por `includedMessagesMonth`, campo que nesse plano não limita nada.

## Gateway: Stripe ou Asaas

Os dois coexistem; o **env escolhe quem vende**: com `ASAAS_API_KEY` preenchida, checkouts novos vão para o Asaas (PIX + cartão, em modal na própria tela `/plano`); sem ela, para o Stripe. Assinaturas que já existem seguem no gateway onde nasceram (`subscriptions.gateway`) — o webhook do Stripe continua processando as dele enquanto `STRIPE_SECRET_KEY` existir. Um cliente com assinatura viva no Stripe não consegue abrir outra no Asaas (400), para não ser cobrado duas vezes. `GET /billing/usage` devolve `gateway` (dos checkouts novos) e `subscriptionGateway` (da assinatura atual): o front mostra o portal do Stripe ou o botão "Pagar" do Asaas conforme o segundo.

## Cobrança com Asaas (PIX, boleto e cartão)

Código: `apps/api/src/modules/billing/asaas.service.ts` (+ `asaas.controller.ts`). Mesmo modelo do Stripe: tenant vira Customer (`tenants.asaasCustomerId`), a assinatura do Asaas é a fonte da verdade, `subscriptions`/`invoices` são espelhos. No Asaas não há "price": o valor (`priceMonth`, ou `priceYear` com ciclo `YEARLY` no plano anual) vai na própria assinatura, então plano não precisa de sync.

### Boleto

Checkout com `billingType: 'BOLETO'` cria a assinatura recorrente por boleto no Asaas. O boleto é **registrado no CPF/CNPJ do Customer** (o pagador é o cliente), então o checkout exige **CEP e número** (`customer.postalCode`/`addressNumber`, 400 sem eles). Assinatura nova por boleto vence em **3 dias** (`BOLETO_FIRST_DUE_DAYS`), não hoje: o boleto compensa em 1–3 dias úteis. Troca para boleto numa assinatura que já existe muda a forma da cobrança em aberto (`updatePendingPayments`).

- **Renovação**: quem gera o boleto de cada ciclo é o próprio Asaas, sozinho, antes do vencimento. O nosso lembrete ([abaixo](#lembretes-da-mensalidade)) leva a linha digitável e o PDF.
- **Tela**: `PaymentView.boleto = { url (bankSlipUrl), line (GET /payments/:id/identificationField) }`. O modal mostra linha digitável + "Baixar boleto (PDF)" e, recolhido, o Pix da mesma cobrança (o boleto do Asaas também aceita Pix, que cai na hora).
- **Carência**: a compensação de 1–3 dias úteis cabe na `graceDays` padrão (5). Plano com `graceDays` menor que 3 suspende quem pagou o boleto no dia.

### Configurar

1. `ASAAS_API_KEY` (sandbox: crie conta em sandbox.asaas.com e use `ASAAS_BASE_URL=https://api-sandbox.asaas.com/v3`; produção: `https://api.asaas.com/v3`, o padrão).
2. Webhook no painel do Asaas → `https://<api>/webhooks/asaas`, com um token de autenticação qualquer, copiado para `ASAAS_WEBHOOK_TOKEN`. Eventos de cobrança (`PAYMENT_*`) e de assinatura (`SUBSCRIPTION_DELETED`/`INACTIVATED`).
3. Cartão: a tokenização (`/creditCard/tokenizeCreditCard`) precisa estar habilitada na conta do Asaas — em produção é pedida ao gerente da conta. No sandbox já vem ligada.
4. `ASAAS_AUTO_ENROLL=true` (opcional, padrão `false`): o job diário migra sozinho para o Asaas quem paga sem gateway e já tem CPF/CNPJ ([Migração](#migração-para-o-asaas)). Ligue depois da primeira migração conferida pela prévia.

Desde 16/11/2026 os clientes no Asaas são criados com `notificationDisabled: false`: **quem avisa da mensalidade de quem assina pelo Asaas é o próprio Asaas** (e-mail/SMS com boleto e Pix; padrão da conta: 10 dias antes, no dia e depois do vencimento; SMS/WhatsApp dele custam por envio, configure no painel do Asaas). O nosso e-mail (Brevo) ficou só para quem ainda está sem gateway ([Lembretes](#lembretes-da-mensalidade)). Quem já assinava antes disso nascia com os avisos desligados: a rodada de migração (`enrollAll` sem `dryRun`) liga os avisos deles (`enableNotifications`).

5. `ASAAS_SUBSCRIPTION_LEAD_DAYS` (padrão `40`): com quantos dias de antecedência o Asaas gera cada parcela (padrão da conta; o gerente de contas pode trocar para 14 ou 7). Define a [data limite para cancelar](#data-limite-para-cancelar).

### Liberar para os clientes

<a id="liberar-para-os-clientes"></a>Ter a `ASAAS_API_KEY` no servidor **não** mostra nada aos clientes. O que o cliente vê depende do botão do dono em **Financeiro → Cobrança por Pix → Liberar para os clientes** (`platform_settings.asaasClientBilling`, padrão desligado; `GET`/`PUT /billing/monthly/settings`, só `super_admin`; cache de 30 s por instância):

| | Escondida (padrão) | Liberada |
|---|---|---|
| Aviso "informe o CPF/CNPJ" no topo | não aparece | aparece para quem paga sem gateway e não tem documento |
| `POST /billing/monthly/document` | 400 | grava e migra na hora |
| "Assinar"/"Mudar para este" em `/plano` (`gateway` dos checkouts novos) | Stripe, se houver chave; senão "fale com o suporte". `POST /billing/asaas/checkout` = 400, exceto para quem já assina pelo Asaas | Asaas |
| Migração diária automática (`ASAAS_AUTO_ENROLL`) | roda (desde 16/11/2026 só depende da env) | roda |
| Migração pelo botão do dono (prévia → migrar) | funciona | funciona |
| Quem já foi migrado: mensalidade, lembretes, aviso "vence em…", "Pagar" | continua | continua |

Liberar **só depois do webhook configurado** no painel do Asaas.

### Migração para o Asaas

<a id="migração-para-o-asaas"></a>Quem paga hoje **sem gateway** (cobrança manual) passa para uma assinatura recorrente por **boleto** no Asaas (o boleto do Asaas traz o Pix no mesmo documento; até 16/11/2026 era só Pix), **sem ação do cliente**, mantendo o **valor contratado** (`subscriptions.priceMonth`, senão o do plano, × unidades) e o **vencimento** que já tinha (`currentPeriodEnd`). Vencido ou a menos de 3 dias: **hoje + 3 dias** (`boletoFirstDueDate`; boleto leva até 3 dias úteis para compensar). Com **Pix avulso de Vencimentos em aberto**, ele já cobra o ciclo atual: a assinatura começa no **ciclo seguinte** (sem duas cobranças do mesmo mês); o Pix avulso continua valendo. O `currentPeriodEnd` passa a ser o 1º vencimento no Asaas. Código: `billing/monthly-billing.service.ts` (+ regras puras em `monthly-billing.ts`).

- **Quem entra** (`enrollSkip`): sem gateway, plano pago mensal/anual, assinatura `active`/`trialing`/`past_due` e `tenants.document` com **CPF/CNPJ válido** (dígitos verificadores, `isValidCpfCnpj` no shared). Fica de fora: gratuito/personalizado, sem valor, suspenso/cancelado, e **sem documento** — esse vê no topo do painel *"Ative o pagamento automático… falta só o CPF ou CNPJ"*; ao salvar (`POST /billing/monthly/document`), é migrado na hora.
- **Como rodar**: Financeiro → **Cobrança por Pix** (`PixMigration`, só o dono do sistema): **Ver prévia** (`POST /billing/monthly/enroll {dryRun:true}` — quem entra, valor, 1º vencimento, quem fica de fora e por quê) e **Migrar N cliente(s)**. Cada linha "Vai migrar" tem **Migrar só este** (`{dryRun:false, tenantId}`) — para começar por um cliente (ex.: quem vence primeiro) sem mexer nos outros; não depende de "Liberar para os clientes". Depois, `ASAAS_AUTO_ENROLL=true` mantém a migração diária de quem completar o cadastro.
- **Por cliente**: cria/atualiza o Customer (razão social ou nome, CPF/CNPJ, `billingEmail`, telefone, CEP) e a assinatura `BOLETO` com `nextDueDate` = 1º vencimento. Só grava `gateway = 'asaas'` se ainda estava sem gateway (`updateMany`); se outra rodada ganhou, a assinatura duplicada é cancelada no Asaas. O Asaas gera a 1ª parcela na hora e avisa o cliente; a fatura é espelhada em `invoices` em seguida.
- **Depois de migrado vale o fluxo do Asaas**: pagou → `active` e o vencimento anda (webhook); venceu sem pagar → `past_due` com a carência do plano (`graceDays`, padrão 5) e **suspensão do envio** quando ela acaba — na cobrança manual nada suspendia sozinho. A 1ª cobrança não cobra excedente; a partir da 2ª, excedente do mês anterior vira cobrança avulsa (`addOverage`).

### Assinatura antiga no Asaas

<a id="assinatura-antiga-no-asaas"></a>Boa parte dos clientes já tinha assinatura ativa na mesma conta do Asaas, criada pelo Vogo antigo, sem `externalReference`. Criar outra cobraria em dobro (aconteceu com 4 clientes até 23/11/2026). Por isso, antes de criar, `enrollAll` procura pelo CPF/CNPJ (`AsaasService.activeSubscriptionsByDocument`: customers com o documento → assinaturas `ACTIVE`):

- **Nenhuma**: cria a assinatura como antes (`would_enroll` → `enrolled`).
- **Uma** (`would_link` → `linked`, `linkOne`): reaproveita. Põe `externalReference = tenantId` no customer e na assinatura do Asaas (`adoptSubscription`, `updatePendingPayments: false`), grava `tenants.asaasCustomerId` = customer dela (o webhook acha o tenant por aí) e `subscriptions.gateway/externalId`. `currentPeriodEnd` = vencimento da **próxima parcela a vencer** dessa assinatura (PENDING, de hoje em diante — `nextSubscriptionPayment`), senão o `nextDueDate`, e só essa parcela é espelhada em `invoices`. Parcela **vencida** não conta: até 03/12/2026 ela tinha prioridade, e o cliente que voltava depois de cancelar (AC Farma) era religado com o período no passado e a fatura do mês em que estava fora em aberto — "mensalidade vencida" logo ao reativar. Cobrança vencida de verdade de quem segue ativo continua pelo caminho normal (webhook `PAYMENT_OVERDUE`, lembretes). **Valor e forma de pagamento continuam os do Asaas**; a prévia mostra em amarelo quando diferem do contratado aqui. Recusa se o customer já estiver ligado a outra empresa (filiais com o mesmo CNPJ): vincular à mão.
- **Mais de uma** (`remote_duplicate`): não faz nada e mostra as assinaturas. Cancelar as extras no Asaas e rodar de novo.

Na **prévia**, quem já está no Asaas também é conferido: sobrou outra assinatura ativa no mesmo documento além da nossa → linha `remote_duplicate` ("Atendo" × "Antiga"). Cancele a **antiga** no Asaas. Se cancelar a do Atendo, o webhook `SUBSCRIPTION_DELETED` marca a nossa como cancelada.

Vale também para a entrada automática (`enrollIfReady`, ao salvar o CPF/CNPJ).

### Assinatura em dobro

<a id="assinatura-em-dobro"></a>Financeiro → Cobrança por Pix → **Assinaturas em dobro** (`POST /billing/monthly/duplicates {dryRun, tenantId?}`, só o dono do sistema; `MonthlyBillingService.resolveDuplicates`). **Procurar** só mostra; **Corrigir** aplica no Asaas.

- Entra quem está ativo, sem gateway ou no Asaas, com CPF/CNPJ válido e **mais de uma** assinatura `ACTIVE` no documento.
- **Qual fica**: a do Atendo (`subscriptions.externalId`). Cliente ainda não migrado: a que recebeu pagamento por último (empate: a de próximo vencimento mais cedo). A do Atendo não está ativa no Asaas, mas há outras → erro, resolver à mão.
- **A partir de quando** a que fica cobra (`from`): o 1º vencimento dela em aberto, senão o `nextDueDate`.
- **Cada extra**: cobranças em aberto (`PENDING`/`OVERDUE`) com vencimento ≥ `from` são repetidas. As de antes são dívida de verdade (ex.: novembro vencido na assinatura antiga, com a do Atendo começando em dezembro).
  - Sem cobrança anterior em aberto → **exclui a assinatura** (`DELETE /subscriptions/:id`). O Asaas apaga junto as pendentes e vencidas e mantém as pagas.
  - Com cobrança anterior em aberto → exclui só as repetidas (`DELETE /payments/:id`) e **encerra a recorrência** (`endDate` = véspera de `from`, `AsaasService.endSubscription`). Excluir a assinatura apagaria a dívida junto.
- A nossa assinatura nunca é tocada: o webhook `SUBSCRIPTION_DELETED` só cancela quando o id é o `externalId` do tenant.
- Cliente não migrado: depois de corrigir, **Ver prévia** da migração mostra "Vai reaproveitar" com a assinatura que ficou.

### Clientes novos

<a id="clientes-novos"></a>Cliente pago entra na assinatura do Asaas **assim que tiver CPF/CNPJ**, sem esperar ninguém rodar a migração (`MonthlyBillingService.enrollIfReady` → `enrollAll({tenantId})`; melhor esforço, a falha só vai para o log):
- o dono salva o cliente em **Clientes** (`PATCH /tenants/:id`: cadastro com o CPF/CNPJ, troca para plano pago);
- o admin do cliente informa o CPF/CNPJ no aviso do painel (`POST /billing/monthly/document`);
- paga a [cobrança de ativação](#cobrança-de-ativação) (a recorrente nasce por boleto no fim do 1º ciclo);
- o job diário (`ASAAS_AUTO_ENROLL=true`) pega quem ficou para trás.

Cliente criado sem CPF/CNPJ (o formulário de criação não pede) fica de fora até o documento ser preenchido.

### Data limite para cancelar

<a id="data-limite-para-cancelar"></a>O Asaas gera cada parcela da assinatura **40 dias antes do vencimento** (`ASAAS_SUBSCRIPTION_LEAD_DAYS`). Se a assinatura for cancelada no Asaas antes disso, a parcela não nasce; depois, ela já existe e precisa ser paga ou apagada à mão. `cancelDeadline` (`monthly-billing.ts`) anda um ciclo de cada vez a partir do `currentPeriodEnd` até a primeira parcela cuja geração ainda está no futuro (`nextCharge`) e devolve `cancelBy` = `nextCharge` − 40 dias − 1 (o último dia inteiro). Mês curto: dia 31 vira o último dia do mês, como no Asaas.
- Cliente: **Plano e uso** mostra *"Cancelar sem a próxima parcela até dd/mm/aaaa"* (`GET /billing/usage` → `cancelDeadline: {nextCharge, cancelBy}`, só para assinatura viva no Asaas).
- Dono: `GET /billing/finance` → `subscriptions[].cancelBy` (e `gateway`).

### Cobrança de ativação

<a id="cobrança-de-ativação"></a>Cliente novo paga a entrada (instalação + 1ª mensalidade + o que mais houver) por Pix **antes de enviar**; pago, a conta ativa sozinha e a mensalidade recorrente já nasce no Asaas. Código: `billing/activation.service.ts` (+ `activation.controller.ts`, `AsaasService.completeActivation`), tela `components/billing/ActivationDialog.tsx`.

- **Onde**: Clientes → **Ativação** na linha (ou o selo *Aguardando ativação*). Criar cliente com plano pago já abre o modal. Só `super_admin`; não depende de "Liberar para os clientes".
- **Itens**: vêm sugeridos *Instalação e configuração* (valor a digitar) e *1ª mensalidade — Plano* (valor contratado: personalizado, senão o do plano × unidades). Lista livre (até 20, `kind` `setup`/`first_month`/`other`), desconto, vencimento (padrão +3 dias) e CPF/CNPJ (exigido pelo Asaas; vai para o cadastro). Total mínimo R$ 5,00. Uma cobrança em aberto por cliente.
- **Gerar**: cria/atualiza o Customer, Pix avulso (`billingType: PIX`, `externalReference = activation:<id>`), espelha em `invoices` (entra no Faturado × Recebido) e liga `subscriptions.awaitingActivation`. E-mail para os admins com os itens e o link `/plano?pagar=1`.
- **Enquanto não paga**: o cliente entra e configura tudo (números, equipe, fluxos), mas **não envia** — `UsageService.limits` devolve `status = awaiting_activation` e `decideCanSend` recusa ("Conta aguardando ativação…"). O admin (`billing.manage`) vê a faixa **Ative sua conta** (`billingNotice.kind = activation_due`) com **Pagar com Pix**, que abre o QR em Plano e uso (é a cobrança em aberto do Customer); os demais veem "Conta aguardando ativação" no lugar do aviso de uso. A migração para o Asaas (`enrollAll`/automática) pula quem aguarda ativação.
- **Pago** (webhook `PAYMENT_RECEIVED/CONFIRMED`, ou a consulta do modal do Pix — quem vira a ativação para `paid` primeiro aplica): `awaitingActivation = false`, assinatura `active` de hoje até +1 ciclo, e — se ainda sem gateway, com CPF/CNPJ e valor > 0 — **assinatura recorrente por boleto no Asaas** com 1º vencimento no fim desse ciclo (daí valem lembretes, carência e suspensão). Falha ao criar a recorrente só gera log: usar *Migrar só este*. E-mail "Sua conta está ativa".
- **Pagou por fora**: botão no modal — ativa igual e cancela o Pix no Asaas.
- **Cancelar Pix**: apaga no Asaas, fatura `void`, tira o bloqueio. Se o Asaas já recebeu, ativa em vez de cancelar.

| Método | Rota | O quê |
|---|---|---|
| GET | `/billing/activation/:tenantId` | sugestão (`firstMonthValue`, `planName`, `document`), `awaitingActivation` e histórico |
| POST | `/billing/activation/:tenantId` | `{items: {description, value, kind}[], discount?, dueDate? (AAAA-MM-DD), document?}` |
| POST | `/billing/activation/:tenantId/:id/cancel` | cancela o Pix em aberto |
| POST | `/billing/activation/:tenantId/:id/paid` | pagou por fora |

Modelo: `activation_charges` (`items` jsonb, `discount`, `totalValue`, `firstMonthValue`, `dueDate`, `status` pending/paid/canceled, `externalId` único, `invoiceUrl`, `paidAt`, `paidVia` asaas/manual) e `subscriptions.awaitingActivation`. Migração `20270120000000_activation_charges` (aditiva).

### Lembretes da mensalidade

**Faixa no topo do painel** (`MonthlyBillingService.notice` → `UsageBanner`): "vence em dd/mm" até
5 dias antes, "vence amanhã" e "vence hoje" no dia. **Depois do vencimento, enquanto a conta
ainda não virou "em atraso"**, a faixa fica vermelha com "venceu em dd/mm". Antes ela continuava
dizendo "vence hoje" no Asaas e sumia no Pix manual. Em atraso (`past_due`/`suspended`), quem
avisa é a faixa de pagamento pendente.

<a id="lembretes-da-mensalidade"></a>Job `monthly-reminders` da fila de cobrança, todo dia às **12:00 UTC (9h em Brasília)**.

**Assinatura no Asaas: quem lembra é o Asaas** (desde 16/11/2026; antes era o nosso e-mail). O job só busca a parcela em aberto **no Asaas** e espelha em `invoices` (aviso do painel e Financeiro), sem depender do webhook. Mandar o nosso e-mail também duplicaria o aviso.

O nosso e-mail (`reminderKind`): de 5 dias antes até a véspera, uma vez, "vence em dd/mm"; no dia, "vence hoje".

**Quem recebe: só quem está sem gateway (cobrança manual)** (`remindManual`, mesmo job): plano pago, `active`/`past_due`, sem ativação pendente.
- Com o **Pix avulso de Vencimentos** em aberto (fatura com item `group`): mesmo e-mail, com QR e copia e cola, vencimento da fatura; marca em `invoices.remindedSoonAt/remindedDueAt`. Vencida → `markOverdueDues` (atraso com carência e e-mail, ver *Vencimento*).
- **Sem cobrança gerada**: vencimento = `currentPeriodEnd`, valor = o contratado; o e-mail leva a `/plano/vencimentos`, onde o cliente gera o Pix. Marca no Redis (`billing:lembrete:<tenant>:<vencimento>:<tipo>`, 60 dias). Vencida: **um** aviso ("venceu em dd/mm") só no dia seguinte ao vencimento — quem já estava vencido antes não recebe rajada; o status não muda sozinho.
- Aviso no painel: `payment_due` também para eles, com `hasCharge` (false → o "Pagar com Pix" leva a Vencimentos; true → abre o QR do Pix avulso, `GET /billing/asaas/pending`).

A marca é reservada **antes** do envio (`updateMany` onde ainda é nula): duas instâncias do job não mandam o mesmo e-mail; se o provedor falhar, a marca volta e o próximo job tenta de novo. Cartão não recebe lembrete (debita sozinho); Pix e boleto recebem.

**E-mail** (`reminderMail`, pelo `MailService` — Brevo): para o `billingEmail` e os admins do cliente; assunto *"Sua mensalidade {marca} de R$ X vence em dd/mm"*; valor, vencimento, na assinatura por boleto a **linha digitável** e o botão *Baixar boleto (PDF)* (com o Pix logo abaixo como alternativa), **QR Code** (imagem servida por `GET /billing/pix/:paymentId/qr.png?s=…` — URL assinada por cobrança com HMAC da `ENCRYPTION_KEY`; o Gmail bloqueia imagem em base64), **Pix copia e cola**, botão *Pagar pelo painel* (`/plano?pagar=1`, que abre direto o QR) e o link da cobrança no Asaas. A marca é o nome do remetente do `MAIL_FROM`.

**Aviso no painel** (`GET /billing/usage` → `billingNotice`, só para quem tem `billing.manage`; lido das faturas espelhadas, sem ir ao Asaas): `needs_document` (pede o CPF/CNPJ) ou `payment_due` (*"Sua mensalidade de R$ X vence em dd/mm"* + **Pagar com Pix**, a partir de 5 dias antes). Vencida, fica o aviso de pagamento pendente que já existia.

### Pausar avisos de cobrança

Interruptor do dono em **Financeiro → Mensalidade por Pix** (`platform_settings.billingNoticesPaused`,
`PUT /billing/monthly/settings { billingNoticesPaused }`, `BillingNoticesService`). **Ligado (pausado) por
padrão desde 05/12/2026**: a baixa manual ("Recebi") não tirava o aviso de quem já tinha pago e o job
voltava a suspender (ver [36-fechamento-financeiro](36-fechamento-financeiro.md#recebi-mensalidade-por-fora)).

Pausado:
- sem faixa da mensalidade no painel (`notice` → `null`) e sem "Pagamento pendente" (`billingNoticesPaused`
  em `GET /billing/usage`, o `UsageBanner` esconde); "Assinatura suspensa" continua, porque explica o bloqueio;
- sem os nossos e-mails: lembrete de quem paga sem gateway (`remindManual`), atraso (`overdueMail`) e suspensão;
- ninguém vira `past_due` sozinho (`markOverdueDues`, `onOverdue` do Asaas) nem `suspended` (`suspendOverdue`).
  Quem já estava em atraso fica como está: corrigir à mão;
- **continua**: a cobrança de ativação (sem ela o envio fica bloqueado sem explicação), a cobrança no Asaas,
  a baixa automática quando o Asaas avisa o pagamento e os avisos que o **próprio Asaas** manda ao cliente
  (desligar no painel do Asaas, se quiser).

### Fluxo

| Ação | O que acontece |
|---|---|
| *Assinar* (PIX) | Modal pede CPF/CNPJ → `POST /billing/asaas/checkout` cria/atualiza o Customer e a assinatura com 1º vencimento **hoje** → devolve QR + copia e cola. O modal consulta `GET /billing/asaas/payments/:id` a cada 4 s; ao cair, fecha e a tela atualiza. Cada renovação gera uma cobrança PIX nova (o Asaas manda por e-mail e ela aparece no botão "Pagar" de `/plano`). |
| *Assinar* (cartão) | Cartão + titular (nome, e-mail, CPF/CNPJ, CEP, número, telefone — exigência antifraude do Asaas) → tokenizado no Asaas → assinatura com `creditCardToken`, renovada sozinha no cartão. Os dados do cartão **passam pela API e não são gravados nem logados**. |
| *Mudar para este* (já assina pelo Asaas) | `PUT` na mesma assinatura: valor, ciclo e forma de pagamento; a cobrança em aberto é atualizada (`updatePendingPayments`). **Sem proporcional** — o Asaas não calcula. |
| *Pagar* (renovação/atraso) | `GET /billing/asaas/pending` → cobrança em aberto mais antiga (vencida primeiro) → mesmo modal, direto no QR. |

O status local **só muda com o pagamento**: assinatura nova nasce `trialing` (ou mantém o status que tinha) até o webhook — ou o polling — ver a cobrança paga.

### Webhook (`POST /webhooks/asaas`)

Autenticado pelo header `asaas-access-token` (comparação em tempo constante). Tenant achado pelo `customer` da cobrança.

| Evento | Efeito |
|---|---|
| `PAYMENT_RECEIVED` / `PAYMENT_CONFIRMED` | fatura `paid`; assinatura → `active`, `graceUntil = null`, `currentPeriodEnd` = `nextDueDate` da assinatura no Asaas (só avança, nunca volta) |
| `PAYMENT_OVERDUE` | fatura segue `open`; Pix avulso de Vencimentos (sem `subscription`) em assinatura sem gateway → `markOverdueDues` (ver *Vencimento*); assinatura `active`/`trialing` → `past_due` com `graceUntil = hoje + graceDays` + e-mail aos admins. O job diário suspende quando a carência vence (mesmo `suspendOverdue` do Stripe). Banner no topo de todas as telas com "Pagar agora" |
| `PAYMENT_CREATED` | espelha a fatura; se for cobrança de ciclo (não a primeira), cobra o **excedente** do mês que fechou como cobrança avulsa (`billingType: UNDEFINED`, `externalReference = overage:<tenant>:<YYYY-MM>`), uma vez por mês |
| `PAYMENT_DELETED` / `PAYMENT_REFUNDED` | fatura `void`; estorno de [saldo de IA](15-ia.md#saldo-de-ia) tira o valor da carteira |
| `SUBSCRIPTION_DELETED` / `INACTIVATED` | assinatura → `canceled`, só se ainda for a atual do tenant |

Cobranças avulsas de outros módulos são roteadas pelo prefixo do `externalReference`
(`AsaasService.onReference`): `aicredit:<id>` = compra de [saldo de IA](15-ia.md#saldo-de-ia).

O polling do modal aplica o mesmo efeito de `PAYMENT_RECEIVED` (idempotente): em dev o webhook não chega e, em produção, pode atrasar.

**Plano gratuito atribuído pelo dono** cancela a assinatura no Asaas (`DELETE /subscriptions/:id`), como faz no Stripe. **Reajuste** de quem já assina muda o valor da assinatura no Asaas sem mexer na cobrança já gerada.

**Limitação:** excedente em cartão não é debitado automaticamente — vira cobrança avulsa que o cliente paga pelo link (PIX, boleto ou cartão). Para debitar direto seria preciso guardar o token do cartão.

## Cobrança com Stripe

**Modelo:** cada `Plan` = um Price mensal recorrente no Stripe. O tenant vira um Customer no primeiro checkout. A assinatura do Stripe é a fonte da verdade; a tabela `subscriptions` é um espelho mantido pelos webhooks. Código: `apps/api/src/modules/billing/stripe.service.ts`.

### Configurar (uma vez)

1. Crie a conta em stripe.com e fique em **modo teste** (toggle no dashboard).
2. Copie a chave secreta (`sk_test_…`) para `STRIPE_SECRET_KEY` no `.env`.
3. Sincronize os planos → cria Product + Price para cada plano sem `stripePriceId`:
   ```bash
   pnpm stripe:sync
   ```
   (ou `POST /billing/sync-plans` como super_admin). Mudou o preço de um plano? Crie um Price novo no Stripe e atualize `plans.stripePriceId` — Prices são imutáveis.
4. Webhook local, com a CLI do Stripe:
   ```bash
   stripe listen --forward-to localhost:4000/webhooks/stripe
   ```
   Copie o `whsec_…` impresso para `STRIPE_WEBHOOK_SECRET`. Em produção, cadastre `https://<api>/webhooks/stripe` no dashboard com os eventos: `checkout.session.completed`, `customer.subscription.*`, `invoice.created`, `invoice.finalized`, `invoice.paid`, `invoice.payment_failed`, `invoice.voided`.
5. Cartão de teste: `4242 4242 4242 4242`, qualquer data futura e CVC. Para simular falha: `4000 0000 0000 0341`.

Sem `STRIPE_SECRET_KEY` **e** sem `ASAAS_API_KEY` o sistema funciona normalmente, só sem autoatendimento: `GET /billing/usage` devolve `billingEnabled: false` e a tela mostra "fale com o suporte".

### Fluxos

| Ação do cliente (admin do tenant) | O que acontece |
|---|---|
| *Plano e uso → Assinar* | `POST /billing/checkout {planId}` → Checkout Session (assinatura) → redireciona ao Stripe → volta em `/plano?success=1`. Webhook `checkout.session.completed` espelha a assinatura. |
| *Mudar para este* (já assinante) | Troca o Price na assinatura existente com **proration** (diferença cobrada/creditada na próxima fatura). Sem novo checkout. |
| *Pagamento e faturas* | `POST /billing/portal` → Customer Portal do Stripe: trocar cartão, baixar faturas, cancelar ao fim do período. |

### Ciclo mensal

```
Stripe cria a fatura do novo ciclo (invoice.created, billing_reason = subscription_cycle)
   └─ addOverage(): reconcile() do mês que fechou → usage_counters.overageAmount
      └─ > 0 ? InvoiceItem "Excedente de uso — 2026-09 (N msgs, M templates)" na MESMA fatura
Stripe finaliza e cobra (~1 h depois)
   ├─ invoice.paid          → invoices.status = paid; assinatura past_due/suspended volta a active
   └─ invoice.payment_failed → subscription.past_due, graceUntil = hoje + plan.limits.graceDays
Job diário (03:00 UTC, BillingProcessor)
   └─ past_due com graceUntil vencido → suspended
```

**Suspensa** = `UsageService.canSend` bloqueia envio; os números **continuam recebendo** (histórico preservado, cliente não some). Pagou → `invoice.paid` reativa.

Fatura espelhada em `invoices` com `hostedUrl` (link do Stripe para pagar/baixar) — aparece na tabela de faturas em *Plano e uso*.

### Financeiro (dono do Atendo)

Tela *Financeiro (dono)* (`GET /billing/finance`), cinco abas, só de leitura — onde se **age** sobre o cliente (plano, status, vencimento, personalização) é a tela *Clientes*. O nome do cliente em qualquer tabela abre *Clientes* já filtrado nele (`/clientes?busca=Nome`). Todas as tabelas têm **Exportar CSV** (`;` e vírgula decimal, abre direto no Excel em pt-BR):
- **Visão geral** — MRR/ARR, clientes ativos/teste/cancelados, valor em atraso, margem estimada do mês; gráfico Faturado × Recebido × Custo por mês; MRR por plano; novos clientes por mês.
  - **MRR** soma as assinaturas pagantes: `active`/`past_due`, e também `trialing` que já tenha fatura **paga** com valor > 0 na janela (o webhook que a tiraria do teste pode ter se perdido). `trialing` sem pagamento fica fora e aparece como "N em teste, fora do MRR" no MRR por plano.
  - Valor de cada assinatura: `subscriptions.priceMonth` (contratado); se for nulo **ou zero**, usa `plans.priceMonth` — zero em plano pago é resto de plano gratuito, não preço.
  - **Margem estimada do mês** = MRR + excedente − (custo Meta do ledger + infra dos números + custo cadastrado nos planos).
  - Webhook `invoice.paid`: re-sincroniza a assinatura no Stripe e promove `trialing`/`past_due`/`suspended` → `active` quando a fatura tem valor > 0.
- ~~Assinaturas~~ — removida (repetia a lista de Clientes). A tela *Clientes* mostra a **mensalidade** de cada um embaixo do status (mesma regra de valor do MRR; em teste, "ao converter") e tem **Exportar CSV** da lista como está filtrada (cliente, razão social, CNPJ, admin, plano, mensalidade, assinatura, vencimento, situação, números, usuários, conversas, último acesso). A API ainda devolve `subscriptions` em `/billing/finance`.
- **Em teste** — a receita que ainda não entra: cada cliente `trialing` **sem pagamento** (o mesmo critério que o deixa fora do MRR), com a mensalidade que passa a valer quando converter (mesmo cálculo de valor do MRR, `× units`), há quantos dias está em teste (desde a criação do cliente), o fim do teste (`subscriptions.currentPeriodEnd`, a data que o dono edita em Clientes → Vencimento) e a situação ("termina em N dias" / "venceu há N dias" — teste vencido que ninguém converteu nem suspendeu). KPIs: receita em teste/mês (`now.trialMrr`), quantos terminam em 7 dias (`now.trialsEndingSoon`, inclui vencidos) e tempo médio em teste. A Visão geral mostra a mesma receita em teste no card de clientes. A API devolve a lista em `trials`, ordenada pelo fim do teste.
- **Faturas** — todas as faturas (espelho do Stripe) com link.
- **Margem por cliente** — a tabela abaixo.

### Margem (dono do Atendo)

`GET /billing/margin?period=YYYY-MM` (super_admin) e tela *Margem (dono)* no menu: por cliente, `receita (plano + excedente) − custo (Σ providerCost dos templates + Σ infraCostMonth dos números)`. Margem < 30% fica em laranja — é o sinal de plano mal precificado.


## IA: cobrança por interação

A IA tem ledger próprio (`ai_usage`) e contadores próprios, pelo mesmo motivo das
mensagens: sem medir, não dá para saber se dá lucro.

O cliente compra **interações de IA**, não token — uma interação é uma chamada ao modelo
(sugestão, reescrita, resumo ou resposta do robô). Em `PlanLimits`:
`includedAiInteractionsMonth`, `aiMonthlyCostCap` e `includedSalesAnalysesMonth` (análises da [IA de vendas](ia-vendas.md#cota-e-saldo)). Passou do incluído: sai do **saldo de IA pré-pago**; sem saldo, para. `overagePricePerAiInteraction` é ignorado desde 09/12/2026: o excedente de IA nunca entrava na fatura ([15-ia.md](15-ia.md)).

O `aiMonthlyCostCap` é um **teto de custo real em BRL** do incluído no plano (o saldo pago passa por cima). Mensagem tem custo previsível por unidade; IA não — um fluxo mal montado
pode chamar o modelo em loop. A quota protege o cliente de fatura surpresa; o teto protege você.

Detalhes, tabela de preços por modelo e como calibrar o preço: [15](15-ia.md).


## Unidade de cobrança: conversa ou mensagem

O ledger registra **as duas** sempre; `PlanLimits.billingUnit` decide qual **limita** o
plano e qual gera excedente. Ausente = `messages` (planos criados antes da opção).

| Unidade | O que conta | Quando usar |
|---|---|---|
| `messages` | cada mensagem **enviada** | custo previsível por unidade; bom para quem manda pouco e recebe muito |
| `conversations` | uma **janela de 24h** com o mesmo contato no mesmo número | é como a Meta cobra; bom para atendimento, onde uma conversa tem dezenas de mensagens |

Template tem limite próprio nas duas unidades.

A janela de conversa é aberta no `conversation_usage` quando chega ou sai a primeira
mensagem daquele contato e não há janela aberta. A trava é um `SET NX` no Redis com TTL de
24h: **atômica**, porque duas mensagens simultâneas do mesmo contato não podem abrir duas
janelas e cobrar em dobro. O ledger no Postgres continua sendo a fonte da verdade, e a
reconciliação diária reconstrói o contador a partir dele.

## Resultado do atendimento

Ao encerrar, o atendente registra obrigatoriamente **comprou** (valor obrigatório, produtos e
observações — gravados em `sales`) ou **não comprou**, com tags opcionais (o antigo motivo).
Em **Relatórios → Vendas**: faturado no período, ticket médio, taxa de conversão, faturamento
por dia e tabela por atendente (vendas, faturado, ticket médio) — lidos de `sales`.
Isso alimenta os indicadores de venda em Relatórios — faturamento, taxa de conversão e onde
o negócio se perde — e as métricas `revenue`, `won`, `lost` e `win_rate` no construtor.

# IA de vendas (no Atendo)

> **Status:** etapa 1 implementada em 07/12/2026: classificação do cliente com dica ao vendedor e conferência
> do "comprou" no encerramento. Próximas etapas no fim. É a versão **voltada ao público do Atendo**
> (farmácia e varejo); o [Sales Coach](novos-projetos/sales-coach.md) é o produto genérico, separado.

Recurso pago à parte: feature **`sales_ai`** ("IA de vendas") no plano. Sem ela nada roda, nada aparece e
nada é cobrado.

## O que a IA faz

1. **Classifica o cliente e avalia o vendedor** a cada rajada de mensagens (do cliente ou do vendedor):
   - **intenção**: pesquisando, comparando, pronto para comprar, pós-venda, reclamação ou outro assunto;
   - **temperatura**: quente, morno, esfriando ou frio;
   - **objeção** em aberto (preço, prazo/entrega, confiança, "vou pensar", outra);
   - **perfil** (sensível a preço, com pressa, técnico, indeciso);
   - a **etapa da venda** em que a conversa está ([metodologia](#metodologia));
   - o **atendimento do vendedor** ([avaliação](#avaliação-do-vendedor)): tom, termômetro de quanto fala, maior
     espera do cliente e o ponto a melhorar, citando a fala dele;
   - o **motivo**, em uma frase, o **próximo passo** (ligado à etapa) e a **mensagem pronta** para o vendedor
     usar — sem precisar pedir.
2. **Responde quando o vendedor pergunta** ([Perguntar à IA](#pedir-ajuda)): conversa que continua, com conselho e
   mensagem pronta a cada resposta.
3. **Confere o "comprou"**: todo atendimento encerrado como venda por uma pessoa é conferido. O vendedor
   pode marcar "comprou" sem ter havido compra, para não ter relatório negativo; a conferência mostra isso
   ao gestor.

A IA **nunca envia mensagem ao cliente** e nunca muda o resultado do atendimento sozinha.

## Quem vê

Decisão do usuário (07/12/2026): **o vendedor da conversa e todo mundo acima dele**.

- Vendedor (atendente sem `conversations.view_all`): a classificação das conversas **dele** (`assigneeId`).
  Conversa sem dono ou de outro atendente: nada.
- Quem acompanha a equipe (`conversations.view_all`) e o admin: as conversas dentro do alcance, que já segue
  a [hierarquia de departamentos](departamentos.md#hierarquia) e os números de cada um.
- Conferências: o vendedor vê as dele (na faixa do chat); a tela **IA de vendas** é só de quem acompanha a equipe.

Regra em `canSeeSalesSignal` (`packages/shared/src/sales-ai.ts`). A classificação fica numa **tabela à parte**
(`conversation_sales_signals`), não em colunas da conversa: a conversa vai inteira pelo socket para a empresa
toda, e uma coluna ali vazaria para os outros atendentes.

## Onde aparece

| Lugar | O quê |
|---|---|
| Lista de conversas | selo 🔥 Quente / 🌤️ Morno / 🧊 Esfriando (frio não aparece); passar o mouse mostra intenção, objeção, perfil, motivo e dica |
| Chat (abaixo do cabeçalho) | faixa de **uma linha** (não toma a conversa): temperatura, intenção, etapa, tom do vendedor quando não é cordial, ⚠ da conferência, "Analisando…" / "há 2 min" e o 💡 próximo passo resumido. **Detalhes / Mensagem pronta** abre (altura máxima, com rolagem; a escolha fica salva no navegador) o próximo passo inteiro, a **mensagem pronta** com **Usar no campo**, a linha **Atendimento** e a conferência. **Perguntar à IA** abre um painel **flutuante** no canto, por cima, com altura limitada — não empurra a conversa. Com o recurso no plano, a faixa aparece em toda conversa individual |
| Gestão → **IA de vendas** (`/vendas-ia`) | resumo de 30 dias (declaradas, confirmadas, duvidosas/sem compra, para revisar) e a lista para revisar: "Houve venda" / "Não houve venda", com observação |

**Recurso desligado no plano: nada aparece** — nem a faixa vazia, nem o selo, nem o menu, nem o que ficou guardado
na tela (`useHasFeature('sales_ai')` nos componentes; `@RequireFeature` na API; `queueSignal` não enfileira).

**Tempo real:** ao entrar na fila, a API avisa pelo socket (`sales_signal`, `{ conversationId, pending: true }`) e a
faixa mostra "Analisando…"; ao terminar, avisa de novo (`pending: false`) e a tela busca a análise. Só o **id** vai
para a empresa toda; o conteúdo vem da API, que filtra quem pode ver. A consulta a cada 60 s
(`GET /sales-ai/signals`) é só rede de segurança.

## Ligar e desligar

O plano decide se a IA de vendas existe (`sales_ai`); a empresa e o atendente decidem onde ela roda
(11/12/2026, migration `20270315000000_sales_ai_switches`, aditiva):

- **Na empresa** (`tenants.salesAiOn`, padrão ligada): tela **IA de vendas**, chave no topo. Só
  quem tem `billing.manage` muda (cada análise gasta interação de IA). Desligada: nada entra na fila,
  a conferência do "comprou" não roda, a faixa do chat e os selos da lista somem. Para empresa que
  só faz atendimento (ex.: imobiliária com suporte a inquilinos). Vale na hora no processo da API; o
  worker relê em até 1 minuto.
- **Por contato** (`contacts.salesAiOff`): botão **Não é venda** na faixa do chat (qualquer pessoa
  que vê a conversa). A IA para de analisar o contato, agora e nas próximas conversas; a análise que
  existia é apagada. A faixa vira "IA de vendas desligada para este contato · Voltar a analisar".

API: `GET/PUT /sales-ai/settings { on }`; `PUT /sales-ai/conversations/:id/contact-off { off }`.
`GET /sales-ai/conversations/:id` devolve também `off` (empresa) e `contactOff`.

## Classificação

- Gatilhos: mensagem do contato gravada (`InboundProcessor` → `ConversationHooks.inbound`) **e mensagem enviada por
  uma pessoa no painel** (`ConversationCommandsService.send` → `ConversationHooks.outbound`). A do cliente chama
  `queueSignal` (análise completa, com IA); a do vendedor chama `queueSeller` (régua e grosseria, **sem IA** —
  [Economia](#economia)).
  Grupo, conversa encerrada e resposta de pesquisa ficam de fora.
- **Rajada vira uma chamada só:** fila `sales-ai`, job `signal` com **deduplicação com espera** do BullMQ
  (`id = signal:<conversa>`, **20 s**, `extend` + `replace`): cada mensagem nova empurra a mesma rodada. Era 25 s,
  foi a 12 s em 07/12 (a faixa parecia parada) e voltou a 20 s em 08/12 com o socket avisando na hora e a fala do
  vendedor atualizando sem IA — a espera maior junta mais mensagens numa análise só.
- Sem mensagem nova desde a última leitura (`lastMessageId`): não chama a IA.
- A IA lê as **últimas 30 mensagens** (áudio pela [transcrição](transcricao-de-audio.md); com a [transcrição automática](transcricao-de-audio.md#transcrição-automática-para-a-ia) ligada, os áudios sem texto são transcritos antes da leitura; nota interna
  fora; mídia vira marcador), há quanto tempo o cliente espera resposta (`awaitingSince`), os últimos 3
  orçamentos da conversa e os **números do vendedor** (`replyStats`, contados sem IA). Cada fala vem marcada
  `CLIENTE`, `VENDEDOR` (mensagem com `authorId`, escrita por uma pessoa) ou `LOJA (automática)` (fluxo,
  agente, boas-vindas) — a avaliação é só do vendedor.
- Resposta em JSON validada contra listas fechadas (`parseSignal`); fora delas, não grava.
- Travas do prompt: nada de indicar ou empurrar medicamento, prometer efeito ou cura (Anvisa, RDC 96/2008 —
  é do farmacêutico; cliente com sintoma → chamar o farmacêutico); nada de inventar fato da loja (preço, estoque,
  prazo, promoção, e-mail, política) — a frase sugerida deixa "__" para o vendedor preencher; nada de pressão falsa.
- Falha na classificação não repete o job: a próxima mensagem refaz.

## Metodologia

As dicas seguem **as etapas da venda no varejo** (escolha provisória de 07/12/2026; o usuário ainda vai decidir a
metodologia). Trocar é mudar `METODO` em `apps/api/src/modules/sales-ai/sales-ai.ts` e `SALES_STAGES` no shared.

| Etapa | O que o vendedor faz |
|---|---|
| Abordagem | cumprimenta, se apresenta, mostra disposição — rápido e cordial |
| Sondagem | pergunta antes de oferecer: para quem é, o que precisa, receita, dosagem/quantidade, marca, entrega ou retirada |
| Apresentação | oferece o que atende o que o cliente disse, com preço e opções (marca × genérico), sem textão |
| Objeção | entende com uma pergunta antes de rebater; alternativa (genérico, embalagem menor, parcelar) antes de desconto |
| Fechamento | resume itens e total, pergunta pagamento e endereço, confirma prazo — sem esperar o cliente pedir |
| Pós-venda | confirma entrega/retirada, agradece, deixa a porta aberta |

## Avaliação do vendedor

Avalia o **momento**, não a conversa inteira: só as **2 últimas falas do VENDEDOR** (`recentSellerLines`, vão à IA
em `<falas_recentes_do_vendedor>`). O vendedor que se corrige vê a avaliação mudar — antes (até 08/12/2026) era a
conversa toda com a regra "uma fala grosseira já é Grosseiro", e nada tirava o rótulo depois do primeiro erro.
Grosseria corrigida aparece no ponto a melhorar como "boa recuperação". Sem nenhuma fala do vendedor, os campos
ficam nulos (forçado no código: a IA inventava nota).

| Campo | Valores | Como sai |
|---|---|---|
| Tom (`sellerTone`) | Cordial · Seco · **Grosseiro** | IA, nas falas recentes. Uma fala recente ríspida já basta ("me diz logo", palavrão, culpar o cliente) |
| Termômetro (`sellerTalk`, `sellerTalkWhy`) | Fala de menos · Na medida · Fala demais | **Régua, sem IA** (`talkRule`), no último bloco de falas seguidas do vendedor: **demais** = alguma das 2 últimas falas com mais de 60 palavras, ou 3+ mensagens seguidas sem o cliente responder, ou o bloco com mais de 40 palavras e mais de 4× o que o cliente escreveu antes; **de menos** = bloco de até 5 palavras sem pergunta; o resto, **na medida**. O motivo aparece na tela ("3 mensagens seguidas sem o cliente responder") |
| Maior espera (`slowestReplyMin`) | minutos | **Contada sem IA** (`replyStats`): maior intervalo entre a mensagem do cliente e a resposta de uma pessoa, incluindo a espera em aberto. Resposta automática não conta. Verde até 5 min, amarelo até 15, vermelho acima |
| Ponto a melhorar (`sellerNote`) | frase | IA: cita a fala do vendedor entre aspas e diz como falar melhor |

Quem vê: as mesmas pessoas que veem a classificação (o vendedor e quem está acima dele).

## Mensagem pronta

A dica (`tip`) diz **o que fazer e por quê**, sem a frase; a frase vai só na mensagem pronta (`suggestedReply`) —
antes as duas repetiam o mesmo texto. Estilo (`ESTILO` no prompt, vale também para o "Perguntar à IA"): atendente de
balcão no WhatsApp, curto; **desculpas só quando a loja errou** (demora, pedido, entrega, cobrança) — problema do
cliente (sintoma, queda de cabelo) leva empatia simples, nunca "desculpe"; nada de clichê de robô ("pelo transtorno",
"excelentes opções", "fico à disposição").

## Pedir ajuda

Primeiro, **sem pedir**: cada análise já traz a **mensagem pronta** (`suggestedReply`) para o próximo passo, com
**Usar no campo**.

Quando o vendedor quer mais, o botão **Perguntar à IA** abre uma conversa: atalhos ("O que respondo agora?",
"Como fecho a venda?", "O cliente achou caro", "O cliente sumiu") ou pergunta livre, e ele **continua** ("e se ele
não quiser genérico?") — as últimas 4 trocas vão junto (`history`). A conversa fica guardada por atendimento
enquanto o painel está aberto (trocar de conversa e voltar não perde); **Recomeçar** limpa. O painel flutua no
canto (Esc fecha) e mostra só a **última** resposta inteira — as anteriores viram uma linha que abre ao clicar. Se
a conversa andou depois da resposta (nova análise automática), aparece "A conversa andou depois desta resposta ·
Atualizar". **Usar no campo** fecha o painel. A IA devolve:

- **conselho**: o que fazer agora e por quê, citando a etapa;
- **mensagem**: pronta para revisar, com "__" onde falta dado. **Usar no campo** põe o texto no campo de mensagem
  (evento `atendo:insert-text`, o mesmo das respostas rápidas). **Nada é enviado** sem o vendedor clicar em enviar.

`POST /sales-ai/conversations/:id/help` `{ question?, history? }` → `{ advice, message }`. É pedido de uma pessoa:
entra no ledger como `sales_help` e **conta como interação de IA** do plano, como o "Sugerir resposta".

## Consumo

`GET /sales-ai/usage` (`SalesAiUsage`):

- **Todos:** interações de IA do mês contra as incluídas no plano (o "Perguntar à IA" gasta delas) — medidor no
  rodapé do "Perguntar à IA": "12 de 100 interações no mês · faltam 88".
- **Quem acompanha a equipe:** também o gasto real com IA no mês contra o **teto** (`aiMonthlyCostCap`) e, na tela
  **IA de vendas**, o cartão *Consumo da IA neste mês*: análises automáticas, conferências e perguntas — vezes,
  tokens e custo de cada.

O vendedor não vê valores em R$.

## Conferência do "comprou"

- Gatilho: encerramento com resultado `won` feito por uma pessoa no chat (`ConversationCommandsService.status` →
  `ConversationHooks.won`). Interno, contato isento e o encerramento pelo fluxo (sem pessoa) não são conferidos.
- Job `check` (5 s depois, até 3 tentativas). Um por encerramento (`sale_checks.closeEventId` único).
- Recorte: as mensagens **deste atendimento** (do encerramento anterior até este; até 60).
- **Orçamento pago** neste atendimento (ligado ao encerramento ou pago dentro do recorte): confirma **sem IA**.
- Sem conversa escrita: "duvidosa", sem IA.
- Senão a IA devolve `confirmed` / `doubtful` / `no_purchase`, o motivo e o **trecho** que sustenta. Na dúvida, a
  instrução manda escolher "duvidosa": quem decide é o gestor.
- Vendedor da conferência: quem encerrou.
- A revisão do gestor (`reviewDecision`: `confirmed` / `rejected`) **não muda** o relatório de vendas por enquanto:
  fica registrada na conferência. Corrigir o resultado do atendimento a partir dela é a próxima etapa (decidir antes
  se a correção reescreve o encerramento ou só marca a venda como contestada).

## Custo e cobrança

Decisão do usuário (08/12/2026): **o plano traz uma quantidade fixa de IA por mês e o cliente compra mais se
quiser**; a configuração padrão tem que ser econômica para a cota cobrir boa parte dos atendimentos, e o custo
por análise tem que ser conhecido para a cota fixa não dar prejuízo.

### Cota e saldo

- **Análise automática** (`sales_signal`): conta em `includedSalesAnalysesMonth` do plano (cadastro do plano e
  personalização por cliente; ausente = 0, sem "ilimitado"). Contador no Redis (`ai:<tenant>:<mês>:sales`,
  refeito pelo `reconcile` diário). Passou da cota → cada análise sai do **saldo de IA** comprado pelo cliente
  (custo real × margem, `creditMarkupPct`, como o copiloto — [docs/15-ia.md#saldo-de-ia](15-ia.md#saldo-de-ia)).
  **Sem saldo → a análise automática pausa** até virar o mês: nunca vira excedente na fatura, nunca roda por conta
  da plataforma. Regra pura em `decideSalesAnalysis` (`ai-quota.ts`), aplicada em `AiService.platformBackground`.
  A faixa mostra "Análise automática pausada (cota do mês)"; a tela IA de vendas avisa o gestor com o link para
  comprar saldo.
- **Perguntar à IA** (`sales_help`): conta como **interação** do plano, como o "Sugerir resposta".
- **Conferência do "comprou"** (`sale_check`): rara (uma por encerramento sem orçamento pago); não conta na cota,
  presa ao teto de gasto do mês (`aiMonthlyCostCap`) e ao orçamento da plataforma.
- Chave própria do cliente (`ai_own_key`), se houver, é usada e fica fora da cota.

### Economia

Configuração padrão, pensada para a cota render:

| O quê | Como |
|---|---|
| Análise completa (IA) | **só quando o cliente escreve**, 20 s depois da última mensagem da rajada |
| Fala do vendedor | **sem IA** (`queueSeller` → job `seller`, 4 s): régua de quanto fala, maior espera e grosseria evidente (`rudeLine`: palavrão, "responde logo", "já falei"…); tira a mensagem pronta (a vez é do cliente). Tom sutil e próximo passo saem na próxima análise completa |
| Texto enviado | últimas **14** mensagens (`SIGNAL_HISTORY`); o "Perguntar à IA" lê 24 |
| Teto por conversa | **12 análises por conversa por dia** (`MAX_ANALYSES_PER_CONVERSATION_DAY`); conversa que se arrasta não come a cota |
| Modelo | `AI_SALES_MODEL` (mesmo fornecedor do `AI_PROVIDER`; vazio = `AI_MODEL`): um modelo mais barato só para a análise automática |

### Custo por análise

Medido pela prova (`sales-ai-eval.ts sinal` imprime). Pela tabela `AI_MODEL_PRICE` e US$ 1 = R$ 5,50:

| Prompt da análise | Tokens por análise | Claude Haiku 4.5 (produção) | 1.000 análises (Haiku) | Prova |
|---|---|---|---|---|
| Completo (até 08/12) | ~1.980 entrada + ~150 saída | ~R$ 0,015 | ~R$ 15 | 17–18/19 |
| **Enxuto (08/12)** | **~1.160 entrada + ~135 saída** | **~R$ 0,010** | **~R$ 10** | 17–18/19 |

O prompt da análise (`signalSystemPrompt`) caiu de ~6.500 para ~3.300 caracteres com a mesma nota na prova: as
etapas viraram uma linha, estilo e regras da farmácia ficaram só com o essencial. O "Perguntar à IA" (raro) segue
com o `METODO` completo. Um teste trava o prompt abaixo de 3.600 caracteres — crescer é decisão, não acidente.

Para o modelo barato não julgar o vendedor pelo passado, há uma **trava no código** (`momentSeller`): se a nota
cita entre aspas uma fala do vendedor que não está entre as recentes, o "rude" cai para neutro e a nota sai.

Gemini: o 2.5 Flash Lite (~R$ 0,001/análise) **não aceita mais contas novas** (08/12/2026); o Google manda para o
3.5 Flash Lite, que não está na tabela de preços e por isso é contado como o mais caro dela — o número da prova
para ele não vale. Trocar a análise para Gemini em produção exige permitir fornecedor separado para ela (hoje
`AI_SALES_MODEL` é do mesmo fornecedor do `AI_PROVIDER`) e o preço real do 3.5 Flash Lite na tabela.

Na tela **IA de vendas**, o gestor vê o **custo médio real por análise no mês**, as análises usadas × incluídas e
quantas análises o saldo ainda paga.

## API

| Método | Rota | O quê |
|---|---|---|
| GET | `/sales-ai/signals` | classificação das conversas abertas que a pessoa pode ver |
| GET | `/sales-ai/conversations/:id` | classificação + últimas conferências de uma conversa (guard de escopo) |
| GET | `/sales-ai/checks?status=pending\|reviewed\|all` | conferências (quem acompanha a equipe) |
| GET | `/sales-ai/summary?days=30` | resumo: confirmadas, duvidosas, sem compra, para revisar |
| POST | `/sales-ai/checks/:checkId/review` | `{ decision: 'confirmed' \| 'rejected', note? }` |
| POST | `/sales-ai/conversations/:id/help` | `{ question?, history? }` → `{ advice, message }` ([Pedir ajuda](#pedir-ajuda); guard de escopo) |
| GET | `/sales-ai/usage` | consumo do mês ([Consumo](#consumo)): interações, análises × cota (`paused`), e para o gestor custo, teto, saldo, custo médio por análise |

Todas com `@RequireFeature('sales_ai')`.

## Dados

Uma migration só, `20270310000000_sales_ai` (aditiva): enum `AiTaskKind` + `sales_signal`, `sale_check`,
`sales_help`; tabelas `conversation_sales_signals` (uma por conversa) e `sale_checks` (uma por encerramento
"comprou"). Juntou as antigas `20270311`–`20270313`, que nunca foram para produção.

Em `conversation_sales_signals`, só vira coluna o que é filtro ou relatório: `intent`, `temperature` e `stage`.
O resto da análise (motivo, dica, objeção, perfil, tom e termômetro do vendedor, nota, mensagem pronta, maior
espera) fica em `details` (JSONB, formato `SalesSignalDetails` em `sales-ai.service.ts`). Campo novo na análise
entra no tipo e no `view()`, **sem migration**; análise antiga sem o campo aparece como `null`.

**Banco local que já tinha as 4 migrations antigas:** apagar as linhas `20270311…`–`20270313…` de
`_prisma_migrations`, derrubar `conversation_sales_signals` e `sale_checks` e a linha `20270310…`, e rodar
`pnpm db:migrate` (os dados dessas tabelas são análises de teste; o enum mantém os valores com `IF NOT EXISTS`).

## Simular uma venda

Para testar como vendedor, no **banco local**: `apps/api/scripts/cliente-simulado.ts`. Você digita no terminal
como o **cliente**; cada linha entra pela fila `wa-inbound` no mesmo formato do webhook da Evolution, num
número da conta de demonstração `demo-loja` (crie com `npx tsx scripts/demo-loja.ts criar`). Você responde
como **vendedor** no painel (`carla@demo-loja.local` / `demo12345`). O script liga a IA de vendas na demo e, enquanto aberto, mantém os números dela "conectados" e pausa a
checagem de saúde no Redis local (repõe ao sair com `/sair` ou Ctrl+C).

```
cd apps/api && npx tsx scripts/cliente-simulado.ts            # Loja Centro; /novo = outro cliente, /sair
cd apps/api && npx tsx scripts/cliente-simulado.ts --loja 1   # Loja Shopping
```

Seguro: recusa banco que não seja local; o cliente tem DDD 00 (número impossível) e as instâncias
`demo-loja-*` não existem na Evolution. Fora de produção (`NODE_ENV` ≠ `production`) a API **simula** o envio
e o status delas (`demoSandbox` em `evolution.provider.ts`): a resposta do vendedor aparece como enviada e
nada vai à Evolution. Em produção isso nunca vale.
Precisa da API local rodando (ela processa as filas) e da migration da IA de vendas aplicada.
Validado em 07/12/2026: três mensagens seguidas viraram uma classificação só ("pronto para comprar · quente"),
com a dica.

## Avaliação

`apps/api/scripts/sales-ai-eval.ts`: conversas **simuladas** de farmácia (18 de classificação — 4 delas avaliam o
vendedor: grosseiro, seco, textão, bom —, 6 de conferência e 3 de "Pedir ajuda", estas sem nota, para ler),
cada uma com o esperado. Roda o mesmo prompt e a mesma validação do sistema contra o modelo
do `.env`. Sem banco, sem fila, sem WhatsApp.

```
pnpm --filter @atendo/api exec tsx scripts/sales-ai-eval.ts [sinal|conferencia|ajuda]
```

Rodada de 07/12/2026 (Gemini 3.5 Flash Lite, o da máquina local; produção usa Claude Haiku — rodar lá antes de
vender): classificação **13–14/14**, conferência **6/6** em três rodadas. A primeira rodada (11/14) levou a três
ajustes no prompt: reclamação/pós-venda/outro assunto são **frio** para venda; pós-venda só para quem já
comprou (dúvida sobre remédio de quem não comprou é "pesquisando"); e a `<situacao>` passou a dizer **que horas
são agora** — sem isso a IA não via que o orçamento estava parado há 2 h. Variação que sobra: "só perguntou o
preço" oscila entre morno e quente.

Rodada de 07/12/2026 com a avaliação do vendedor: **17/18**; os quatro cenários de vendedor certos (o grosseiro
"me diz logo" sai **Grosseiro**). Ajustes que ela pediu: "só perguntar se tem/quanto custa não é quente"; a frase
sugerida inventava fato da loja (e-mail de RH, "temos sim", "só trabalhamos com originais") — regra reforçada,
mas o Flash Lite ainda escorrega às vezes em "temos sim"; conferir com o Haiku.

Rodada de 08/12/2026 com o método do **momento** (2 últimas falas, régua sem IA, estilo): **18/19**; "grosseria
corrigida" (a conversa do shampoo) sai Cordial · Na medida; o grosseiro sem correção continua Grosseiro.

Novo cenário que der errado na vida real vira caso no script: é assim que o prompt é treinado.

## Próximas etapas

2. **Medir a dica:** "ajudou / não ajudou" na faixa, para calibrar.
3. **Treino pós-atendimento:** o que funcionou e o que faltou, com o trecho; um ponto por semana por vendedor
   (aproveita a [auditoria por IA](auditoria-por-ia.md)).
4. **Medição:** conversão por vendedor, quente que esfriou sem resposta, tempo de resposta em venda quente;
   filtro "Quentes" na lista.
5. A [IA de negociação](ia-negociacao.md) (piloto, aprender com o melhor vendedor) vem depois.

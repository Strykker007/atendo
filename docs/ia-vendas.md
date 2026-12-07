# IA de vendas (no Atendo)

> **Status:** etapa 1 implementada em 07/12/2026: classificação do cliente com dica ao vendedor e conferência
> do "comprou" no encerramento. Próximas etapas no fim. É a versão **voltada ao público do Atendo**
> (farmácia e varejo); o [Sales Coach](novos-projetos/sales-coach.md) é o produto genérico, separado.

Recurso pago à parte: feature **`sales_ai`** ("IA de vendas") no plano. Sem ela nada roda, nada aparece e
nada é cobrado.

## O que a IA faz

1. **Classifica o cliente** a cada rajada de mensagens dele:
   - **intenção**: pesquisando, comparando, pronto para comprar, pós-venda, reclamação ou outro assunto;
   - **temperatura**: quente, morno, esfriando ou frio;
   - **objeção** em aberto (preço, prazo/entrega, confiança, "vou pensar", outra);
   - **perfil** (sensível a preço, com pressa, técnico, indeciso);
   - o **motivo**, em uma frase, e **uma dica**: a próxima ação concreta para o vendedor.
2. **Confere o "comprou"**: todo atendimento encerrado como venda por uma pessoa é conferido. O vendedor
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
| Chat (abaixo do cabeçalho) | faixa com temperatura, intenção, objeção, perfil e a 💡 dica; e o alerta da última conferência divergente ainda não revisada |
| Gestão → **IA de vendas** (`/vendas-ia`) | resumo de 30 dias (declaradas, confirmadas, duvidosas/sem compra, para revisar) e a lista para revisar: "Houve venda" / "Não houve venda", com observação |

Atualização: a tela pergunta a cada 30 s (`GET /sales-ai/signals`, uma consulta para a lista toda).

## Classificação

- Gatilho: mensagem do contato gravada (`InboundProcessor` → `ConversationHooks.inbound` → `SalesAiService.queueSignal`).
  Grupo, conversa encerrada e resposta de pesquisa ficam de fora.
- **Rajada vira uma chamada só:** fila `sales-ai`, job `signal` com **deduplicação com espera** do BullMQ
  (`id = signal:<conversa>`, 25 s, `extend` + `replace`): cada mensagem nova empurra a mesma rodada.
- Sem mensagem nova desde a última leitura (`lastMessageId`): não chama a IA.
- A IA lê as **últimas 30 mensagens** (áudio pela [transcrição](transcricao-de-audio.md), se houver; nota interna
  fora; mídia vira marcador), há quanto tempo o cliente espera resposta (`awaitingSince`) e os últimos 3
  orçamentos da conversa.
- Resposta em JSON validada contra listas fechadas (`parseSignal`); fora delas, não grava.
- Travas do prompt: nada de indicar ou empurrar medicamento, prometer efeito ou cura (Anvisa, RDC 96/2008 —
  é do farmacêutico); nada de inventar preço, estoque, prazo ou promoção; nada de pressão falsa.
- Falha na classificação não repete o job: a próxima mensagem refaz.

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

- Tipos no ledger de IA (`ai_usage.kind`): `sales_signal` e `sale_check`. **Não contam como interação** do plano
  (`NOT_INTERACTION` em `ai-usage.service.ts`) e não gastam o saldo de IA: rodam sozinhos a cada mensagem, e o
  recurso é vendido à parte.
- Continuam presos ao **orçamento da plataforma** e ao **teto de custo do mês** do cliente (`aiMonthlyCostCap`):
  `AiService.run(..., { background: true })`. Chave própria do cliente (`ai_own_key`), se houver, é usada.
- Ordem de grandeza com o Haiku: ~US$ 0,001 por classificação.

## API

| Método | Rota | O quê |
|---|---|---|
| GET | `/sales-ai/signals` | classificação das conversas abertas que a pessoa pode ver |
| GET | `/sales-ai/conversations/:id` | classificação + últimas conferências de uma conversa (guard de escopo) |
| GET | `/sales-ai/checks?status=pending\|reviewed\|all` | conferências (quem acompanha a equipe) |
| GET | `/sales-ai/summary?days=30` | resumo: confirmadas, duvidosas, sem compra, para revisar |
| POST | `/sales-ai/checks/:checkId/review` | `{ decision: 'confirmed' \| 'rejected', note? }` |

Todas com `@RequireFeature('sales_ai')`.

## Dados

Migration `20270310000000_sales_ai` (aditiva): enum `AiTaskKind` + `sales_signal`, `sale_check`; tabelas
`conversation_sales_signals` (uma por conversa) e `sale_checks` (uma por encerramento "comprou").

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

`apps/api/scripts/sales-ai-eval.ts`: conversas **simuladas** de farmácia (14 de classificação, 6 de
conferência), cada uma com o esperado. Roda o mesmo prompt e a mesma validação do sistema contra o modelo
do `.env`. Sem banco, sem fila, sem WhatsApp.

```
pnpm --filter @atendo/api exec tsx scripts/sales-ai-eval.ts [sinal|conferencia]
```

Rodada de 07/12/2026 (Gemini 3.5 Flash Lite, o da máquina local; produção usa Claude Haiku — rodar lá antes de
vender): classificação **13–14/14**, conferência **6/6** em três rodadas. A primeira rodada (11/14) levou a três
ajustes no prompt: reclamação/pós-venda/outro assunto são **frio** para venda; pós-venda só para quem já
comprou (dúvida sobre remédio de quem não comprou é "pesquisando"); e a `<situacao>` passou a dizer **que horas
são agora** — sem isso a IA não via que o orçamento estava parado há 2 h. Variação que sobra: "só perguntou o
preço" oscila entre morno e quente.

Novo cenário que der errado na vida real vira caso no script: é assim que o prompt é treinado.

## Próximas etapas

2. **Medir a dica:** "ajudou / não ajudou" na faixa, para calibrar.
3. **Treino pós-atendimento:** o que funcionou e o que faltou, com o trecho; um ponto por semana por vendedor
   (aproveita a [auditoria por IA](auditoria-por-ia.md)).
4. **Medição:** conversão por vendedor, quente que esfriou sem resposta, tempo de resposta em venda quente;
   filtro "Quentes" na lista.
5. A [IA de negociação](ia-negociacao.md) (piloto, aprender com o melhor vendedor) vem depois.

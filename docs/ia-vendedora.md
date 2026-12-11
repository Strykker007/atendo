# IA vendedora ("Deixar a IA vender")

> **Status:** fase 1 implementada em 10/12/2026 (botão no chat, agente vendedor, técnicas de venda,
> devolução ao vendedor); fluxo próprio do botão e "Argumentar" no copiloto em 11/12/2026. Fase 2 (a IA aprender com as vendas confirmadas) planejada no fim.
> Relacionados: [Agente de IA com etapas](agente-ia.md), [IA de vendas](ia-vendas.md),
> [Transcrição automática](transcricao-de-audio.md#transcrição-automática-para-a-ia), [IA de negociação (plano)](ia-negociacao.md).

## O problema

O vendedor está numa conversa, o cliente pede o preço, e chegam outros três clientes. Antes, o
único jeito de a IA continuar a venda era montar um fluxo com o agente e disparar o fluxo na
conversa: pouco prático para usar o dia inteiro.

## Como funciona

1. **Uma vez:** em **Fluxos → Agentes de IA**, no agente, marcar **Vendedor da empresa**
   (`ai_agents.isSeller`, um por empresa: marcar um desmarca os outros).
2. **No atendimento:** botão **Deixar a IA vender** na barra de digitar do chat (só ícone no
   celular). Um clique: o agente vendedor continua a conversa **de onde ela está**.
3. O vendedor vai atender outro cliente. O botão vira **IA vendendo · Assumir**: clicar retoma a
   conversa (encerra o fluxo interno).
4. Quando o cliente quer fechar (pagar, endereço, Pix), pede desconto ou algo fora da base, a IA
   **devolve a conversa ao vendedor** com uma nota interna e um resumo ("quer a multifocal em 10x;
   falta endereço"). Vendedor **offline**: vai para a fila do departamento (decisão de 10/12/2026).
   Também devolve quando conclui, quando não consegue seguir e no limite de respostas.

Feature: `ai_flows` (que já exige `ai_transcribe`, para a IA entender os áudios). Qualquer pessoa
que atende vê o botão quando a empresa tem agente vendedor ligado.

### Por baixo: fluxo interno

O botão cria (ou corrige) um fluxo **interno** por empresa (`flows.system = 'ai_seller'`,
migration `20270314000000_ai_seller`, aditiva): Início → IA (Atender como agente, o vendedor), sem
saídas. Assim reaproveita o motor: pausar/cancelar pelo chat, nova tentativa quando a IA está
ocupada, notas internas, quota. O fluxo interno **não aparece** na tela Fluxos, não conta no
limite de fluxos do plano, não dispara por gatilho e não vai no modelo de perfil
(`system: null` nessas consultas). O motor guarda o vendedor em `vars._handBackTo`
(`SELLER_HAND_BACK_VAR`).

Regras no motor (`FlowEngineService.agentStep`/`agentTurn`/`handoff`):

- **Não fala por cima do vendedor:** se a última mensagem foi da equipe, a primeira rodada espera a
  próxima mensagem do cliente.
- **Continuação:** o prompt avisa que um vendedor passou a conversa agora: continuar de onde ele
  parou, sem se apresentar nem repetir.
- **Fim sem próxima saída:** em qualquer fluxo disparado pelo botão (`vars._handBackTo`), quando o
  fluxo chega a uma saída sem continuação (IA concluiu, não conseguiu, limite, ou o último bloco),
  `next` chama `handoff`, que devolve ao vendedor (online e ativo) ou à fila. Saída ligada a outro
  bloco segue o fluxo normalmente.

API: `GET /ai-seller` → `{ available, agentName, inactive }` (o chat só mostra o botão com
`available`); `POST /ai-seller/start { conversationId }`. Ambas com feature `ai_flows`. Conversa
encerrada, sem agente vendedor ou com ele desligado: 400 com o que fazer. Fluxos pausados na
conversa: o clique retoma (apertar o botão é pedir que o robô atue).

## Fluxo próprio

(11/12/2026) Em **Configurações → IA vendedora: o que o botão dispara** (`flows.manage`, feature
`ai_flows`), a empresa troca o fluxo interno por um fluxo seu com gatilho **Manual**
(`tenants.aiSellerFlowId`, migration `20270316000000_ai_argue_seller_flow`). Dentro dele vale tudo
do editor: agente (o vendedor ou outro), Requisição HTTP para consultar estoque ou sistema externo,
mensagens, etiquetas. O botão continua igual no chat ("IA vendendo · Assumir" reconhece o fluxo
escolhido), as variáveis do vendedor vão junto e o fim sem saída devolve ao vendedor.

- Fluxo desligado: o botão some do chat e o início responde 400 dizendo onde ligar.
- Fluxo apagado: volta ao fluxo interno sozinho (a escolha só vale para fluxo existente).
- Limite: a consulta HTTP roda **como bloco do fluxo** (antes ou depois do agente), não como
  ferramenta que o agente chama no meio da resposta. Isso seria uma ferramenta "consultar API" no
  agente (não feita).

API: `GET /ai-seller` devolve também `flowId`/`flowName`; `PUT /ai-seller/settings { flowId | null }`.

## Argumentar

(11/12/2026) No copiloto do campo de digitar (feature `ai_copilot`), o botão **Argumentar** aparece
quando a empresa tem agente vendedor ligado (`GET /ai/status` → `argue`). O vendedor digita a ideia
("cliente achou caro", "falar da garantia e do parcelamento"), clica, e o campo recebe a mensagem de
venda pronta: base de conhecimento e documentos do agente vendedor (busca pelos trechos da conversa
e da ideia), regras da empresa, técnicas de venda (`argueSystemPrompt`) e a leitura do cliente da
IA de vendas. O vendedor revisa e envia; nada sai sozinho.

`POST /ai/argue { conversationId, text }` → `{ text }`. Ledger: `kind = 'argue'` (conta como 1
interação), separado de "Reescrever" para medir o custo do argumento. Sem agente vendedor ou com ele
desligado: 400 com onde marcar.

## Técnicas de venda

O dono escreve só os **fatos** (fichas de produto na base de conhecimento, ver o
[manual](manuais/ia-argumentar-pelo-vendedor.pdf)). O **como vender** vem pronto no prompt do agente
vendedor (`SALES_PLAYBOOK` em `apps/api/src/modules/ai/agent-prompt.ts`, no prefixo estável, com
[cache](15-ia.md#cache-de-prompt)):

| Técnica | O que a IA faz |
|---|---|
| Sondagem antes de oferta | entende para quem é, para que e o que importa antes de falar preço; uma pergunta por vez |
| Valor antes de preço | liga o benefício ao que o cliente disse; preço junto com o que ele recebe e o parcelamento |
| Poucas opções | no máximo 2, com uma recomendação e o porquê |
| Objeção em 4 passos | ouvir, reconhecer, perguntar o motivo real, responder com o argumento da base; alternativa antes de desconto; desconto nunca (chama o vendedor) |
| "Vou pensar" | pergunta o que falta para decidir, sem insistir mais de uma vez |
| Prova | garantia, troca, avaliações só se estiverem na base |
| Fechamento | ao primeiro sinal de compra, resume e pergunta por escolha ("retirar ou receber?") |
| Ritmo do cliente | pressa: direto; técnico: detalhe; indeciso: segurança; sensível a preço: custo-benefício |

**Limites fixos:** nada de urgência ou escassez falsa, nada de pressão (Código de Defesa do
Consumidor, propaganda enganosa e prática abusiva), não falar mal de concorrente, não inventar
benefício, prazo ou condição, respeitar o "não".

**Leitura do cliente:** com a [IA de vendas](ia-vendas.md) no plano, o agente vendedor recebe a
última análise da conversa (temperatura, intenção, perfil, objeção, motivo) na parte variável do
prompt (`clientReadingLine`) e ajusta o tom.

## Custo

Igual ao agente no fluxo: cada resposta é 1 interação de IA ([cobrança](15-ia.md#saldo-de-ia)); os
áudios lidos são transcritos se a [transcrição automática](transcricao-de-audio.md#transcrição-automática-para-a-ia)
estiver ligada. O limite de respostas do agente (`maxReplies`) vale por passagem.

## Fase 2: a IA se aprimorar (plano)

Decisão de 10/12/2026: **o gestor aprova** antes de a IA usar o que aprendeu.

1. Das conversas com venda **confirmada** (conferência do "comprou" da IA de vendas), um job extrai
   os argumentos e respostas a objeções que precederam o fechamento, inclusive dos vendedores
   humanos, ligados ao produto e à objeção.
2. Agrupa os parecidos (embedding, como os documentos do agente) e conta quantas vendas cada um
   fechou.
3. Tela para o gestor: "este argumento fechou 8 vendas de multifocal" → **Aprovar** (entra na
   base do agente vendedor, numa seção "Aprendido com as vendas") ou **Descartar**.
4. Medida: conversão com IA × sem IA e por argumento (SQL, sem custo de IA).

Riscos a tratar: anonimizar dados do cliente nos trechos; não aprender desconto ou promessa que a
loja não autoriza (por isso a aprovação).

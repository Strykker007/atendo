# Transcrição de áudio

Botão **Transcrever** embaixo de cada áudio do chat, como no WhatsApp. Para o atendente é **só a
pedido**; para a IA existe a [transcrição automática](#transcrição-automática-para-a-ia), ligada por
empresa. Não transcrevemos todo áudio que chega porque cada áudio transcrito custa (113 mil áudios por mês em produção em
nov/2026; transcrever todos sairia ~US$ 90/mês, e sob demanda fica em poucos dólares).

O WhatsApp não entrega transcrição pela API (nem a oficial, nem a Evolution): a do app é feita no
celular. Por isso usamos um fornecedor de fala para texto.

## Como funciona

1. O atendente clica em **Transcrever** (`components/chat/AudioTranscript.tsx`).
2. `POST /ai/transcribe { conversationId, messageId }` (feature `ai_transcribe`) → `AiService.transcribe`:
   - a mensagem precisa ser do tenant, não apagada, `type = audio` e com o arquivo já no nosso
     storage (`media/<tenant>/…`);
   - **já transcrita** (`messages.transcript` não nulo): devolve o texto salvo, sem cobrar
     (`cached: true`);
   - passa pelo mesmo controle da IA da plataforma (`platformGate`): orçamento da plataforma,
     quota do plano, saldo de IA. Conta **uma interação de IA**;
   - lê o arquivo do storage e envia para `/audio/transcriptions` (`providers/transcribe.ts`), em
     português;
   - grava o ledger (`ai_usage`, `kind = transcribe`, custo = minutos × `AI_TRANSCRIBE_PRICE_PER_MIN`;
     sem duração na resposta, estima por 2 KB/s; **no Groq, mínimo de 10 s por áudio**, que é o
     que ele cobra — `billedSeconds`) e o texto em `messages.transcript`.
3. A bolha mostra **Transcrição** (recolhível). Sem fala reconhecida, grava `''` e mostra
   "Nenhuma fala reconhecida" — pedir de novo não cobra.

Outros atendentes veem o texto ao recarregar a conversa (não há evento em tempo real para isso).
Mensagem apagada não leva a transcrição (`present()` zera o campo).

Acesso: feature própria do plano, **`ai_transcribe` ("Transcrição de áudio")**, separada do
copiloto (`ai_copilot`) para ser vendida à parte. Rotas em `AiTranscribeController`:
`GET /ai/transcribe/status` (chave configurada no ambiente?), `GET /ai/transcribe/usage` (consumo de
IA do mês, para plano sem copiloto) e `POST /ai/transcribe`; no front,
`useAiTranscribeStatus`. Até a v1 com essa feature, a transcrição vinha junto do `ai_copilot`:
plano que deve manter o botão precisa ganhar `ai_transcribe` em **Planos** (ou por cliente).
Chave própria do cliente (`ai_own_key`) não é usada aqui: a transcrição sempre vai pela chave da plataforma.

## Transcrição automática para a IA

Desde 10/12/2026. O agente de IA do fluxo, o bloco IA "Responder" e a IA de vendas leem a conversa
em texto. Antes, áudio sumia do histórico do agente (a IA respondia como se ele não existisse) e na
IA de vendas aparecia "[áudio sem transcrição]". Quem usa a IA para argumentar precisa que ela
entenda o que o cliente falou.

- **Opção por empresa** (`tenants.aiAutoTranscribe`, migration
  `20270313000000_tenant_ai_auto_transcribe`, só acrescenta coluna com padrão `false`):
  **Configurações → Empresa → Transcrição automática para a IA**. Liga/desliga quem tem
  `billing.manage`, porque cada áudio custa. Desligada por padrão: ninguém passa a pagar sem saber.
- **Só os áudios que a IA lê** (decisão de 10/12/2026): `AiService.autoTranscribe` roda logo antes
  de a IA ler a conversa (agente: `FlowEngineService.agentStep`; bloco Responder:
  `FlowStepsService`; IA de vendas: análise, Perguntar à IA e conferência do "comprou"). Pega os
  áudios ainda sem texto no histórico que vai para a IA, no máximo os **3** mais recentes
  (`AUTO_TRANSCRIBE_MAX`). Conversa sem IA não transcreve nada.
- **Exige a feature `ai_transcribe`** no plano (decisão de 10/12/2026). Para o cliente não descobrir
  isso tentando, IA nos fluxos e IA de vendas **puxam** a transcrição: `PLAN_FEATURE_REQUIRES`
  (`packages/shared/src/plans.ts`), aplicado ao ler os limites (`effectiveLimits`, vale para plano
  gravado antes da regra), ao salvar plano (`normalizePlan`) e plano personalizado, e na tela de
  Planos (a caixa fica marcada e travada, com 🔒).
- **Aviso na tela:** com a opção desligada, o editor do agente e a tela IA de vendas mostram "A IA não
  entende áudios", com o botão **Ligar transcrição** (ou "peça ao administrador", sem permissão).
- **Arquivo ainda baixando:** espera até 10 s o áudio chegar ao storage; não chegou, segue sem.
- **Uma vez por áudio:** trava no Redis (`ai:transcribe:lock:<messageId>`, 90 s). Agente e IA de
  vendas pedindo o mesmo áudio juntos: um transcreve, o outro espera o texto (até 30 s).
- **Nunca derruba a IA:** falhou (sem saldo, fornecedor fora), a IA lê "[o cliente mandou um áudio
  que não foi transcrito]" e o agente pede, com gentileza, que o cliente escreva.
- **Cobrança:** igual ao botão: 1 interação de IA por áudio (incluído no plano → saldo de IA →
  não transcreve). O texto fica na mensagem e aparece para o atendente também.
- **Como a IA lê:** `aiText` (`apps/api/src/modules/ai/prompts.ts`): "(áudio) texto falado";
  sem fala, "[áudio sem fala reconhecida]". A busca nos documentos usa só o texto falado.

API: `GET /ai/transcribe/settings` → `{ autoTranscribe, available }`;
`PUT /ai/transcribe/settings { autoTranscribe }` (`billing.manage`). Ambas com feature `ai_transcribe`.

## Cobrança

Toda transcrição é quantificada e paga, em qualquer empresa (inclusive a de dono do sistema):

1. **Incluído no plano**: cada áudio gasta 1 das `includedAiInteractionsMonth`.
2. **Passou**: sai do [saldo de IA](15-ia.md#saldo-de-ia), pré-pago em pacotes, que não expira
   (custo real × margem do dono).
3. **Sem saldo**: o botão responde "Compre saldo de IA em Plano e uso".

Não há excedente pós-pago (até 09/12/2026 o plano com preço de excedente liberava sem faturar).
Custo real (Groq whisper-large-v3-turbo, US$ 0,0007/min): ~R$ 0,004 por minuto; áudio curto conta
10 s (~R$ 0,0006). A coluna IA de Financeiro → Custo por cliente soma esse custo.

Plano gratuito do Groq (dez/2026, conferir em console.groq.com/settings/limits, varia por conta):
20 pedidos/min, 2.000/dia, 7.200 s de áudio por hora e 28.800 s (8 h) por dia. Passou disso, o
Groq responde 429 e a transcrição falha (sem custo no ledger). Para volume real, usar a conta paga.

## Palavra que está tocando

Com um modelo **Whisper** (`AI_TRANSCRIBE_MODEL` com "whisper", como o do Groq), a API pede
`response_format=verbose_json` + `timestamp_granularities[]=word` (mesmo preço) e grava em
`messages.transcriptWords` o `[início, fim]` em segundos de cada palavra do texto, na ordem do
split por espaço. As palavras do fornecedor vêm sem pontuação e às vezes quebradas diferente;
`alignWords` (`providers/transcribe.ts`) casa com o texto final, e a que não casa fica `null`.

Na tela (`AudioWithTranscript`), enquanto o áudio toca, a palavra daquele momento fica em
destaque (negrito por contorno e fundo, para a linha não mudar de largura) e as que ainda vão
tocar ficam mais apagadas. Clicar numa palavra toca o áudio dali. Os `gpt-4o-*-transcribe` não
devolvem tempo por palavra: o texto aparece sem destaque, como nas transcrições antigas.

## Configuração

| Variável | Padrão | O quê |
|---|---|---|
| `AI_TRANSCRIBE_API_KEY` | vazio | sem chave, o botão não aparece |
| `AI_TRANSCRIBE_BASE_URL` | `https://api.openai.com/v1` | qualquer endpoint compatível com a OpenAI |
| `AI_TRANSCRIBE_MODEL` | `gpt-4o-mini-transcribe` | |
| `AI_TRANSCRIBE_PRICE_PER_MIN` | `0.003` | USD por minuto, para o custo no ledger |

Groq (mais barato): `AI_TRANSCRIBE_BASE_URL=https://api.groq.com/openai/v1`,
`AI_TRANSCRIBE_MODEL=whisper-large-v3-turbo`, `AI_TRANSCRIBE_PRICE_PER_MIN=0.0007`.

Limite: arquivo de até 25 MB (limite dos fornecedores).

## Dados

- `messages.transcript` (texto, opcional) e o valor `transcribe` em `AiTaskKind`.
- Migração `20270217000000_message_transcript` (aditiva).
- `messages.transcriptWords` (JSON, opcional): migração `20270311000000_message_transcript_words` (aditiva).

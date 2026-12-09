# Transcrição de áudio

Botão **Transcrever** embaixo de cada áudio do chat, como no WhatsApp. **Só a pedido**: não há
transcrição automática, porque cada áudio transcrito custa (113 mil áudios por mês em produção em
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
     sem duração na resposta, estima por 2 KB/s) e o texto em `messages.transcript`.
3. A bolha mostra **Transcrição** (recolhível). Sem fala reconhecida, grava `''` e mostra
   "Nenhuma fala reconhecida" — pedir de novo não cobra.

Outros atendentes veem o texto ao recarregar a conversa (não há evento em tempo real para isso).
Mensagem apagada não leva a transcrição (`present()` zera o campo).

Acesso: feature própria do plano, **`ai_transcribe` ("Transcrição de áudio")**, separada do
copiloto (`ai_copilot`) para ser vendida à parte. Rotas em `AiTranscribeController`:
`GET /ai/transcribe/status` (chave configurada no ambiente?) e `POST /ai/transcribe`; no front,
`useAiTranscribeStatus`. Até a v1 com essa feature, a transcrição vinha junto do `ai_copilot`:
plano que deve manter o botão precisa ganhar `ai_transcribe` em **Planos** (ou por cliente).
Chave própria do cliente (`ai_own_key`) não é usada aqui: a transcrição sempre vai pela chave da plataforma.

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

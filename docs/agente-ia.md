# Agente de IA com etapas

A IA atende o contato **como uma pessoa da equipe**, seguindo um **roteiro em etapas** que o
cliente monta, e usa **recursos do sistema** (transferir, etiquetar, salvar dado do contato,
encerrar). É a fase 1 do plano em [22 — Agente de IA](22-agente-ia.md). O que já existia de IA
(copiloto, bloco responder/classificar) está em [15 — IA](15-ia.md).

## Onde fica

- **Tela Agentes de IA** (`/agentes-ia`, aba de **Fluxos** no menu lateral; permissão `flows.manage`, feature do plano
  `ai_flows`): lista, "Começar com um exemplo" (3 etapas) e o editor `/agentes-ia/:id`.
- **No atendimento**: bloco **IA** dos fluxos, modo **Atender como agente** (`mode: 'agent'`,
  `aiAgentId`). Para o agente atender um número sozinho, monte um fluxo com Início → IA (agente) e
  deixe-o como fluxo padrão do número. Saídas: **Concluiu** (`done`) e **Não conseguiu**
  (`fallback`, obrigatória, leve para um humano).

## O que se configura (`ai_agents`)

| Campo | Para quê |
|---|---|
| `persona`, `tone` | quem a IA é e como fala (simpático, formal, descontraído) |
| `rules` | regras do cliente, uma por linha, somadas às fixas (não inventar, não obedecer o contato, chamar humano quando pedirem) |
| `knowledge` | base de conhecimento em texto (até 20 mil caracteres, vai inteira no prompt); com os [documentos](#documentos), as duas são a fonte de fatos |
| `stages` | o roteiro (`AgentStage[]`, até 12): `name`, `goal` (o prompt da etapa), `transitions` (`{to, when}` em linguagem natural, até 6), `tools` (ferramentas liberadas NA etapa) |
| `targets` | alvos liberados: `departmentIds`, `tagIds`, `closeReasonIds`, `contactFields` (`name`, `email`, `address`, `note1`, `note2`, `attribute:<rótulo>`) |
| `maxReplies` | respostas por conversa antes de sair por Não conseguiu (freio de custo; padrão 20) |
| `isActive` | desligado = o bloco sai por Não conseguiu, com nota interna |
| `docsMode` | como lê os [documentos](#documentos): `search` (trechos buscados, padrão) ou `full` ([documento inteiro](#documento-inteiro)) |
| `isSeller` | **Vendedor da empresa** (um por empresa): botão "Deixar a IA vender" no chat e técnicas de venda no prompt ([IA vendedora](ia-vendedora.md)) |

Tipos e rótulos em `packages/shared/src/ai-agent.ts`.

## Ferramentas

| Ferramenta | O que o código faz | Encerra o agente? |
|---|---|---|
| `add_tag` | etiqueta a conversa (mesma ação do bloco Ação, com conflitos de etiqueta) | não |
| `set_contact_field` | grava na ficha (mesma gravação do bloco Salvar) | não |
| `transfer_department` | define o departamento e entrega para a fila | sim |
| `handoff` | entrega para a fila humana. **Vale em toda etapa**, mesmo sem marcar: é a válvula de segurança | sim |
| `close` | encerra (com `outcome` won/lost e motivo, se liberado) — conta nos relatórios como o encerramento do fluxo | sim |

## Princípio: a IA pede, o código decide

Uma chamada ao modelo por resposta. O prompt (`agentSystemPrompt` em
`apps/api/src/modules/ai/agent-prompt.ts`) leva persona, regras, base, a **etapa atual** com os
caminhos dela e as ferramentas da etapa com os **ids exatos** dos alvos liberados. O modelo
devolve JSON:

```json
{"reply": "…", "next_stage": "id ou vazio", "actions": [{"tool": "add_tag", "tagId": "…"}], "done": false}
```

`parseAgentReply` (puro, testado em `test/agent-prompt.test.ts`) confere tudo antes de executar:

- etapa só muda para um destino da etapa atual;
- ferramenta só se estiver na etapa; alvo só se estiver liberado no agente **e** existir no cliente;
- no máximo 4 ações; dados (etiqueta, ficha) antes; só a **primeira** ação que encerra vale;
- o recusado vai para `rejected` (log `warn` no fluxo, mostrado no simulador) e não executa;
- JSON quebrado = falha (não manda lixo ao contato); texto puro = resposta sem ações.

JSON em vez de *tool use* nativo: uma chamada só (custo), igual na Anthropic e na OpenAI, e a
regra toda do nosso lado. Alvos de outro cliente são descartados ao salvar o agente.

## Execução no fluxo

`FlowEngineService.agentStep`: confere a feature, carrega o agente, para no `maxReplies`, lê as
últimas 20 mensagens (nota interna nunca entra; áudio entra pela transcrição, e com a
[transcrição automática](transcricao-de-audio.md#transcrição-automática-para-a-ia) ligada os áudios
sem texto são transcritos antes), chama `AiAgentsService.turn`, envia a resposta,
grava `vars._agentStage` e `vars._aiTurns` no `FlowRun` e executa as ações, cada uma com **nota
interna** "🤖 Agente "Ana" transferiu para Vendas — quer comprar" (mudança de etapa também).
Uma rodada por vez por conversa: a mensagem que chega durante a rodada entra no histórico da
próxima. Qualquer erro → mensagem de falha do bloco e saída Não conseguiu — **exceto** IA no
limite do plano grátis (`AiBusyError`, Gemini): a rodada é reagendada (job `ai-retry` da fila
`flows`, com `vars._aiRetry`/`_aiRetryN`), até 5 vezes e no máximo 5 min por espera, com nota
interna na primeira. Cota do dia esgotada ou tentativas acabadas → Não conseguiu, com nota. Ver
[Gemini e o plano grátis](15-ia.md#gemini-e-o-plano-grátis).

### Várias mensagens

O modelo responde **uma vez** por rodada. Quando ele quer mandar várias mensagens (ou a regra
do agente pede "mande em 4 mensagens"), ele as junta no `reply`. `splitAgentReply`
(`packages/shared/src/ai-agent.ts`) corta o texto e cada parte sai como **mensagem própria**:

- corta em **quebra de linha**, **linha em branco** e linha que é só separador (`---`, `///`, `|||`, `***`);
- **não corta** item de lista (`-`, `•`, `1.`, `2)`, `✅`...): a lista vai inteira com a frase que a
  apresenta; linha terminada em `:` leva a seguinte junto; barra no meio do texto (`R$ 30/mês`) não corta;
- no máximo **5** mensagens por rodada (`AGENT_REPLY_MAX_PARTS`): o excedente vai junto na última;
- da 2ª em diante, pausa de "digitando" (`minGapMs`) de 35 ms por caractere, entre 1,2 s e 4 s.

Só vale para texto da IA: Conteúdo do fluxo e atendente saem como foram escritos. O prompt avisa
o modelo de que linha em branco separa mensagens. O simulador mostra os mesmos balões. Cada parte é
uma mensagem enviada: conta na quota de mensagens e no ledger (`UsageService.record`) — a
interação de IA continua sendo **uma** por rodada.

## Documentos

Regimento interno, manual, tabela grande: o cliente envia o arquivo no editor do agente (seção
**Documentos**) e o agente consulta só os trechos que falam do que o contato perguntou (RAG).
Vale na hora do envio — não depende do Salvar do agente.

**Envio** (`POST /ai/agents/:id/knowledge`, multipart `file`): PDF (com texto), Word `.docx`,
`.txt`/`.md`; até 10 MB, 20 documentos e ~600 mil caracteres por documento, 5.000 trechos por
agente. O **arquivo não é guardado**: o texto é extraído (`unpdf`, `mammoth`) e cortado em trechos
de ~1.200 caracteres (`knowledge-text.ts`): junta linha quebrada do PDF, desfaz hifenização, tira
número de página e **cabeçalho/rodapé repetido** (linha curta que aparece 3+ vezes, ex.
"Regimento Interno – ID VIDA URBANA", que colava no meio dos artigos), corta no começo de
capítulo/artigo e guarda em cada trecho o capítulo em que está (`heading`). Capítulo = "CAPÍTULO
II", "Título I"… **ou título numerado em caixa alta** ("20. DOS ESPAÇOS DE EVENTOS", mesmo quebrado
em duas linhas), formato comum em regimento de condomínio; linha de sumário (com pontilhado) não
conta. Antes de 03/12/2026 esse formato não era reconhecido (o regimento da ID Vida Urbana ficou com
0 de 137 trechos com título): documento enviado antes disso só ganha título e perde o cabeçalho
**enviando de novo**. PDF escaneado (foto) não tem texto: o envio é recusado com explicação (OCR fica
para depois).

**Tabelas** (migration `20270205000000_ai_knowledge_docs`, só acrescenta):
`ai_knowledge_docs` (nome, tipo, tamanho, caracteres, status) e `ai_knowledge_chunks` (trecho,
`heading`, `search` = texto minúsculo sem acento, `tsv` com índice GIN, `embedding` BYTEA,
`embedModel`). Apagar o agente ou o documento apaga os trechos (cascade).

### Busca

**A cada rodada do agente** (`AiAgentsService.searchDocs` → `KnowledgeService.search`), com as duas
últimas mensagens do contato como pergunta:

0. **pergunta reescrita** (`expandQuery`): uma chamada curta ao modelo (`QUERY_EXPANSION_SYSTEM`,
   até 120 tokens, temperatura 0) traduz a mensagem para os termos do documento — "posso andar nu
   na portaria?" → "nudez, despido, trajes, atentado ao pudor, áreas comuns…"; "hidro" →
   "hidromassagem, spa, taxa de uso". Os termos entram nas duas buscas abaixo. Motivo (03/12/2026,
   regimento da ID Vida Urbana): "nu" tem 2 letras e saía da busca por palavra, e nem o embedding
   ligava "nu" a "despido" — o agente dizia "não encontrei" com o item 4.37 no documento. Vai ao
   ledger como `kind: knowledge` (não é interação). Mensagem só de cumprimento não chama; falhou,
   sem cota ou limite do fornecedor: busca só com a pergunta, como antes;
1. **por palavra**: `to_tsquery('portuguese', …)` no `tsv` — dicionário português (obras → obra),
   sem acento dos dois lados, palavras com OU, só `[a-z0-9]` (nada do contato vira operador);
   palavra de 4+ letras vai **com prefixo** (`hidro:*` acha "hidromassagem"); antes de buscar, uma
   consulta conta em quantos trechos cada termo aparece e **descarta o que está em mais de 20% dos
   trechos** (`selectiveTerms`; documento com menos de 15 trechos não filtra) — num regimento,
   "portaria", "condomínio" e "valor" puxavam trechos aleatórios e empurravam o certo para fora;
   número de artigo entra ("art 12"); palavras de conversa ("quero", "saber", "vou", "ficar",
   "quais"…, `CHAT_WORDS`) ficam de fora — no OU elas puxavam artigo sem relação ("vou ficar 3
   dias" trazia o de animais). "dia/dias" ficam: ligam a prazos do regimento ("locação superior a
   45 dias");
2. **por significado** (só com `AI_EMBED_API_KEY`): embedding da pergunta **e o da pergunta
   reescrita** (um pedido só) comparados com os dos trechos **na API**, sem pgvector — vetores de
   512 posições (2 KB) normalizados, produto escalar; 400 trechos levam milissegundos;
3. as listas se juntam por posição (Reciprocal Rank Fusion) e vão para a IA os 6 melhores, até
   8.000 caracteres.

No prompt entram como **TRECHOS DOS DOCUMENTOS** (documento · capítulo), com a ordem de responder
só com eles e citar a fonte de forma curta. Agente com documento e nada encontrado: o prompt diz
que nenhum trecho fala do assunto e proíbe supor — a IA diz que vai verificar e chama um
atendente. Agente sem documento: nada muda. Falha na busca não derruba a rodada.

O prompt também manda **responder todas as partes** da pergunta (com uma regra que impede o que o
contato quer, explicar a regra e ainda informar a lista/valores pedidos) e tratar **valor em
percentual ou fórmula** ("20% do salário mínimo vigente") como o próprio valor — antes o modelo
dizia "não tenho o preço". Para mostrar em reais, ponha a base na BASE DE CONHECIMENTO do agente
(ex.: "Salário mínimo vigente: R$ …"). Visto no teste de 11/11/2026 com o regimento da ID Vida
Urbana (pergunta de hóspede sobre salões e valores).

**JSON tolerante:** quebra de linha "crua" dentro do `reply` (o Gemini às vezes escreve a lista com
Enter de verdade) é escapada antes de ler (`escapeRawControlChars`); antes a rodada virava "resposta
que não deu para entender" e ia para humano (~1 em 16 respostas longas).

**Embeddings**: no envio, a busca por palavra já funciona; os embeddings saem no job
`knowledge-embed` da fila `ai` (worker). Ao subir a API com chave configurada (ou trocar
`AI_EMBED_MODEL`/`AI_EMBED_DIMENSIONS`), um job gera o que falta dos documentos antigos. Sem
chave, fica só a busca por palavra — a tela mostra "pronto" do mesmo jeito.

**Custo**: a geração dos embeddings vai ao ledger como `kind: knowledge` (preço de
`AI_EMBED_PRICE_PER_1M`; regimento de 100 páginas ≈ 50 mil tokens ≈ US$ 0,001) — soma no custo
e no teto do cliente, mas **não conta como interação**. O embedding da pergunta (~20 tokens) não
vai ao ledger. Para a resposta, os trechos (~1.500 tokens) substituem colar o documento inteiro.

**Testar**: no editor, "Teste a busca" mostra os trechos que o agente leria (mesma busca, com a
pergunta reescrita; não gasta interação); o simulador mostra, embaixo de cada resposta, os termos
buscados ("🔎 buscou: …") e os trechos consultados.

### Documento inteiro

Opção por agente (`ai_agents.docsMode`, migration `20270304000000_ai_agent_docs_mode`, só acrescenta
coluna com padrão `search`): em **Documentos → Como o agente lê os documentos**, "Ler o documento
inteiro a cada resposta" (`full`). Não é campo para colar texto: o sistema remonta o texto dos
trechos já enviados (`KnowledgeService.fullText`) e manda tudo no prompt, na seção **DOCUMENTOS
(texto completo)**, pedindo para procurar pelo assunto e não só pela palavra. Sem busca nem
chamada de reescrita.

- **Quando usar:** quando a busca ainda erra e o cliente aceita o custo — cada resposta leva o
  documento inteiro (regimento de 62 páginas ≈ 143 mil caracteres ≈ 36 mil tokens; com o Gemini
  flash-lite, frações de centavo por resposta). Indicado com chave própria e modelo de contexto
  grande. A tela mostra a estimativa de tokens. Os documentos vão no prefixo estável do
  prompt, então as respostas seguidas leem do [cache](15-ia.md#cache-de-prompt): na Anthropic
  o regimento sai a 0,1× do preço de entrada.
- **Teto:** `KNOWLEDGE_FULL_MAX_CHARS` = 250 mil caracteres somados. Acima disso a opção fica
  desligada na tela e, se já estava ligada, o agente volta para a busca (com aviso no log).
- O simulador mostra "📄 leu o documento inteiro (N mil caracteres)". Vai no export/import do
  agente (`docsMode`; arquivo antigo = `search`).

Configuração (API e worker):

```bash
AI_EMBED_API_KEY=            # vazio = só busca por palavra
AI_EMBED_BASE_URL=https://api.openai.com/v1   # formato OpenAI; Gemini: https://generativelanguage.googleapis.com/v1beta/openai
AI_EMBED_MODEL=text-embedding-3-small         # Gemini: gemini-embedding-001
AI_EMBED_PRICE_PER_1M=0.02
AI_EMBED_DIMENSIONS=512      # 0 = tamanho padrão do modelo
```

### Embeddings locais

Ollama no próprio servidor, sem chave e sem custo: `AI_EMBED_BASE_URL=http://ollama:11434/v1`,
`AI_EMBED_MODEL=bge-m3` (multilíngue, lê até 8 mil tokens, 1.024 dimensões). Serviço `ollama`
ativo em `infra/docker-compose.prod.yml` desde 11/11/2026 (teto de 2,5 GB, 2 CPUs, um pedido por
vez). O modelo só carrega no primeiro uso e fica 24 h na memória depois do último (`KEEP_ALIVE`);
sem documento, o container usa ~30 MB.

**Produção, uma vez** (o `ollama` não está no `APP_SERVICES` do `scripts/deploy.sh`):

```bash
cd /home/ubuntu/atendo
C="docker compose -f infra/docker-compose.prod.yml --env-file .env.production"
$C up -d --no-deps ollama
$C exec ollama ollama pull bge-m3                # ~1,2 GB, uma vez (fica no volume)
# no .env.production: AI_EMBED_BASE_URL=http://ollama:11434/v1  e  AI_EMBED_MODEL=bge-m3
$C up -d --no-deps api worker                    # API e worker leem as variáveis novas
```

Ordem importa: com as variáveis e sem o modelo baixado, a indexação falha e o documento fica só
com a busca por palavra até ser reprocessado.

- Endereço local (localhost, IP privado, `.local` ou nome de serviço do compose sem ponto) =
  `isLocalEndpoint`: liga a busca por significado sem `AI_EMBED_API_KEY`, custo zero, **lote de 4
  trechos com 180 s** por lote (em CPU cada trecho leva segundos) e **sem `dimensions`** (o modelo
  local devolve o tamanho dele; `embedModel` fica só o nome).
- O job grava a cada **8 trechos** no local (`embedJobBatch`; 256 nos fornecedores pagos), então
  o "Preparando busca por significado" sobe aos poucos. Em prod (12/11/2026) o regimento de 137
  trechos levou ~10 min, com ~20 s por lote de 4. Antes gravava tudo só no fim, e a tela ficava em
  0% até acabar.
- **Dev:** serviço `ollama` no `infra/docker-compose.yml` com profile `ia` (não sobe no `up` comum):
  `docker compose -f infra/docker-compose.yml --profile ia up -d ollama`, depois
  `... exec ollama ollama pull bge-m3` e no `.env` `AI_EMBED_BASE_URL=http://localhost:11434/v1`,
  `AI_EMBED_MODEL=bge-m3`. Reinicie API e worker (o job de embeddings roda no worker).
- Não use `paraphrase-multilingual`: lê só ~128 tokens, e os trechos têm ~250–300.
- Medição (11/11/2026, Docker com 2 CPUs ARM do Apple M1, bge-m3 do Ollama 0.6.8): modelo carregado
  1,8 GB; pergunta 0,13 s (máx. 0,25 s); 200 trechos de ~1.050 caracteres (~240 tokens) em 5,5 min
  (1,65 s/trecho); 5/5 perguntas acharam o artigo certo; primeira carga 23 s. No servidor de
  produção (4 núcleos Neoverse-N1, mais lentos por núcleo) estimativa de 1,5–2× isso, até a
  medição lá com `scripts/bench-embed.py <url> bge-m3 200` (só leitura: gera texto sintético).
- Durante uma indexação a pergunta espera na fila do Ollama; passando de 8 s, a busca segue só por
  palavra (nada quebra).

Quando passar a valer a pena (dezenas de milhares de trechos num agente), o caminho é um Postgres
separado com pgvector — não trocar a imagem do banco principal (Alpine → Debian muda a ordenação
de texto e pede reindexação).

## Arquivos

(11/12/2026) Seção **Arquivos que a IA pode enviar** no editor: foto, vídeo, documento ou áudio
(limites do WhatsApp, até 30), cada um com **o que é e quando enviar** e legenda opcional. Fica em
`ai_agents.files` (JSON `AgentFile[]`, migration `20270317000000_ai_agent_files`). Ao salvar,
`cleanFiles` descarta chave de outro tenant, formato desconhecido e arquivo sem descrição.

- A lista vai no **prefixo estável** do prompt (cache) e a IA pede `{"tool": "send_file", "fileId"}`.
  Vale em todas as etapas, sem marcar ferramenta; no máximo 3 por resposta; repetido sai uma vez.
- O motor envia o texto do `reply` primeiro e depois o arquivo (`FlowOutputService.sendItem`, como
  o bloco Conteúdo), com nota interna "enviou o arquivo: X". Falhou o envio: nota e segue.
- Para não reenviar: foto, vídeo e documento entram no histórico que a IA lê como "[a equipe enviou
  um vídeo] legenda" (`aiText`), antes ignorados quando não tinham legenda.
- Exportar agente (modelo de perfil) não leva os arquivos: as chaves são do storage da empresa.

## Fotos do cliente

(11/12/2026) Feature **`ai_vision`** ("Leitura de fotos pela IA") + chave em Configurações
(`tenants.aiReadImages`, `billing.manage`; `GET/PUT /ai/vision/settings`). Ligada, antes de a IA ler
a conversa (agente, IA de vendas, Argumentar — o mesmo ponto da transcrição automática,
`AiService.autoTranscribe`), as **2 fotos mais recentes do cliente** ainda sem descrição vão ao
modelo da empresa com a imagem (`AiMessage.images`: data URL no formato Chat Completions, bloco
`image` na Anthropic) e voltam como descrição curta guardada em `messages.transcript`. A IA lê
"[o cliente mandou uma foto (o que aparece: …)] legenda". Uma vez por foto (trava no Redis), 1
interação (`kind = 'vision'`). JPG, PNG, WebP e GIF até 5 MB; o resto fica como "mandou uma foto".
O prompt de descrição não identifica pessoas pelo rosto.

Requer modelo com visão (gpt-4o-mini, Claude Haiku, Gemini). Modelo só de texto (ex.: Llama no
Groq): a chamada falha, fica no diagnóstico e a IA segue sem a descrição.

## Simulador

No editor, ao lado: conversa de teste com o agente **salvo** (`POST /ai/agents/:id/simulate`).
Mostra a resposta, a etapa, as ações que ele **pediria** e as recusadas. Nada é enviado nem
executado. Conta como interação de IA (`kind: flow_agent`).

## Cobrança

Igual ao resto da IA: cada resposta do agente (e cada teste no simulador) = 1 interação, com
quota, teto de custo do cliente e orçamento da plataforma (`AiService.run`). `AiTaskKind`
ganhou `flow_agent`. Com a [chave própria do cliente](15-ia.md#chave-própria-do-cliente), as
respostas saem da conta dele e não contam na cota.

## API

`flows.manage` + feature `ai_flows`, tudo filtrado pelo `tenantId` do usuário.

| Método | Rota | Descrição |
|---|---|---|
| GET | `/ai/agents` | Agentes do cliente |
| GET | `/ai/agents/catalog` | Departamentos ativos, etiquetas, motivos de encerramento e rótulos de campos personalizados |
| GET | `/ai/agents/:id` | Um agente |
| POST | `/ai/agents` | Cria (sem etapas = uma etapa "Atendimento") |
| PATCH | `/ai/agents/:id` | Campos parciais; `stages` e `targets` revalidados |
| DELETE | `/ai/agents/:id` | Apaga; blocos que o usavam saem por Não conseguiu |
| GET | `/ai/agents/export?ids=` | `{bundle, warnings}` — formato portável (docs/20-modelos-de-perfil.md); documentos e departamentos não vão |
| POST | `/ai/agents/import` | `{portable}` — arquivo ou lote; nome repetido vira "(cópia)"; etiquetas e motivos pelo nome |
| POST | `/ai/agents/:id/simulate` | `{messages: [{from: contact\|agent, text}], stageId?}` → `AgentTurn` (com `sources` e `searchTerms` quando o agente busca nos documentos; `readFull` no modo documento inteiro) |
| GET | `/ai/agents/:id/knowledge` | `{semantic, docs: AgentKnowledgeDoc[]}` — `embedded` < `chunks` = busca por significado em preparo |
| POST | `/ai/agents/:id/knowledge` | multipart `file` → `{id, chunks, semantic}` |
| DELETE | `/ai/agents/:id/knowledge/:docId` | Apaga o documento e os trechos |
| POST | `/ai/agents/:id/knowledge/search` | `{q}` → `KnowledgeHit[]` (teste da busca; só a chamada curta de reescrita, sem interação) |

## Ainda não (próximas fases, ver doc 22)

- OCR de PDF escaneado; documentos também no bloco IA modo "Responder";
- consultar agenda/marcar horário, orçamento com link, lembrete ("me chama amanhã");
- exportar/importar fluxo com bloco de agente leva o `aiAgentId` do cliente de origem: no destino,
  escolha o agente de novo.

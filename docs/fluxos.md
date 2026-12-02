# Fluxos — referência técnica do editor e do motor

Base para as tarefas do construtor de fluxos. Visão de produto e detalhes de cada bloco: [10 — Fluxos de automação](10-fluxos-de-automacao.md).

## Arquitetura

### Contrato (`packages/shared/src/flows.ts`)
- `FlowDefinition = { nodes: FlowNode[]; edges: FlowEdge[] }`, salvo como JSON em `Flow.definition`.
- `FlowNodeType` (união de strings) + um tipo por nó (`FlowNodeBase<'tipo', Data>`), unidos em `FlowNode`.
- `FlowEdge.sourceHandle` identifica a saída: id da opção/ramo/rótulo, `no` (Senão da Condição; `yes` no formato antigo), `done`/`fallback`; `null` = saída única.
- Condição: `normalizeCondition` (shared) lê o formato novo e o antigo; `CONDITION_OPERANDS`/`CONDITION_OPS` são a lista única de operandos e comparadores (editor e validação usam a mesma).
- `FLOW_NODE_LABEL` (nome exibido), `cloneFlowFragment` (copiar/colar/duplicar com ids novos).
- Tempo limite de resposta (Salvar/Menu): `ReplyTimeout`, `REPLY_TIMEOUT_HANDLE` (`'timeout'`); Salvar/Menu: `RETRIES_EXHAUSTED_HANDLE` (`'fallback'`, "Tentativas esgotadas"). Webhook: `WEBHOOK_METHODS`, `WEBHOOK_ERROR_HANDLE` (`'error'`), `WEBHOOK_DEFAULT_TIMEOUT_SEC`/`WEBHOOK_MAX_TIMEOUT_SEC`.
- Conteúdo: `normalizeContent` (lê `items` e o formato antigo), `CONTENT_MEDIA_RULES` + `contentMediaError` (limites do WhatsApp, usados no editor e na validação), `CONTENT_MAX_DELAY_SEC`. Conectar: `MAX_FLOW_HOPS`.

### Portável (`packages/shared/src/portable.ts`) — módulo único de exportar/importar/copiar
Genérico: `PORTABLE_VERSION`, `PortableBundle`/`toBundle` (lote `'<tipo>-bundle'`), `parsePortableFile` (individual ou lote, tudo ou nada), `copyName`/`uniqueName` (conflito de nome), `flagReconfig`. Fluxos: `scrubFlowDefinition`, `flowToPortable`, `flowTagNames`, `restoreFlowDefinition`, `renewFlowIds`, `flowFromPortable`, `parsePortableFlow(File)`. Usado pela API (exportar/importar) e pelo editor (colar de outra empresa). Respostas Rápidas já usam o envelope/lote/nomes daqui (`quick-replies/portable.ts` só define o item). Ver [Exportação, importação e cópia](#exportação-importação-e-cópia).

### Editor (`apps/web/src/components/flows/`) — React Flow `@xyflow/react` v12
| Arquivo | Papel |
|---|---|
| `FlowEditor.tsx` | Canvas, paleta, barra superior, salvar, copiar/colar/duplicar, menu de contexto, atalhos |
| `nodes.tsx` | `NODE_META` (ícone/cor/rótulo), `PALETTE_GROUPS`, um componente `*NodeView` por tipo, `nodeTypes`, `defaultData`, contextos `FlowNodeActions` e `FlowEditorRefs` (fluxos do cliente, links dos anexos, provedores dos números), `ContentPreview`, `contentWarnings` |
| `ContentPanel.tsx` | Editor das mensagens do Conteúdo (ordem, intervalo, upload com validação, prévia, avisos por provedor) |
| `NodePanel.tsx` | Painel de propriedades do bloco selecionado (um `switch` por tipo) |
| `ConditionPanel.tsx` | Editor de ramos/regras da Condição |
| `DeletableEdge.tsx` | Aresta com botão de tesoura (cortar ligação) |
| `layout.ts` | `autoLayout` (Organizar automaticamente) e `looksVertical` (detecta desenho antigo) |
| `TextWithVars.tsx` | Campo de texto com "Inserir variável" (+ botões N/I/S com `formatting`); `WaText` (prévia da formatação do WhatsApp); `collectFlowVars`, `SYSTEM_VARS` (de `SYSTEM_VARIABLES` do shared), `useAttributeVars` (campos da ficha) — ver [Variáveis](variaveis.md) |
| `history.ts` | `useHistory` — desfazer/refazer por fotos do estado (`HISTORY_LIMIT` = 100) |

Persistência: estado local (`useNodesState`/`useEdgesState`) → `save()` monta o `FlowDefinition` → `onSave` (página `app/(app)/fluxos/[id]`) → `PATCH /flows/:id` com a `version` carregada. Nada é salvo sozinho; "não salvo" compara snapshot do conteúdo.

### Atalhos, histórico e alterações não salvas
- **Atalhos** (Cmd no Mac): Ctrl+Z desfaz; Ctrl+Shift+Z ou Ctrl+Y refaz; Ctrl+S salva (sempre bloqueia o "salvar página" do navegador; ignorado enquanto já está salvando ou com a tecla segurada); Ctrl+C/V/D copiam/colam/duplicam; **Ctrl+A** seleciona todos os cards; **Esc** limpa a seleção; **Ctrl+Shift+H / Ctrl+Shift+V** alinham os selecionados em linha / coluna; Delete/Backspace excluem. Com o foco num campo de texto (input de texto, textarea, select, contenteditable), Z/Y/C/V/D ficam com o campo (desfazer a digitação, copiar o texto); **Ctrl+S salva mesmo digitando**. Com algo aberto por cima — modal, menu de contexto do canvas, lista "Inserir variável" (qualquer elemento com `data-overlay`; o `Modal` de `components/ui` já tem) — **nenhum atalho do editor age** (Ctrl+S só é barrado para o navegador não salvar a página).
- **Histórico** (`history.ts`): guarda fotos de `{ nodes, edges, meta }` — cobre criar/apagar/mover cards, ligações, conteúdo dos blocos e configurações do fluxo. A chave da foto é o mesmo snapshot do "não salvo" (seleção, medidas e zoom não viram passo). Mudanças seguidas em 400 ms viram um passo só (digitação); arrastando, só grava ao soltar. Máximo de 100 passos; fazer algo novo depois de desfazer descarta o "refazer". Recarregar o editor (conflito de versão) zera o histórico. Salvar não zera: dá para desfazer além do último salvo (volta a marcar "não salvo").
- **Não salvo** (`dirty`): etiqueta "Alterações não salvas" na barra superior. Proteção em `apps/web/src/lib/unsaved-guard.tsx` (`useUnsavedGuard`, genérico): `beforeunload` (recarregar/fechar a aba → aviso do navegador); clique em link interno (`<a>`/`next/link`, mesma origem, sem `target`/Ctrl/Cmd) interceptado na captura → modal "Você tem alterações não salvas. Deseja realmente sair sem salvar?" (*Sair sem salvar* / *Continuar editando*); seta **Voltar** ao lado do título do fluxo (é um botão: `guard.leaveTo('/fluxos')`) → mesmo modal se houver alterações, senão vai direto para a lista; botão Voltar do navegador → com alterações, o guarda empilha uma cópia da entrada atual (`history.state.__unsavedGuard`), o Voltar cai nela e abre o mesmo modal. Navegação por código (`router.push` fora do editor) **não** é interceptada — botões que navegam devem usar `leaveTo(href)`.

### Controle de versão ao salvar
Optimistic locking em `Flow.version` (começa em 1).
- **Toda escrita incrementa**: `PATCH /flows/:id` (editor e interruptores da lista), `POST /flows/active` (lote) e a troca do nome de faixa de horário nas condições ([Horários](horarios.md#integração-com-fluxos)).
- O editor manda `version` = a que carregou (a página guarda num `ref`; só muda ao carregar, recarregar ou depois de salvar — refetch em segundo plano não adianta a versão). A API grava com `updateMany` condicional (`id` + `tenantId` + `version`); não casou → **409 `{ code: 'flow_version_conflict' }`**.
- Na tela: modal "Este fluxo foi alterado por outra pessoa ou pelo sistema. Recarregue para ver a versão atual." com **Recarregar** (refaz o GET e remonta o editor, descartando as alterações locais). Fechar o aviso mantém o rascunho na tela, mas salvar vai dar 409 de novo até recarregar.
- `PATCH` sem `version` (interruptor ativo/atalho da lista) não checa, só incrementa — o editor aberto daquele fluxo passa a receber 409.

### Motor (`apps/api/src/modules/flows/`)
| Arquivo | Papel |
|---|---|
| `flow-engine.service.ts` | `start`, `onInbound` (faixa de horário → boas-vindas → atendimento normal), `resume`, `advance` (switch por `node.type`), `deliverAnswer` (resposta em nó que espera), `retry`, `act`, `evaluate`, `distribute` |
| `flows.controller.ts` | CRUD, duplicar/ativar/exportar/importar (individual e em lote), execuções, disparo manual, parar. `GET /flows/:id` devolve também `mediaUrls` (link assinado de 1h por anexo, para a prévia); `GET /flows/:id/references` lista os fluxos que conectam a este |
| `flow-validation.ts` | `validateDefinition` — regras por tipo ao salvar; `assertOwnFlowMedia` — anexo só do próprio cliente (criar, editar, importar) |
| `conditions.ts` | Avaliador da Condição (puro): registro `OPERANDS`, comparadores, `pickBranch` |
| `variables.ts` | Operações do Manipulador (puro): `applyAssignments` |
| `answer.ts`, `distribution.ts`, `webhook.ts`, `ai-turns.ts`, `default-flows.ts`, `schedule-misses.ts` | Helpers do motor |
| `hours-gate.ts` | `planInbound`: o que fazer com a mensagem conforme a faixa de horário (boas-vindas, resposta da faixa, seguir/parar) — ver [Horários](horarios.md) |
| `flows.module.ts` | Fila BullMQ `flows`: job `resume` (Atraso/intervalo do Conteúdo), `reply-timeout` (tempo limite do Salvar/Menu), `unpause` (fim automático da pausa do robô) e `auto-content` (intervalo das mensagens automáticas de boas-vindas/faixa) |

Execução: um `FlowRun` por conversa (iniciar outro para o atual). `advance` executa nós em sequência (máx. 50 passos) até um que espera (`status: waiting`) ou termina. Saída por `goNext(handle)` → `edgeFrom`, que cai na saída sem handle se a pedida não existir; sem aresta = fluxo termina `done`.

### Como adicionar um tipo de nó (checklist)
1. `shared/flows.ts`: tipo em `FlowNodeType`, `XxxNode`, união `FlowNode`, `FLOW_NODE_LABEL` (+ build do shared).
2. `nodes.tsx`: `NODE_META`, `PALETTE_GROUPS`, `XxxNodeView` (`<In/>` + `<Out/>` ou `<OutRow id>` por saída), `nodeTypes`, `defaultData`.
3. `NodePanel.tsx`: formulário.
4. `flow-engine.service.ts`: `case` em `advance` (e em `deliverAnswer` se esperar resposta).
5. `flow-validation.ts` e, se tiver referências do tenant (tag, atendente, fluxo, token), `scrubFlowDefinition` em `shared/portable.ts`.
6. Se esperar tempo (job): checar `jobBlocked` (pausa + conversa encerrada) antes de agir e disputar o run com update condicional (ver [Tempo limite de resposta](#tempo-limite-de-resposta-salvar-e-menu)).

## Status dos blocos pedidos

| Bloco | Status | Nome / tipo atual | Observações |
|---|---|---|---|
| Conteúdo | Existe (tarefa 1.4) | Conteúdo / `message` | Várias mensagens em sequência (texto, imagem, vídeo, documento, áudio PTT/arquivo), reordenáveis, intervalo opcional, prévia. Ver [Conteúdo](#conteúdo). Botões continuam no Menu. |
| Menu | Revisado (tarefa 1.7) | Menu / `menu` | Opções numeradas (uma saída cada); resposta por número ou texto sem diferenciar maiúsculas/acentos; mensagem de inválida + tentativas; saídas **Tentativas esgotadas** e **Não respondeu** (tempo limite). Ver [Menu](#menu). |
| Manipulador | Existe (tarefa 1.2) | Manipulador / `variable` (e legado `action.set_var`) | Várias operações em ordem: definir, somar, subtrair, acrescentar texto, limpar, copiar, data/hora atual. Escopo: execução do fluxo (ver abaixo). Não grava na ficha do contato (isso é o *Salvar* com campo do contato). |
| Ação | Revisado (tarefa 1.7) | Ação / `action` | Etiqueta (conversa/contato), atribuir, status, encerrar conversa, transferir para humano, webhook completo (método, headers, corpo, tempo limite, resposta, saída Erro). Ver [Ação](#ação). |
| Randomizador | Revisado (tarefa 5) | Randomizador / `randomizer` | Percentual inteiro por ramo (soma = 100%), botão **Distribuir restante** (respeita ramos fixados), uma saída por ramo. Ver [Randomizador](#randomizador). |
| Condição | Existe (tarefa 1.2; operandos de horário na tarefa 2) | Condição / `condition` | Ramos em ordem com regras E/OU, saída por ramo + Senão. Texto, número, existência, dia da semana, horário entre, etiqueta, **dentro do horário de atendimento**, **faixa de horário atual é**. Formato antigo convertido na leitura. |
| Atraso inteligente | Revisado (tarefa 1.7) | Atraso inteligente / `wait` | Segundos/minutos/horas/dias (job persistente), opcional respeitar expediente, ou **até o próximo horário de atendimento**. Checa pausa e conversa encerrada. Ver [Atraso inteligente](#atraso-inteligente). |
| Salvar (aguardar resposta com tempo limite) | Existe | Salvar / `question` | Espera resposta, valida (e-mail/telefone/número), grava em variável e opcionalmente na ficha. Mesmas saídas do Menu: **Tentativas esgotadas** e **Não respondeu** (tempo limite) — implementadas na tarefa 1.7, ver [Tempo limite](#tempo-limite-de-resposta-salvar-e-menu). |
| Distribuidor | Revisado (tarefa 5) | Distribuidor / `distributor` | Rodízio, menos ocupado, fila; saídas Distribuído / Ninguém disponível. Departamento opcional: põe a conversa nele e só distribui entre os participantes — ver [Departamentos](departamentos.md#fluxos). **Só quem está online** (`onlyOnline`, ligado nos blocos novos): ver [abaixo](#distribuidor-só-quem-está-online). Com a [fila de atendimento](fila-de-atendimento.md) ligada, qualquer modo só põe na fila (sai por Distribuído). Online exclui quem está em pausa. |
| API externa | Novo | API externa / `http` | Chama uma API (GET/POST/PUT/PATCH/DELETE, headers e corpo com `{{variáveis}}`), lê o JSON da resposta e grava campos em variáveis; botão **Testar** no editor. Saídas Sucesso / Erro. Ver [API externa](#api-externa). |
| Conectar com outro fluxo | Existe (tarefa 1.4) | Conectar com outro fluxo / `connect_flow` | Sem retorno; variáveis seguem; proteção contra loop. Ver [Conectar com outro fluxo](#conectar-com-outro-fluxo). |

Outros tipos existentes não pedidos: Início (`start`), Fim (`end`), IA (`ai`), Agendar horário (`schedule`).

## Recursos do editor

- **Ativar/desativar fluxo**: existe — checkbox "Fluxo ativo" no editor e interruptor direto na lista (`/fluxos`, só com `flows.manage`). Ativar valida o desenho salvo (400 com o motivo se inválido). Fluxo inativo não dispara nem aparece no chat; **conversas que já estão no meio dele continuam até o fim** (`onInbound` entrega a resposta ao run ativo sem olhar `isActive`).
- **Pausar o robô numa conversa**: existe — pausar congela o fluxo e continuar segue de onde parou. Ver [Pausar o robô na conversa](#pausar-o-robô-na-conversa).
- **Ordem da listagem**: arrastar pela alça (⋮⋮) à esquerda de cada fluxo, como nas respostas rápidas (só com `flows.manage`). Fica em `flows.position` e vale para a lista e para os atalhos de fluxo do chat; `PATCH /flows/reorder` com `{ ids }` na ordem nova. Fluxo novo, cópia e importado entram no fim; a migration começou pela ordem alfabética.
- **Ações em lote na listagem**: checkbox por fluxo + "selecionar todos" → Ativar, Desativar, Duplicar, Exportar selecionados (tarefa 1.7). Ver [Exportação, importação e cópia](#exportação-importação-e-cópia).
- **Duplicar fluxo**: existe (`POST /flows/:id/duplicate` e em lote; cópia nasce inativa).
- **Duplicar bloco**: existe (tarefa 1.1) — botão no card, Ctrl/Cmd+D, menu de contexto. Sem ligações.
- **Excluir bloco**: lixeira no topo do card, ao lado de Duplicar (aparece no hover/seleção; o Início não tem); também Delete, menu de contexto e o painel. Ctrl+Z desfaz.
- **Seleção múltipla**: Shift + clique, Shift + arrastar (área) ou Ctrl+A. Com 2 ou mais, aparece a **barra de seleção** embaixo do canvas: Duplicar, Copiar, alinhar em **Linha** (mesma altura) / **Coluna** (mesma esquerda), **Espaçar** (distância igual na horizontal), **Desligar** (tira as ligações que entram e saem dos selecionados) e **Excluir**; o X (ou Esc) limpa. O menu do botão direito ganhou *Selecionar tudo* e os alinhamentos.
- **Desfazer/refazer, Ctrl+S e aviso de alterações não salvas**: existe — ver [Atalhos, histórico e alterações não salvas](#atalhos-histórico-e-alterações-não-salvas).
- **Copiar/colar blocos** entre fluxos: existe (Ctrl+C/V, `localStorage`) — confirmado na tarefa 1.7: ligações internas da seleção preservadas, as que saem dela descartadas; colar vindo de **outra empresa** passa pela limpeza da importação.
- **Conexões laterais**: entrada à esquerda, saídas à direita, uma por opção (tarefa 1.1). Ids de handle iguais aos antigos, então fluxos salvos continuam ligados.
- **Organizar automaticamente**: botão na barra; aviso quando o desenho parece vertical. Nunca roda sozinho.
- **Visualização Detalhado / Compacto**: botão na barra superior (`FlowViewModeContext` em `nodes.tsx`; lembrado por navegador em `localStorage`, `atendo-fluxo-visualizacao`, vale para todos os fluxos).
  - **Detalhado** (padrão) — o card mostra o que foi configurado, sem abrir o painel: Conteúdo com a prévia das mensagens e selos dos anexos ("2 imagens · 1 áudio"); Menu com o texto e todas as opções numeradas; Condição com a regra de cada ramo ("Se tem a etiqueta "Cliente VIP" E …", com o **nome** da etiqueta); Ação com a etiqueta aplicada/removida, o atendente atribuído, o departamento, o status ou o método + URL do webhook; API externa com método, URL e variáveis.
  - **Compacto** — só cabeçalho, uma linha de resumo e as saídas (as bolinhas ficam nos dois modos: as ligações não mudam). Cards mais estreitos, para enxergar fluxos grandes; "Organizar automaticamente" usa a altura medida, então funciona nos dois.
- **Cortar ligação**: tesoura no meio da aresta (hover/seleção) ou Delete/Backspace.

## Randomizador

Dados: `{ branches: { id, label, weight, locked? }[] }` — `weight` é o **percentual inteiro (0–100)** do ramo; `locked` marca o ramo fixado no editor (só UI, a engine ignora); a saída do ramo é `sourceHandle = id do ramo`. Mínimo de 2 ramos.

- **Painel**: campo em % por ramo; **Distribuir restante**: digitar um % fixa o ramo (cadeado, clicável para fixar/soltar); o botão (único — substituiu o antigo "Distribuir igualmente") mantém os fixados e divide 100 − soma deles igualmente entre os livres, sobra no último livre; sem nenhum fixado, é 100 ÷ N (3 ramos → 33/33/34). Nenhum botão solta cadeado, só o clique no próprio cadeado (`distributeRemaining` no shared; ex.: 5 ramos, D = 12 e E = 10 fixados → A/B/C = 26). Desabilitado sem ramo livre ou com fixados acima de 100% (aviso no rodapé). Dica fixa abaixo do total. Rodapé `Total: X% / 100%`; diferente de 100 → em vermelho com "A soma dos ramos deve ser igual a 100%". O card no canvas mostra o % de cada ramo e, se a soma não fecha, o total em vermelho.
- **Salvar**: o editor bloqueia (toast + abre o bloco) se algum Randomizador não soma 100. A API repete a regra em `POST /flows` e `PATCH /flows/:id` com definição (`validateDefinition(def, { strict: true })`).
- **Formato antigo** (pesos livres, ex. 1/1): a engine (`pickWeighted`) sorteia proporcionalmente à soma, então continua funcionando sem migração. Ativar pela lista e importar validam sem o modo estrito (só ≥ 2 ramos e algum peso > 0). Ao abrir no editor, `randomizerPercents` (shared) converte para percentual mantendo a proporção (maiores restos) — o fluxo é gravado em % no próximo salvar.

## Condição

Dados: `{ branches: ConditionBranch[] }`. Cada ramo `{ id, label, match: 'all' | 'any', rules }`; a saída do ramo é `sourceHandle = id do ramo`. Ramos avaliados de cima para baixo, **o primeiro verdadeiro vence**; nenhum → `CONDITION_ELSE` (`'no'`, saída **Senão**, sempre presente). Ramo sem regras nunca vence (e não passa na validação).

Regra `ConditionRule`: `operand` + `key` (variável ou campo) + `op` + parâmetros do comparador.

| Operando | Valor | Comparadores |
|---|---|---|
| `var` — variável do fluxo (`key` = nome) | texto | igual, diferente, contém, não contém, começa com, termina com · `=` `≠` `>` `≥` `<` `≤` (número) · vazio, não vazio |
| `contact` — campo da ficha (`key`: name, phone, email, address, note1, note2) | texto | idem |
| `message` — última mensagem **recebida** do contato na conversa | texto | idem |
| `now` — data/hora atual, **no fuso do cliente** | data/hora | dia da semana em lista (`days`, 0 = domingo) · horário entre `from` e `to` (HH:MM; início inclusivo, fim exclusivo; `22:00–06:00` atravessa a meia-noite) |
| `tag` — conversa **ou** contato tem a etiqueta `tagId` | sim/não | `is_true` / `is_false` |
| `business_hours` — **dentro do horário de atendimento**: faixa atual do quadro do número da conversa conta como atendimento ([Horários](horarios.md); "atendimento desativado" = fora); `hours` opcional = horário próprio (formato antigo) | sim/não | `is_true` / `is_false` |
| `schedule_band` — **faixa de horário atual é** `band` (nome da faixa, ou `closed` = Fechado; sem diferenciar maiúsculas/acentos) | sim/não | `is_true` (é) / `is_false` (não é) |

- Texto: compara depois de `trim`, **sem diferenciar maiúsculas/minúsculas e acentos** (`fold`: NFD sem diacríticos + minúsculas). `caseSensitive: true` na regra compara exato.
- Número: aceita vírgula decimal (`10,5`, `1.234,56`) e ponto (`10.5`). Se qualquer lado não for número (inclusive vazio), a regra é **falsa** — também para `≠`.
- `value` aceita `{{variáveis}}` (comparar duas variáveis: `value = "{{outra}}"`).
- **Plugar operando novo** (como foi feito com `schedule_band` na tarefa 2): acrescentar em `ConditionOperand` e `CONDITION_OPERANDS` (shared, com o `kind` — os comparadores do kind passam a valer sozinhos), uma entrada em `OPERANDS` (`conditions.ts`) e, se precisar de banco/config, uma função preguiçosa em `RuleEnv` montada em `FlowEngineService.evaluate`. Os dados externos só são buscados quando alguma regra usa o operando (`once` memoiza por avaliação). Operando desconhecido é avaliado como falso.
- **Compatibilidade**: nó salvo no formato antigo (`kind`/`varName`/`value`/`tagId`/`hours`) é lido por `normalizeCondition` como **um ramo de id `yes`** ("Sim") + Senão `no` — exatamente os handles antigos, então as ligações continuam valendo sem migração. `var_equals`→igual, `var_contains`→contém, `var_filled`→não vazio (`contact.x` vira operando `contact`), `has_tag`→etiqueta, `business_hours`→horário comercial (com `hours` se tinha). Diferença: a comparação de texto agora também ignora acentos. O banco só muda quando o bloco é editado e salvo (o painel grava `branches` e apaga os campos antigos).
- Exportar/importar: `tagId` dentro das regras também vira `tagName` (`portable.ts`, `tagHolders`).

## Manipulador

**Tratar dados** é este mesmo bloco (`variable`, `data.mode = 'transform'`) com outra apresentação: card próprio na paleta, seletor agrupado (Texto / Número / JSON / Data, sem o Básico) e resumo `{{resposta}} → ler caminho no JSON → {{nome}}` no canvas. O seletor de operação do Manipulador também ficou agrupado (Básico / Texto / Número / JSON / Data). Os dois têm **Testar com valores de exemplo**: o painel pede um valor para cada `{{variável}}` usada que não é criada pelas próprias operações e chama `POST /flows/transform-preview` (`flows.manage`, 120/min), que roda o mesmo `applyAssignments` do motor sem gravar nada e devolve as variáveis e os avisos.

Tipo interno continua `variable` (fluxos salvos intactos); só o nome exibido mudou. `assignments: { id, varName, op?, value, from?, format? }[]`, executadas em ordem — cada operação já vê o resultado da anterior. `op` ausente = `set` (formato antigo).

| `op` | Efeito |
|---|---|
| `set` | `varName = interpolate(value)` |
| `add` / `subtract` | número atual (vazio = 0) ± `interpolate(value)`. Aceita vírgula decimal; resultado com ponto e até 6 casas (`0,1 + 0.2 = "0.3"`). Valor fixo que não é número (ou vazio) é **recusado ao salvar** (validação + aviso no painel); com `{{variável}}` só dá para saber na execução — se algum lado não for número, a variável **não muda** e a equipe é avisada (ver abaixo) |
| `append` | concatena `interpolate(value)` ao valor atual |
| `clear` | `""` |
| `copy` | valor de `from` — outra variável ou `contact.<campo>` |
| `now` | data/hora atual no fuso do cliente: `datetime` `05/10/2026 14:30`, `date`, `time` |

**Operação impossível na execução** (somar texto, valor atual não numérico): o fluxo **não para** — o atendimento continua —, mas nunca fica em silêncio. `applyAssignments` devolve `problems` e o motor chama `warnTeam`: grava uma **nota interna** na conversa (autor "robô do fluxo", só a equipe vê, não vai ao WhatsApp nem conta no uso — `ConversationsService.systemNote`) e marca a execução com `error = "aviso — …"`, que aparece na lista de execuções do editor mesmo com status *concluído*.

**Interpolação** (padrão do projeto, `answer.ts → interpolate`): `{{nome_da_variavel}}` e `{{contact.<campo>}}` (name, first_name, last_name, phone, email, address, note1, note2); espaços dentro das chaves são aceitos; chave inexistente vira texto vazio. Filtros e valor padrão (`{{contact.name | first | upper}}`, `{{contact.first_name || 'Cliente'}}`): ver [Variáveis](variaveis.md). Vale em todo texto enviado, nos valores do Manipulador e nos valores das regras da Condição.

## Variáveis: escopo e persistência

- **Escopo = execução do fluxo** (`FlowRun`), não conversa nem global. As variáveis ficam em `FlowRun.vars` (JSON, `Record<string, string>`), começam vazias em `start()` e são gravadas no banco a cada bloco que as altera (Salvar, Menu, Manipulador, webhook, IA, Agendar).
- Valem do ponto em que são definidas até o fim **daquela** execução, inclusive através de esperas (Atraso, Salvar, Menu), porque o run é recarregado do banco a cada passo.
- Iniciar outro fluxo na conversa (manual, gatilho, encerramento) cria um run novo, **com variáveis vazias**; as do run anterior ficam só no histórico de execuções. Exceção: o bloco **Conectar com outro fluxo** passa as variáveis do run de origem para o novo (menos as internas `_…`).
- O nome antigo "Variável global" era enganoso: não há variável global por cliente nem por contato. Dado que precisa sobreviver ao fluxo vai para a **ficha do contato** (bloco Salvar com campo do contato) ou etiqueta.
- Chaves que começam com `_` são internas do motor (`_aiTurns`, `_sched`, `_content`, `_flowHops`) e não vão no webhook nem para o fluxo conectado (exceto `_flowHops`, que é o contador do próprio salto).

## Conteúdo

Dados: `{ items: ContentItem[] }`, enviados **na ordem da lista**. Cada item `{ id, kind, text?, mediaKey?, mediaName?, mimeType?, size?, voice?, delay? }`:

| `kind` | Envio | Observação |
|---|---|---|
| `text` | `text` interpolado | Formatação do WhatsApp (`*negrito*`, `_itálico_`, `~tachado~`) vai como está — o app do contato formata. Texto que fica vazio depois da interpolação não é enviado. |
| `image` / `video` | anexo + `text` como legenda | |
| `document` | anexo + legenda; `mediaName` é o nome que o contato vê (editável no painel) | |
| `template` | template aprovado (só fluxos) — ver [Template](#template) | oficial: sai como template; QR Code: sai o texto dele |
| `audio` | sem legenda. `voice` ausente/`true` = **áudio gravado (PTT)**; `false` = **arquivo** | Fica em `Message.raw.voice` (só quando `false`) e chega ao adapter em `OutboundMessage.media.voice`. |

- **Intervalo**: `delay` (segundos, 0–`CONTENT_MAX_DELAY_SEC` = 300) é a espera **antes** daquele item — **inclusive o primeiro** nos fluxos (o editor mostra o campo na 1ª mensagem; o motor pausa com `_content = "<nó>:0"` antes de enviá-la). Nas mensagens automáticas (boas-vindas/faixa) o primeiro continua saindo na hora. Bloco antigo que tenha `delay` gravado no 1º item (ex.: item reordenado) passa a esperar esse tempo — o valor agora aparece no editor. Mensagem adicionada no editor depois de outra já nasce com **1 s** (pode zerar); itens sem `delay` (blocos antigos) continuam sem intervalo. O motor envia até o próximo item com intervalo, grava `_content = "<nó>:<índice>"` no run, fica `waiting` com `waitUntil` e agenda o job `resume` (mesma fila do Atraso). `resume` vê o `_content` do nó atual e continua no mesmo nó (`advance`) em vez de seguir pela saída; ao terminar o bloco, `_content` é apagado. Mensagem do contato durante o intervalo é ignorada (como no Atraso). Parar o fluxo no meio cancela o resto.
- **Ordem garantida pela fila** (tarefa 3): mensagens da mesma conversa saem uma de cada vez, na ordem em que foram enfileiradas, mesmo com mídia grande e blocos seguidos — ver [Envio](envio.md#ordem-por-conversa). O intervalo do item não é mais necessário para a ordem; continua valendo como espera adicional (aplicada antes de enfileirar, somada ao intervalo mínimo da conversa). O padrão de 1 s nas mensagens novas foi mantido.
- **Upload**: `POST /uploads` (storage do projeto). O editor checa formato e tamanho antes de subir (`contentMediaError`) e mostra o erro no item; a API checa de novo ao salvar (`mimeType`/`size` gravados no item). Arquivo maior que `MEDIA_MAX_MB` (padrão 25) é recusado pelo upload com "maior que o limite de upload do servidor".

| Formato | Tipos | Limite WhatsApp |
|---|---|---|
| Imagem | JPG, PNG, WebP | 5 MB |
| Vídeo | MP4, 3GP | 16 MB |
| Áudio | OGG, MP3, M4A, AAC | 16 MB |
| Documento | PDF, Word, Excel, PowerPoint | 100 MB (na prática, o teto do upload) |

**Suporte por provedor** (avisos no card e no painel via `contentWarnings`, só para os provedores que o cliente usa):

| | Evolution | Meta (Cloud API) |
|---|---|---|
| Texto + formatação | ✅ | ✅ |
| Imagem/vídeo/documento com legenda | ✅ | ✅ (vídeo só H.264 + AAC — aviso fixo no painel) |
| Imagem WebP | ✅ | ❌ recusada → aviso |
| Áudio gravado (PTT) | ✅ `sendWhatsAppAudio` (converte qualquer formato) | Só OGG/Opus aparece como voz; outros chegam como arquivo de áudio → aviso |
| Áudio como arquivo | ✅ vai como documento (`sendMedia` `mediatype: document`) | ⚠️ não existe: chega como áudio para tocar → aviso |

No adapter da Meta, legenda só vai em imagem/vídeo/documento e `filename` só em documento (`metaMediaExtras`) — áudio com `caption` era recusado.

**Compatibilidade**: bloco salvo no formato antigo (`text`/`mediaKey`/`mediaType`/`mediaName`) é lido por `normalizeContent`: só texto → 1 texto; anexo + texto → 1 item com legenda (o mesmo envio de antes); **áudio + texto → áudio e depois o texto** (antes o texto se perdia). O banco só muda quando o bloco é editado e salvo (o painel grava `items` e apaga os campos soltos). Anexo sem `mimeType`/`size` (antigo) não é revalidado.

### Template

Item **Template** do Conteúdo (só nos fluxos; as mensagens automáticas sempre saem dentro da janela,
então não oferecem). Escolhe-se o número oficial em que o template está aprovado
(`templateNumberId`) e o template, com os valores das variáveis — que aceitam `{{variáveis}}` do
fluxo e do contato. Com o intervalo do Conteúdo e o **Atraso inteligente**, dá para programar o
template para mais tarde dentro do fluxo.

Na hora (`FlowEngineService.sendTemplateItem`):

| Conversa enviando por | O que sai |
|---|---|
| número oficial | o template, conferido na Meta **nesse** número (dispensa a janela de 24h; quota de templates) |
| QR Code | o **texto** do template (lido no `templateNumberId`), como mensagem comum, com as regras de qualquer mensagem do robô |

O `templateNumberId` tem de ser um número oficial **do mesmo cliente** (conferido no envio). Na
exportação para outro cliente ele é removido (`_reconfig`: escolher o número de novo); o template
segue pelo nome.

## Conectar com outro fluxo

Dados: `{ flowId }` (`flowName` só no arquivo exportado). Sem saída: o fluxo atual termina ali.

- **Motor** (`connectFlow`): busca o destino **do mesmo tenant**. Se ok: o run atual termina `done` com `error = 'seguiu para o fluxo "X"'` e `start(destino, conversa, undefined, { vars })` cria o run novo do Início, com as variáveis do atual (menos as `_…`). Não há retorno.
- **Destino excluído ou desativado**: não salta. `warnTeam` (log + nota interna + aviso na execução) e `handoff`: se a conversa já tem atendente, **continua com ele** (status *Em atendimento*); sem atendente, vai para a fila "Aguardando".
- **Loop**: `_flowHops` conta saltos seguidos e segue para o run novo. Passou de `MAX_FLOW_HOPS` (5) → mesmo tratamento do destino inválido. O contador **zera quando o contato responde** (`deliverAnswer`): só saltos automáticos contam, então "voltar ao menu principal" (menu → outro fluxo → menu…) não esbarra no limite.
- **Editor**: select com os fluxos do cliente (`useFlows`), marcando "(desativado)" e "(este fluxo — recomeça)"; card mostra o nome do destino, atalho para abrir em nova aba (não perde o que não foi salvo) e faixa vermelha se o destino foi excluído ou está desativado.
- **Excluir fluxo**: a lista chama `GET /flows/:id/references` antes de abrir a confirmação e cita os fluxos que apontam para ele.
- **Exportar/importar**: `flowId` sai (vira `flowName`), card marcado *Reconfigurar*; a validação aceita o card sem destino enquanto marcado. Duplicar no mesmo cliente mantém o destino.


## Desativar

Desativar um fluxo (botão na lista, em massa ou pelo editor) faz duas coisas:

- **não começa mais**: gatilho, faixa de horário, fluxo padrão e o menu "iniciar fluxo" do chat
  deixam de usá-lo (`start` recusa fluxo inativo);
- **encerra quem está dentro** (desde 02/12/2026): todo run rodando, esperando resposta ou pausado
  desse fluxo vira `stopped` com o motivo *"fluxo desativado"*, e a conversa perde a marca de
  fluxo em andamento. Jobs já agendados (Aguardar, tempo limite) não fazem nada, porque só avançam
  run em `waiting`. A resposta traz `stoppedRuns`, e a tela avisa quantas conversas saíram do fluxo.

Antes, desativar só impedia de começar. Quem já estava no menu continuava recebendo "Não entendi…"
do robô. Foi o caso do ID Vida Urbana em 02/12/2026: 8 runs, um deles parado desde 12/11
(`FlowEngineService.stopRunsOfFlows`, chamado por `FlowsService.update` e `setActiveBatch`).

## Pausar o robô na conversa

Tarefa 1.5, refeita: o fluxo **congela** em vez de ser interrompido. O atendente desliga a automação **só na conversa aberta**; os outros contatos seguem com o robô normal.

**Tela** (`MenuPausa` em `components/chat/ComposerBar.tsx`, só com a feature `flows`): ícone ⏸ na barra de atalhos do campo de mensagem, junto dos demais. Âmbar quando pausado. O clique abre um menu:

| Situação | Opções |
|---|---|
| Fluxo rodando/esperando | **Pausar fluxo** · **Cancelar fluxo** |
| Pausado com fluxo congelado | **Continuar de onde parou** · **Cancelar fluxo** |
| Pausado sem fluxo | **Retomar fluxos nesta conversa** |
| Sem fluxo, sem pausa | **Pausar fluxos nesta conversa** (impede gatilhos e automáticas aqui) |

A pausa pelo menu é **até continuar** (`minutes: null`); a API ainda aceita 30/60/240. Selo "Fluxo pausado" no cabeçalho do chat e aviso na aba Fluxos do painel direito. Substituiu a antiga `BotPauseBar` (abaixo do campo) e o ⏸ "Parar e assumir".

**Dados**: `Conversation.botPausedAt/botPausedById/botPausedUntil` (pausa da automação, `botPaused(conv)` em `conversations/bot-pause.ts`) + `FlowRun.status = 'paused'` com **`pausedFrom`** (`running`/`waiting`), o status para onde o run volta.

**API**:
- `POST /conversations/:id/bot/pause` `{ minutes }` → grava a pausa e **congela** o run ativo (`freezeRun`: `paused` + `pausedFrom`).
- `POST /conversations/:id/bot/resume` → limpa a pausa e **descongela** (`thawRun`).
- `POST /conversations/:id/flow/cancel` → encerra o run (pausado ou não, `stopped` "cancelado pelo atendente") e limpa a pausa.
- `GET /conversations/:id/flow` devolve também o run `paused` (com `pausedFrom`).
- `POST /conversations/:id/flow/stop` continua existindo (para o run sem mexer na pausa) e também encerra run pausado.

**Continuar de onde parou** (`thawRun` + `planejarRetomada` em `flows/flow-pause.ts`):
- estava **rodando** (pausaram no meio do avanço) → volta a `running` e avança do mesmo nó;
- esperando **resposta do contato** sem prazo → volta a `waiting`; a próxima mensagem segue o fluxo (mensagens recebidas durante a pausa não são entregues ao fluxo);
- esperando **com prazo** (Aguardar, intervalo do Conteúdo, tempo limite do Salvar/Menu) → volta a `waiting` e **reagenda** o job (`resume` com `until`, ou `reply-timeout`) para o tempo que faltava — ou para já, se venceu durante a pausa. O job `resume` com `until` só age se o run ainda espera com aquele `waitUntil`, para não adiantar outra espera.

**Enquanto pausado** (`FlowEngineService`):
- `onInbound`: mensagem não inicia fluxo (gatilho, padrão), não entrega resposta a run e não manda boas-vindas. **A mensagem da faixa de horário (ex.: Fechado) continua saindo**, uma vez por período; fluxo de faixa não inicia. Ver [Horários](horarios.md#comportamento-ao-receber-mensagem). A resposta "1/2" a lembrete de agendamento continua funcionando — não é fluxo.
- Jobs do motor (`resume`, `replyTimeout`) com a conversa pausada **não fazem nada** (o run fica como está; continuar reagenda). Passo de `advance` que encontra a conversa pausada congela o run ali (`pausedFrom = running`). `jobBlocked` agora só encerra o run se a conversa estiver **encerrada**.
- `start` recusa (400). **Disparo manual** (`POST /flows/:id/start`): 409 `bot_paused`; a tela pede confirmação e, confirmado, reenvia com `resumeBot: true` — retoma (descongela o anterior) e o novo fluxo **substitui** o congelado.

**Fim da pausa**:
- Automático (`botPausedUntil`): job `unpause` (`jobId = unpause-<conversa>-<pausedAt ms>`), só vale para a pausa que o agendou; também **descongela** o run. Se o job atrasar, a primeira mensagem do contato depois do horário limpa a pausa e descongela (`onInbound`).
- Encerrar o atendimento (`setStatus`, `setStatusSystem`, encerrar em massa) limpa a pausa e **encerra o run congelado** (`stopped`, "conversa encerrada"), para ele não ficar pendurado esperando um "continuar".

**Histórico** (`conversation_events`): `bot_paused` (ator = quem pausou; `reason` = duração) e `bot_resumed` (ator = quem continuou/cancelou; nulo = automático, com `reason` "fim do tempo de pausa" ou "atendimento encerrado").

## Menu

Tarefa 1.7. Dados: `{ text, options: {id,label}[], invalidText?, maxRetries, timeoutMinutes?, timeoutUnit? }`.

- **Opções numeradas**, uma saída por opção (`sourceHandle` = id da opção). Meta: botões/lista; Evolution: texto numerado (`sendMenu`).
- **Resposta aceita** (`answer.ts → choose`): toque no botão (id), **número** (`2`, `2.`, `2)`, com espaços) ou **texto da opção** sem diferenciar maiúsculas, acentos e espaços extras (`Promoção` = `promocao`); por último, texto contido no título (3+ letras). A escolha vai para `{{menu_<id>}}` (título da opção).
- **Resposta inválida**: envia `invalidText` (padrão "Opção inválida. Responda com o número da opção.") **com as opções de novo** e conta tentativa. Passou de `maxRetries` → saída **Tentativas esgotadas** (`fallback`, mesmo id de antes: fluxos salvos continuam ligados); sem ela ligada → entrega para humano.
- **Tempo limite**: o mesmo do Salvar — ver abaixo. Saída **Não respondeu** (`timeout`).

**Salvar e Menu se comportam igual** nas saídas de exceção (decisão da tarefa 1.7):

| Situação | Saída ligada | Saída não ligada |
|---|---|---|
| Tentativas esgotadas (`maxRetries` respostas inválidas) | **Tentativas esgotadas** (`fallback`) | entrega para humano (volta para a fila "Aguardando", sem atendente) |
| Tempo limite vencido | **Não respondeu** (`timeout`) | o fluxo **termina** (`done`), sem passar para humano |

No Salvar a resposta inválida é a que não passa na validação (e-mail/telefone/número) ou vazia; a mensagem é `invalidText` (padrão "Não entendi. Pode repetir?").

## Tempo limite de resposta (Salvar e Menu)

Tarefa 1.7. A tarefa 1.6 (Salvar) ainda não tinha sido feita; o mecanismo foi criado aqui, genérico, e vale para os dois blocos.

- **Dados**: `timeoutMinutes` (total; 0/ausente = espera indefinidamente, como antes) + `timeoutUnit` (só exibição) + `timeoutBusinessHours` (tarefa 2: conta só dentro do horário de atendimento do quadro do número — `SchedulesService.addOpenMinutes`; atendimento desativado = tempo corrido). Validação: 0 a 30 dias.
- **Job**: ao esperar (`awaitReply`), o run fica `waiting` com `waitUntil = agora + tempo` e é agendado `reply-timeout` `{ runId, nodeId, until }` (`jobId = timeout-<run>-<nó>-<until ms>`). **Cada nova tentativa** (resposta inválida) recomeça a contagem: novo `waitUntil`, novo job; o antigo vira inofensivo.
- **Ao vencer** (`replyTimeout`): só age se o run ainda está `waiting` no mesmo nó com o mesmo `waitUntil`. `jobBlocked`: robô pausado ou conversa encerrada → run `stopped` (motivo "robô pausado na conversa" / "conversa encerrada"). Senão segue pela saída **Não respondeu**; **sem ela ligada, o fluxo termina** (`done`, "contato não respondeu no tempo limite") — não cai na saída de resposta nem entrega para humano.
- **Disputa** (contato responde no mesmo instante em que vence): os dois lados tiram o run de `waiting` com `updateMany` condicional (`status = waiting` + nó [+ `waitUntil`]). Quem conseguir segue; o outro não faz nada. Resposta que perde a disputa é só uma mensagem normal na conversa.
- **Parar / pausar / substituir** o run no meio: o job encontra o run fora de `waiting` e não faz nada.
- Tela: card mostra a linha **Não respondeu em X** só com tempo limite. O Salvar mostra **Respondeu** (a saída padrão, mesmo handle de sempre) e **Tentativas esgotadas**. A faixa do chat mostra "aguardando até HH:MM".

## Ação

Ações disponíveis (`ActionNode.kind`):

| Ação na tela | Dado | Efeito |
|---|---|---|
| Aplicar / Remover etiqueta | `add_tag` / `remove_tag` + `tagId` + `scope` | Na conversa (padrão) ou 📌 no contato. Etiqueta apagada depois de montar o fluxo: o nó é pulado, o fluxo segue e a equipe recebe nota (`warnTeam`) — antes a execução falhava ali |
| Atribuir a atendente | `assign` + `agentId` | Atribui e põe *Em atendimento*; o fluxo continua |
| Mudar status | `set_status` + `waiting`/`in_progress` | `setStatusSystem` |
| **Encerrar conversa** | `set_status` + `closed` (+ `outcome?`, `closeReasonId?`, `saleValue?`, `surveyId?`, `ignoreInReports?`) | Encerra e limpa a pausa; **não** dispara fluxo de encerramento. `surveyId` (`default` = a padrão da empresa, ou o id) envia a **pesquisa de satisfação** depois de encerrar, pelo mesmo `sendOnClose` do painel; não saiu = aviso à equipe ([Pesquisa](pesquisa-de-satisfacao.md#disparo-pelo-fluxo)). Exportado para outro cliente, o id vira `default`. Sem `outcome` = sem resultado (`setStatusSystem`, ator nulo, fora de vendas/ranking — como antes). **Sem resultado e fora dos relatórios** (`ignoreInReports: true`, sem `outcome`): o mesmo `setStatusSystem`, mas o evento `closed` sai com `ignoreInReports` — o atendimento some de todos os relatórios (início, TMR, encerramentos, conversão, ranking), como o encerramento interno. Para fluxos que só encerram (spam, engano, recado). No canvas aparece "· fora dos relatórios". Com `outcome` o campo é ignorado. **Dentro do fluxo de encerramento** (`startOnClose`: a conversa foi reaberta sem evento só para o fluxo falar — último evento de status ainda é `closed`): só fecha de novo (`fecharDeNovo`), **sem** outro evento `closed` e sem tocar em `lastClose*` — o atendimento já foi contado com o desfecho de quem encerrou. Até 16/11/2026 isso duplicava o atendimento nos relatórios (2.735 em 7 dias) e apagava resultado e motivo. Com `outcome` `won`/`lost` = `ConversationsService.closeByFlow`: conta nos relatórios, ranking e metas **em nome do dono da conversa** (evento com `actorId` = dono e `viaFlow` = nome do fluxo; venda em `sales` com `userId` = dono); sem dono, ator nulo (só no total da empresa). `saleValue` aceita `{{variáveis}}` e é lido por `parseMoneyText` ("R$ 1.234,56", "1234.56"); inválido = venda sem valor + aviso à equipe. Motivo inválido/faltando (quando a empresa exige) ou que exige tag sem tag: encerra assim mesmo e avisa a equipe (`warnTeam`) — o robô não tem a quem perguntar. Tags: use **Aplicar etiqueta** antes do bloco (entram no `tagSnapshot` do encerramento). Depois disso, jobs do fluxo (Atraso, tempo limite) param por `jobBlocked` |
| Transferir para atendente humano | `handoff` + `agentId?` | Fila "Aguardando" ou atendente escolhido; **termina o fluxo** (sem saída) |
| Abrir ticket | `create_ticket` + `ticketTypeId`, `ticketTitle`, `ticketDescription`, `ticketFields`, `departmentId`, `ticketPriority`, `agentId` (responsável), `ticketDueDays`, `ticketVar` | Abre ticket ligado à conversa; número em `{{ticket}}`. Nunca para o fluxo: falha ou campo faltando → `warnTeam`. Ver [Tickets › Pelo fluxo](tickets.md#pelo-fluxo) |
| Definir departamento | `set_department` + `departmentId` (ou `DEPARTMENT_NONE` = tirar) | Só troca o departamento (tarefa 5); dono/status intactos, o fluxo segue. Inexistente/desativado → `warnTeam`. Ver [Departamentos](departamentos.md#fluxos) |
| Chamar webhook | `webhook` | Ver abaixo |
| Definir variável (legado) | `set_var` | Só aparece em fluxos antigos; use o Manipulador |

**Webhook** (`webhook.ts → callWebhook`, `FlowEngineService.webhook`):
- `method`: GET, POST (padrão), PUT, PATCH, DELETE. GET/DELETE vão sem corpo.
- `url`: aceita `{{variáveis}}` (valores com `encodeURIComponent`). Proteção SSRF de sempre (só http/https, portas 80/443, sem IP interno após DNS, sem seguir redirecionamento).
- `headers: {id,key,value}[]`: valor aceita `{{variáveis}}`. Ignorados: nome inválido e `Host`, `Content-Length`, `Connection`, `Transfer-Encoding`, `Proxy-*` e afins. Quebras de linha no valor viram espaço.
- `body`: texto com `{{variáveis}}`. Se o `Content-Type` (header; padrão `application/json`) for JSON, cada valor entra com **escape de JSON** (`jsonEscape`) — aspas/quebras no nome do contato não quebram o corpo. **Vazio = formato antigo**: `{ event: 'flow.webhook', flowId, conversationId, contact, vars }` (sem as `_…`).
- `timeoutSec`: 1–30 (padrão 8).
- `responseVar`: guarda o corpo da resposta (até 2.000 caracteres); vazio em erro.
- **Saídas**: normal (Sucesso — mesmo handle de antes) e **Erro** (`error`): rede/DNS, tempo esgotado, endereço interno, status ≠ 2xx (inclui 3xx). Sem *Erro* ligada, segue pela normal — comportamento antigo.

## API externa

Bloco próprio (`type: 'http'`, `HttpNode` em `shared/flows.ts`), na paleta em *Lógica e Decisão*.
Serve para buscar dados de outro sistema no meio do fluxo — status do pedido, cadastro pelo CPF,
saldo — e usar o resultado nas mensagens e condições seguintes.

- **Requisição**: método (padrão GET), URL, headers e corpo aceitam `{{variáveis}}` (na URL com
  `encodeURIComponent`; no corpo JSON com escape de JSON). Sem `Accept` informado, vai
  `application/json`. Tempo limite de 1 a 30 s (padrão 8).
- **Mesma proteção do webhook** (`webhook.ts → callWebhook`): só http/https público (sem IP
  interno depois do DNS), portas 80/443, **sem seguir redirecionamento**, headers proibidos
  descartados. A resposta é lida até **512 KB** (`HTTP_MAX_RESPONSE_BYTES`, por stream: o resto
  é cancelado sem ler).
- **Campos → variáveis** (`mappings: {id, path, varName}[]`, até 30): `path` simples no JSON —
  `cliente.nome`, `itens[0].preco`, `itens.0.preco`, `$.total`, `["chave com espaço"]`
  (`shared/json-path.ts`: `readJsonPath`, só chaves próprias, nada de `__proto__`). Texto,
  número e sim/não entram como estão; objeto/lista vira JSON; cada valor até 2.000 caracteres
  (`HTTP_VAR_MAX`). Caminho que não veio = variável vazia (não é erro).
- `statusVar` = status HTTP (`0` = não respondeu); `responseVar` = corpo inteiro (até 2.000).
- **Saídas**: Sucesso (2xx) e **Erro** (`WEBHOOK_ERROR_HANDLE`): fora do ar, tempo esgotado,
  endereço interno, status fora de 2xx, ou resposta que não é JSON quando há campos a ler. No erro
  as variáveis mapeadas ficam **vazias** (nunca sobra valor de uma chamada anterior). Sem a saída
  Erro ligada, segue pela Sucesso — teste `{{api_status}}` numa Condição se precisar.
- **Testar** (editor): `POST /flows/test-http` (`flows.manage`, 20/min) faz a chamada de verdade
  pelo servidor com um contato de teste (telefone impossível, DDD 00) e valores de exemplo para as
  variáveis do fluxo usadas na requisição; devolve status, começo do corpo, os caminhos do JSON
  (`listJsonPaths`, com prévia) e o que cada campo leria. Clicar em **+ usar** num caminho cria o
  mapeamento com nome sugerido (`suggestVarName`). Não grava nada.
- Código: `http-request.ts → runHttpRequest` (puro em relação ao run: o motor grava as variáveis,
  o teste usa a mesma função). Validação ao salvar em `flow-validation.ts → httpErrors`.
- **Exportação**: URL e headers sensíveis saem como no webhook (`scrubFlowDefinition`); na
  importação o card vem marcado "revisar configuração".

## Atraso antes da 1ª mensagem (Início)

Bloco **Início** → seletor "Atraso antes da 1ª mensagem": Na hora (padrão), 3, 5, 10, 15, 30 s, 1, 2, 5 ou 10 min (`START_DELAY_OPTIONS`; dado `start.data.delaySec`, teto `START_MAX_DELAY_SEC` = 600 s). O card mostra "Começa aqui · espera …".

- Motor: ao passar pelo Início com atraso, o run fica `waiting` com `waitUntil` e um job `resume` (o mesmo do Atraso inteligente); a retomada segue para o bloco ligado ao Início. Pausa do robô reagenda (`porTempo` inclui `start`); conversa encerrada ou robô pausado no vencimento seguem as regras do `resume`.
- Vale para qualquer gatilho e também quando outro fluxo conecta a este (o run novo passa pelo Início).
- Mensagem do contato durante a espera é ignorada, como no Atraso inteligente. Fluxo antigo (sem `delaySec`) não muda.

## Atraso inteligente

Dados: `{ mode?, minutes, seconds?, unit?, businessHours? }`.

- `mode` ausente/`duration`: espera `minutes` (total; `unit` só exibição). Com `unit: 'seconds'` o total é `seconds` (unidade **segundos** no editor) e `minutes` continua gravado arredondado para cima, para compatibilidade com versões que só leem `minutes`. Cálculo: `waitDurationMs` (`packages/shared/src/flows.ts`). Com `businessHours`, se o prazo cair fora do horário de atendimento, empurra para a próxima abertura.
- `mode: 'next_open'`: **até o próximo horário de atendimento** — segue na hora se já estiver aberto (ou com o atendimento desativado, ou se o quadro não abrir em 14 dias).
- O horário é o **quadro de horários do número da conversa** (ou o padrão do cliente), faixas que contam como atendimento: `SchedulesService.nextOpen` ([Horários](horarios.md#integração-com-fluxos)).
- Job persistente `resume` na fila `flows` (BullMQ/Redis, sobrevive a reinício da API). Ao vencer, `jobBlocked`: robô pausado ou conversa encerrada → run `stopped`. Mensagem do contato durante a espera é ignorada.

## Exportação, importação e cópia

Tarefa 1.7. Tudo passa pelo módulo único `packages/shared/src/portable.ts` (puro, sem Prisma).

- **Arquivo individual**: `{ atendo: 'flow', version: 1, name, description?, showOnClosing?, trigger, definition }` (`showOnClosing` só sai quando `true`; ver [Fluxos de encerramento](10-fluxos-de-automacao.md#fluxos-de-encerramento)). **Lote**: `{ atendo: 'flow-bundle', version: 1, items: [<individual>…] }` (até 100).
- **Listagem** (`/fluxos`): checkbox por fluxo + "selecionar todos" → **Ativar**, **Desativar** (`POST /flows/active`; ativar valida cada desenho, os inválidos ficam como estavam e aparecem com o motivo), **Duplicar** (`POST /flows/duplicate`), **Exportar selecionados** (`POST /flows/export`, um arquivo `.fluxos.json`). Importar aceita individual ou lote.
- **Não sai do cliente** (`scrubFlowDefinition`, com aviso e marca `_reconfig` no card): etiqueta vira nome; atendente(s), departamento, motivo do "Encerrar conversa" (`closeReasonId`; o resultado viaja), serviço/profissional, anexos (chave com o tenant), destino do Conectar (fica o nome), URL do webhook, **headers sensíveis do webhook** (`isSensitiveHeader`: `Authorization`, `X-Api-Key` e qualquer nome com `token` ou `secret`, removidos inteiros — os demais headers viajam com valor), números do gatilho.
- **Corpo do webhook** viaja (é conteúdo). Se algum webhook do arquivo tiver corpo (`hasWebhookBody`), a listagem mostra antes de baixar: *"Este arquivo contém o corpo de webhooks. Verifique se não há tokens ou senhas."* — baixa só se confirmar.
- **Importação** (`flowFromPortable`): todo bloco de webhook ganha a marca **Reconfigurar: revisar configuração** (`WEBHOOK_REVIEW_FLAG`; some ao editar o bloco); etiquetas criadas se faltarem (sem correspondência → sai do bloco com `_reconfig`), **ids novos para todos os nós e ligações** (`renewFlowIds`, reescreve `{{menu_<id>}}`), nome repetido → " (cópia)" (`uniqueName`), nasce desativado, tudo ou nada.
- **Copiar/colar cards** (Ctrl+C/V): a área de transferência guarda também o `tenantId` e os nomes de etiquetas/fluxos de origem. Colando na **mesma empresa**, cópia literal (ids novos, ligações internas preservadas, as que saem da seleção descartadas). Colando em **outra empresa** (super admin entrando como clientes diferentes no mesmo navegador), passa por `scrubFlowDefinition` + `restoreFlowDefinition` com as etiquetas do destino — mesmas regras da importação, avisos na tela.
- **Copiar para outra empresa** (ação na listagem): **não implementado** — o sistema não tem usuário com acesso a mais de uma empresa (`User.tenantId` único; só o super admin entra como cliente). Caminho atual: exportar e importar. Se surgir multiempresa, a ação é `flowToPortable` na origem + `flowFromPortable` no destino, no servidor.
- **Respostas Rápidas**: `quick-replies/portable.ts` já usa `parsePortableFile`/`toBundle`/`copyName` daqui; a tarefa delas acrescenta só a limpeza própria do item.

### Painéis responsivos do editor

API externa usa seções recolhíveis (Requisição aberta inicialmente, Headers, Corpo, Resposta/Mapeamentos e Teste). Headers e mapeamentos quebram em linhas conforme a largura disponível; URL e corpo crescem verticalmente. O JSON do teste tem rolagem própria limitada em altura. Condição, Manipulador e seletor de variáveis respeitam a largura do painel.

### API externa → ficha do contato

Cada mapeamento permite **Salvar também em** um campo fixo ou livre já existente na empresa, usando o mesmo seletor e gravação do bloco Salvar. O padrão é **Só no fluxo**. Valores persistidos são texto limitado a 1.000 caracteres (listas/objetos em JSON), visíveis na ficha no chat e em `{{contact.<chave>}}` nos próximos fluxos. Falha HTTP ou caminho ausente preserva a ficha. Não cria variável global. A API valida os destinos no tenant autenticado ao salvar, importar e ativar.

### Transformações do Manipulador

Operações em ordem, com origem e parâmetros que aceitam `{{variáveis}}`:
- Texto: maiúsculas, minúsculas, aparar espaços, substituir texto (todas as ocorrências) ou regex simples, extrair primeiro grupo e cortar por início (zero) e tamanho.
- Número: converter `1.234,56`/`1234.56`, arredondar de 0 a 10 casas, formatar BRL e calcular expressão com números, variáveis, `+ - * /` e parênteses. Parser próprio, sem `eval`/`Function`, até 1.000 caracteres e 32 níveis; variável entra como número, nunca como código.
- JSON: ler caminho `a.b[0].c` e contar itens de lista. Caminho ausente retorna vazio; objetos/listas retornam JSON.
- Data: formatar DD/MM/AAAA, somar/subtrair dias (retorno AAAA-MM-DD), diferença em dias (origem menos segunda data). Aceita DD/MM/AAAA, AAAA-MM-DD ou ISO com fuso explícito; timestamps viram dia civil no fuso do cliente, inclusive nas transições de horário de verão.

Regex limitada a 200 caracteres e texto a 2.000, sem alternativas, lookaround, referências, repetição de grupos ou quantificadores em chaves; no máximo um quantificador simples. Substituição é literal. Erros nas novas operações deixam o destino vazio, registram aviso como as operações atuais e continuam o fluxo. Somar/subtrair legados preservam o comportamento anterior. Condição compara igualdade/desigualdade numericamente quando ambos os lados são números; comparadores de ordem já eram numéricos. Todos os destinos aparecem no seletor de variáveis.

## Distribuidor: só quem está online

Opção do bloco (`DistributorNode.data.onlyOnline`). Ligada, só concorre quem está **com o painel aberto e dentro do turno** agora; os outros filtros (atendentes marcados, número, departamento) continuam valendo. Bloco novo já nasce ligado; blocos antigos (campo ausente) continuam distribuindo para todos.

- **Presença**: ZSET no Redis `presence:available:<tenantId>`, membro `userId|socketId`, score = validade. O gateway grava ao entrar na sala do cliente, renova a cada 30 s e apaga ao desconectar ou no fim do turno; socket que morre sem avisar expira em 90 s. Fica no Redis porque o fluxo roda no **worker**, que não tem servidor Socket.IO (`ConversationsGateway.availableUserIds`).
- "No turno" vem de graça: sessão travada (fora da escala) não entra na sala do cliente, então nunca fica disponível. O dono "entrando como" o cliente não conta.
- **Ninguém online** → saída **Ninguém disponível** (ex.: mandar mensagem "já já alguém te atende" e um Distribuidor em modo Fila). Sem nada ligado nela, o fluxo termina e a conversa continua em **Aguardando**, sem atendente.

**Fluxo sugerido** — distribuir para quem está online e, sem ninguém, deixar na fila:
`Início → Conteúdo (saudação) → Distribuidor (Rodízio, só online)` → **Distribuído**: Conteúdo "Um atendente já vai falar com você" → Fim · **Ninguém disponível**: Conteúdo "Em instantes alguém te atende" → Distribuidor (Fila) → Fim.


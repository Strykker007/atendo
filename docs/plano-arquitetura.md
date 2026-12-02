# Plano de arquitetura (a partir de 01/12/2026)

Saída da auditoria de 01/12/2026 (docs/escalabilidade.md#auditoria-de-tabelas-01122026). O sistema
escala na infraestrutura (API e worker separados, filas, adapters de provider, ledger único), mas a
manutenção está concentrada em poucos arquivos grandes, com regra de tenant repetida à mão e módulos
em ciclo. Este plano corrige isso **sem parar o produto**: cada fase sai em commits pequenos, cada um
com comportamento idêntico ao anterior (refatoração), typecheck e testes verdes.

## Regras da refatoração

- **Sem mudança de comportamento** no mesmo commit de refatoração. Bug achado no caminho vira commit à parte.
- Um módulo por vez; nada de "big bang". A branch `develop` continua publicável a cada commit.
- Toda extração ganha teste quando a regra é pura (como `queue-rules`, `combineModes`).
- Migrations seguem o CLAUDE.md: aditivas; destrutivas só em duas etapas.

## Fase 0 — Rede de segurança

| Item | Por quê |
|---|---|
| `pnpm lint` no CI (hoje só typecheck, test e build) | regra que não roda no CI não é regra |
| ESLint `max-lines` (aviso em 600, erro em arquivos novos acima de 800) | impede o próximo arquivo de 2.600 linhas |
| Checagem de ciclos entre módulos (`madge --circular` no CI, com a lista atual como linha de base) | os ciclos só podem diminuir |
| Vitest no `apps/web` para regras puras (filtros da lista, `isFreeChat`, montagem de query) | hoje o front tem zero testes |

### Linha de base (01/12/2026)

- API: 0 erros de lint, 122 avisos (120 `any`, quase todos lendo payload nos adapters; 2 `max-lines`).
- Web: 0 erros, ~190 avisos.
- 8 ciclos de import (`pnpm cycles`), 13 `forwardRef`.
- 1.279 testes na API, 0 no web.

## Fase 1 — Isolamento de tenant

Hoje 46 de 63 controllers usam `this.prisma` direto e cada consulta repete `tenantId` à mão; uma
consulta esquecida vaza dado entre clientes.

- `TenantPrisma` (extensão do Prisma Client) que recebe o `AuthUser` e injeta `tenantId` em
  `where`/`data` dos modelos com `tenantId`. Consulta cross-tenant (dono do sistema, jobs) usa o
  client cru, explícito e revisado.
- Controllers passam a chamar services; o controller só valida DTO, permissão e devolve.
- Ordem: módulos com mais rotas de escrita primeiro (conversations, contacts, numbers, tickets,
  budgets, reports, tenants).

## Fase 2 — Quebrar os arquivos grandes

| Arquivo | Linhas | Divide em |
|---|---|---|
| `conversations/conversations.service.ts` | 2.658 | `ConversationQueryService` (lista, contadores, busca), `ConversationSendService` (envio, mídia, template), `ConversationStatusService` (assumir, transferir, encerrar, reabrir), `ConversationPresenter` |
| `apps/web/.../chat/ChatPane.tsx` | 2.018 | cabeçalho, linha do tempo, composer, modais, hooks próprios |
| `flows/flow-engine.service.ts` | 1.417 | motor (estado do run) + um executor por tipo de nó |
| `conversations/inbound.service.ts` | 1.080 | entrada ao vivo, resposta pelo celular, recuperação de histórico, ligações, eventos de grupo |
| `reports/reports.module.ts` | 1.033 | controller, service, construtores de SQL (com teste) |
| `budgets`, `tenants`, `internal-chat` (`*.module.ts` com tudo junto) | 560–760 | controller + service + module em arquivos separados |

### Mapa do módulo de conversas (depois da Fase 2)

| Service | Responsabilidade |
|---|---|
| `ConversationsService` | núcleo: canal/número da conversa, envio (painel, sistema, campanha), contato frio, encaminhar, reenviar, template |
| `ConversationStartService` | nova conversa pelo painel (orquestra os outros) |
| `ConversationAssignmentService` | assumir, tomar, fila, transferir, devolver, redistribuir, departamento |
| `ConversationLifecycleService` | status (encerrar/reabrir), encerrar em massa e pelo fluxo, pausa do robô |
| `ConversationQueryService` | lista/abas/busca, contadores, mensagens, histórico, lida/não lida |
| `ConversationTagsService` | tags da conversa e do contato |
| `ConversationNotesService` | notas internas |
| `MessageActionsService` | reagir, apagar, editar, mídia, limpar histórico, excluir conversa |
| `MessagePresenter` | linha do banco → payload do navegador |
| `conversation-events.ts` / `conversation-viewer.ts` / `conversation-selects.ts` | registro de evento, quem pede, seletores e regra de conversa livre |

Testes montam os services por dependência nomeada (`test/helpers/`), para a ordem do construtor não importar.

## Fase 3 — Ciclos entre módulos

Feita — ver Andamento. Camadas resultantes: `WhatsAppCoreModule` ← conversas ← (fluxos, agenda, tickets, agendadas, campanhas) ← `WhatsAppModule` (processadores e webhooks). Módulo de baixo não importa o de cima; quando precisa avisar, expõe um gancho (`ConversationHooks`).

## Fase 4 — Regras explícitas no modelo

Feita de outro jeito — ver Andamento: regra derivada com fonte única no shared, sem coluna nova.

## Fase 5 — Dados

- Limpar `jpegThumbnail` das mensagens antigas (lotes + `pg_repack`, com backup).
- Política para `messages`: partição por mês ou arquivamento a frio (projeção de ~25 mi/mês com 1000 clientes).
- Vídeos do site (33 MB no git) para o R2.

## Andamento

| Fase | Estado |
|---|---|
| 0 | **feita (01/12)**: lint no CI (API ganhou ESLint de verdade — o script existia sem o pacote), `max-lines` (aviso), `pnpm cycles` (API e web, rodando de dentro de cada pacote para resolver os aliases `@/`), testes isolados do `.env` local e 4 testes desatualizados corrigidos. Vitest no web (`pnpm --filter @atendo/web test`, regras puras da tela). `max-lines` virou **erro** (nenhum arquivo passa de 800 linhas de código) |
| 1 | **estrutura feita (01/12)**: nenhum controller acessa o banco (fora o health check) — eram **555 chamadas em 38 arquivos**. Regra de lint `no-restricted-syntax` em `*.controller.ts` impede voltar (pegou 2 casos que a contagem por texto deixava passar: o Prisma passado como argumento). Padrões: service de domínio (`XService`) e, onde o controller orquestrava autorização + domínio, *application service* (`NumbersAdminService`, `SchedulingAdminService`, `CompaniesAdminService`, `CompaniesSystemAdminService`, `ConversationCommandsService`). DTOs em `*.dto.ts`. **Isolamento de tenant auditado (01/12)**: `node scripts/audit-tenant-routes.cjs` segue cada rota com id na URL até o service. Das 275 rotas/parâmetros, as que tocam dado de cliente filtram por `tenantId` direto ou por auxiliar (`findOrThrow`, `chatOf`, `one`, `own`, `load`→`visible`, `manageable`, `pending`…), conferidos um a um; as que o script marca sem tenant são do dono do sistema (planos, fechamento, parceiros, donos, suporte, modelos, avisos — dado global) ou públicas com outra trava (orçamento/mídia por hash, QR do Pix com assinatura por cobrança, status de cobrança conferindo o cliente no Asaas). **Nenhum vazamento encontrado.** As 371 consultas por `id` sem `tenantId` são internas (worker/fluxo, id vindo do banco). Row Level Security no Postgres segue recomendado como rede de proteção extra — aguarda aval |
| 2 | **feita (01/12)**: nenhum arquivo do projeto passa de 800 linhas de código (lint com erro). Principais: `conversations.service` 2.658 → 839 (+8 services), `inbound.service` 1.087 → 330 (+4), `flow-engine` 1.417 → 852 (+saída, passos, automáticas, jobs), `reports.module` → controller/service/diário, 30 `*.module.ts` separados. Web: `ChatPane` 2.018 → 986 (hooks `useInternalNoteDraft`, `useConversationTicketsState`, `useJumpToMessage`, `useComposerAttachment`; componentes `ChatHeader`, `ChatPaneDialogs`, `MessageBubble`, `TimelineMarkers`), fechamento 1.240 → 200, chat interno 936 → 330, clientes 788 → 422, editor de modelos 774 → 124 |
| 3 | **feita (01/12)**: ciclos de import 8 → **0** na API e 1 → 0 no web; `forwardRef` 13 → **0**. Como: `answer.ts` (interpolação) para `common/`; rotas de pausar/retomar robô para o módulo de fluxos (mesmos guards, inclusive `ConversationScopeGuard`); fluxo de encerramento por gancho (`ConversationHooks`, o módulo de fluxos se inscreve); `HistorySyncService` para o módulo de conversas; `WhatsAppCoreModule` (adapters, `NumbersService`, `SendPacer`) separado dos processadores — conversas, fluxos, agenda, agendadas, campanhas, custos e ciclo de vida do cliente importam só o núcleo. Linha de base 0 no CI: qualquer ciclo novo falha |
| 4 | **feita (01/12), com decisão revista**: em vez de uma coluna `conversations.mode`, a regra ficou **derivada e com fonte única** — `conversationModeOf`/`isFreeConversation` em `packages/shared/src/conversation-mode.ts`, usada pela API (`ehLivre`, reaplicar modo) e pelo painel (`isFreeChat`). O filtro do banco `LIVRE` tem teste de equivalência com a função em todas as combinações (`test/conversation-mode.test.ts`). Motivo: uma coluna teria de ser mantida em cada caminho que muda status ou dono (~15: entrada, assumir, transferir, encerrar, reabrir…) e um esquecido deixaria conversa "livre" com dono — risco maior que o benefício. Sem migration |
| 5 | parcial: miniatura não é mais gravada; índice sem uso removido |

## Como cada fatia é validada

Typecheck, lint (só erros), testes, `pnpm cycles` e — quando muda injeção de dependência — subir API
e worker contra banco descartável (`atendo_di_check`, Redis db 9, sem Evolution) e comparar o mapa de
rotas (516) com o anterior. Nenhuma fatia muda comportamento; qualquer rota a mais ou a menos é erro.

## Como validar a refatoração (branch `refactor/arquitetura`)

A refatoração não muda comportamento: o que se valida é que **tudo continua igual**. Já conferido em
cada commit: typecheck (API e web), lint sem erro, testes (API 1.298, web 4), zero ciclos de import,
API e worker subindo com o mesmo mapa de rotas (517).

Em 01/12/2026, depois de juntar a v1.28.0 (`develop`) na branch, mais um teste de fumaça HTTP. A API
subiu num banco descartável com o seed, e as 177 rotas GET foram chamadas como admin do tenant e como
dono do sistema, na `develop` e na refatoração. Os 354 status vieram **idênticos**. O único 500, igual
nas duas, é uma falha antiga: `GET /scheduling/appointments` sem `from`/`to` devolve 500 em vez de 400.

O que só dá para ver usando, de preferência em ambiente de teste com números de teste:

| Área | O que testar | Por que (o que mudou por baixo) |
|---|---|---|
| Conversas | lista e abas, buscar, assumir, transferir, devolver, encerrar (com/sem resultado), encerrar em massa | `conversations.service` virou 9 services |
| Mensagens | enviar texto/mídia/template, responder citando, reagir, editar, apagar, encaminhar, figurinha | `MessageActionsService`, `ConversationCommandsService` |
| Entrada | receber mensagem, mensagem digitada no celular, ligação, grupo, reconexão (recuperar histórico) | `inbound.service` virou 5 services |
| Fluxos | fluxo com Conteúdo (intervalo), Salvar/Menu com tempo limite, IA, agenda, ticket, webhook, distribuidor; boas-vindas e fora do expediente; pausar/retomar robô | motor dividido; rotas do robô no módulo de fluxos; gancho do fluxo de encerramento |
| Relatórios | visão geral, por empresa, atendimentos, vendas, ranking, e-mail diário ("mandar agora") | controller fino + `ReportsService` + `daily-report.ts` |
| Configurações | números (conectar, modo, departamento), agenda, empresas, tags, respostas rápidas, motivos, pesquisas, isentos | controllers finos em todos os módulos |
| Chat | cabeçalho (status, transferir, departamento, número de envio), nota interna com imagem, tickets da conversa, "ver na conversa" | `ChatPane` dividido em hooks e componentes |
| Telas grandes | fechamento financeiro, clientes, editor de modelos, chat interno | divididas em componentes |

Ao aprovar: a branch entra na `develop` (resolvendo as diferenças com as features que tiverem saído
nesse meio-tempo) e segue o caminho normal de publicação. Sem migration própria da refatoração.


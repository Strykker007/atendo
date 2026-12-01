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

13 `forwardRef` (whatsapp ↔ conversations ↔ flows ↔ scheduling). Entrada de mensagem passa a
publicar evento de domínio (`message.received`, `conversation.closed`) e flows/agenda/pesquisa
escutam, em vez de serem chamados direto. Meta: zero `forwardRef`.

## Fase 4 — Regras explícitas no modelo

"Conversa livre" hoje é a combinação `ticketExempt + in_progress + sem dono` (`LIVRE`). Vira coluna
`conversations.mode` (`ticket | exempt | free | free_reported`), em duas etapas: grava as duas formas
e migra os dados; numa versão seguinte os filtros passam a usar só `mode`.

## Fase 5 — Dados

- Limpar `jpegThumbnail` das mensagens antigas (lotes + `pg_repack`, com backup).
- Política para `messages`: partição por mês ou arquivamento a frio (projeção de ~25 mi/mês com 1000 clientes).
- Vídeos do site (33 MB no git) para o R2.

## Andamento

| Fase | Estado |
|---|---|
| 0 | **feita (01/12)**: lint no CI (API ganhou ESLint de verdade — o script existia sem o pacote), `max-lines` (aviso), `pnpm cycles` com linha de base 8, testes isolados do `.env` local e 4 testes desatualizados corrigidos. Pendente: Vitest no web |
| 1 | a fazer |
| 2 | em andamento. **conversations.service.ts: 2.658 → 839 linhas**, dividido em `MessagePresenter`, `MessageActionsService`, `ConversationNotesService`, `ConversationTagsService`, `ConversationQueryService`, `ConversationLifecycleService`, `ConversationAssignmentService`, `ConversationStartService` (núcleo de envio/canal fica no `ConversationsService`). Camadas: start → (núcleo, atribuição, ciclo de vida); atribuição → núcleo; núcleo → ciclo de vida, notas; nenhum ciclo. Faltam: inbound.service, flow-engine, reports, ChatPane e os `*.module.ts` com tudo junto |
| 3 | a fazer |
| 4 | a fazer |
| 5 | parcial: miniatura não é mais gravada; índice sem uso removido |

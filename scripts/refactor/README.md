# Validação da refatoração (docs/plano-arquitetura.md)

Rodar da raiz, na branch `refactor/arquitetura`, depois de `pnpm --filter @atendo/shared build` e `prisma generate`.

| Script | O que faz |
|---|---|
| `verify.sh` | API: tsc, eslint (só erros), vitest e ciclos de import (API e web). Sai ≠ 0 se algo falhar. |
| `di-check.sh` | `nest build` e sobe API + worker contra o banco descartável `atendo_di_check`, Redis db 9 e Evolution inválida (porta 4999). Confere a injeção de dependência e compara o mapa de rotas com `routes-baseline.txt`. Derruba tudo no fim. |
| `smoke-http.sh <saída>` | Com a API já buildada: roda o seed no banco descartável, faz login (demo e super admin) e chama todas as rotas GET. Rodar em duas branches e dar `diff` nas saídas mostra se alguma rota mudou de status. |

Nunca contra o banco local de verdade: a API liga os processors de fila e poderia enviar WhatsApp.
Rota nova de propósito → atualizar `routes-baseline.txt` com a saída do `di-check.sh`.

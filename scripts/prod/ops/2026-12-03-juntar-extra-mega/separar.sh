#!/usr/bin/env bash
# Separa por unidade pastas de respostas rápidas, fluxos e chave Pix da junção Extra + Mega.
# Padrão: SIMULA (roda tudo e desfaz). Com --apply, grava. Não apaga nada; só preenche companyId
# e tira o sufixo " (Mega)" dos nomes. Voltar atrás: UPDATE ... SET "companyId" = NULL.
#   ./separar.sh            # simulação: confira a tabela do final
#   ./separar.sh --apply    # grava
set -euo pipefail
cd "$(dirname "$0")"
KEY=${PROD_KEY:-$HOME/.ssh/atendo-prod.key}
HOST=${PROD_HOST:-ubuntu@163.176.200.252}
FIM=ROLLBACK
[ "${1:-}" = --apply ] && FIM=COMMIT
echo "▶ $([ $FIM = COMMIT ] && echo 'GRAVANDO' || echo 'SIMULAÇÃO (nada é gravado; para gravar: --apply)')"
CMD='docker exec -i atendo-prod-postgres-1 sh -c "psql -X -U \$POSTGRES_USER -d \$POSTGRES_DB -v fim='$FIM'"'
[ "${LOCAL:-}" = 1 ] && CMD='docker exec -i atendo-postgres-1 sh -c "psql -X -U \$POSTGRES_USER -d \$POSTGRES_DB -v fim='$FIM'"'
if [ "${LOCAL:-}" = 1 ]; then bash -c "$CMD" < separar-por-unidade.sql
else ssh -i "$KEY" -o BatchMode=yes -o ServerAliveInterval=15 "$HOST" "$CMD" < separar-por-unidade.sql; fi

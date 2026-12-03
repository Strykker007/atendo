#!/usr/bin/env bash
# Junção Extra Popular + Mega Popular (LEIAME.md). Uso:
#   bash scripts/prod/ops/2026-12-03-juntar-extra-mega/juntar.sh            # simulação: roda tudo e DESFAZ
#   bash scripts/prod/ops/2026-12-03-juntar-extra-mega/juntar.sh --apply    # backup completo + grava
#   bash scripts/prod/ops/2026-12-03-juntar-extra-mega/juntar.sh --apply --backup backups/arquivo.dump
#        # grava usando um backup já feito e conferido (caminho relativo ao ~ do servidor)
set -euo pipefail
cd "$(dirname "$0")/../../../.."
KEY=${PROD_KEY:-$HOME/.ssh/atendo-prod.key}
HOST=${PROD_HOST:-ubuntu@163.176.200.252}
DIR=scripts/prod/ops/2026-12-03-juntar-extra-mega
# sinal de vida a cada 15 s: sem isso o backup longo (sem saída por minutos) derrubou a conexão
# em silêncio e o script ficou esperando para sempre (03/12/2026)
SSH=(ssh -i "$KEY" -o BatchMode=yes -o ServerAliveInterval=15 -o ServerAliveCountMax=8 "$HOST")
PSQL='docker exec -i atendo-prod-postgres-1 sh -c "psql -X -U \$POSTGRES_USER -d \$POSTGRES_DB"'

APPLY=0; ARQ=
while [ $# -gt 0 ]; do
  case "$1" in
    --apply) APPLY=1 ;;
    --backup) ARQ=${2:?--backup precisa do arquivo}; shift ;;
    *) echo "opção desconhecida: $1" >&2; exit 1 ;;
  esac
  shift
done

if [ "$APPLY" = 1 ]; then
  read -r -p "Gravar a junção em PRODUÇÃO (faz backup completo antes)? digite JUNTAR: " ok
  [ "$ok" = "JUNTAR" ] || { echo "cancelado"; exit 1; }
  if [ -n "$ARQ" ]; then
    echo "▶ usando o backup já feito: ~/$ARQ"
  else
    ARQ="backups/antes-juntar-extra-mega-$(date +%Y%m%d-%H%M).dump"
    echo "▶ backup completo do banco em ~/$ARQ (15 min ou mais)…"
    "${SSH[@]}" "mkdir -p ~/backups && docker exec atendo-prod-postgres-1 sh -c 'pg_dump -Fc -U \$POSTGRES_USER \$POSTGRES_DB' > ~/$ARQ && ls -lh ~/$ARQ"
  fi
  "${SSH[@]}" "test -s ~/$ARQ" || { echo "✖ backup vazio: nada foi alterado"; exit 1; }
  OUT=$( { echo '\set aplicar 1'; cat "$DIR/juntar.sql"; } | "${SSH[@]}" "$PSQL" 2>&1 ) || true
else
  echo "▶ SIMULAÇÃO (nada é gravado)"
  OUT=$("${SSH[@]}" "$PSQL" < "$DIR/juntar.sql" 2>&1) || true
fi
echo "$OUT"

if [ "$APPLY" = 1 ] && echo "$OUT" | grep -q '✔ junção confirmada'; then
  {
    echo ""
    echo "## $(date '+%Y-%m-%d %H:%M') — Junção Extra Popular (matriz) + Farmácia Mega Popular (filial)"
    echo ""
    echo "- quem: $(git config user.name 2>/dev/null || whoami) · roteiro: \`$DIR/juntar.sql\` · backup: \`~/$ARQ\` no servidor"
  } >> docs/operacoes-producao.md
  echo "▶ registrado em docs/operacoes-producao.md"
elif [ "$APPLY" = 1 ]; then
  echo "✖ não confirmou: nada foi gravado (a transação foi desfeita). Backup em ~/$ARQ"
  exit 1
fi

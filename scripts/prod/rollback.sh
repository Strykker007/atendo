#!/usr/bin/env bash
# Rollback rápido da APLICAÇÃO de produção (api, worker, web, site) sem build: volta para as
# imagens que estavam no ar antes do último deploy. Não toca em Postgres, Redis nem Evolution.
# docs/rollback-producao.md
#
# Uso:
#   bash scripts/prod/rollback.sh snapshot   # ANTES do deploy: guarda as imagens no ar como :rollback
#   bash scripts/prod/rollback.sh restore    # volta para as imagens guardadas (~30 s, sem build)
#   bash scripts/prod/rollback.sh status     # o que está no ar e o que está guardado
#
# O banco NÃO volta: migrations só aditivas (regra do CLAUDE.md) deixam o código anterior
# funcionar com o banco novo. Migration destrutiva no deploy = este rollback não serve.
set -euo pipefail
cd "$(dirname "$0")/../.."
# shellcheck source=../lib/prod-compose.sh
source scripts/lib/prod-compose.sh
KEY=${PROD_KEY:-$HOME/.ssh/atendo-prod.key}
HOST=${PROD_HOST:-ubuntu@163.176.200.252}
SSH="ssh -i $KEY -o BatchMode=yes"
IMAGES="api web site"
# api e worker usam a mesma imagem (atendo/api)
SERVICES="api worker web site"
# fora de ~/atendo: o rsync --delete do deploy apagaria
STATE='~/.atendo-rollback'

case "${1:-}" in
  snapshot)
    # shellcheck disable=SC2029
    $SSH "$HOST" "set -e; cd ~/atendo
      ver=\$(grep '^APP_VERSION=' .env.production | cut -d= -f2)
      for i in $IMAGES; do
        sudo docker image inspect atendo/\$i:latest >/dev/null
        sudo docker tag atendo/\$i:latest atendo/\$i:rollback
        sudo docker tag atendo/\$i:latest atendo/\$i:v\${ver%%+*}
      done
      echo \"\$ver\" > $STATE
      echo \"▶ Guardado para rollback: \$ver (atendo/{${IMAGES// /,}}:rollback)\""
    ;;
  restore)
    # shellcheck disable=SC2029
    $SSH "$HOST" "set -e; cd ~/atendo
      [ -f $STATE ] || { echo '✖ Nada guardado: rode snapshot antes do deploy' >&2; exit 1; }
      ver=\$(cat $STATE)
      for i in $IMAGES; do sudo docker image inspect atendo/\$i:rollback >/dev/null; done
      echo \"▶ Voltando para \$ver…\"
      for i in $IMAGES; do sudo docker tag atendo/\$i:rollback atendo/\$i:latest; done
      sed -i \"s|^APP_VERSION=.*|APP_VERSION=\$ver|\" .env.production
      $(pc_compose) up -d --no-deps --no-build $SERVICES
      $(pc_compose) ps --format 'table {{.Service}}\t{{.Status}}' $SERVICES
      echo \"✔ No ar: \$ver. O código em ~/atendo e a main continuam na versão nova — corrigir e publicar de novo.\""
    ;;
  status)
    # shellcheck disable=SC2029
    $SSH "$HOST" "cd ~/atendo
      echo \"No ar: \$(grep '^APP_VERSION=' .env.production | cut -d= -f2)\"
      echo \"Guardado: \$(cat $STATE 2>/dev/null || echo nada)\"
      sudo docker images --format '{{.Repository}}:{{.Tag}}  {{.ID}}  {{.CreatedSince}}' | grep -E '^atendo/(${IMAGES// /|}):(latest|rollback)'"
    ;;
  *) sed -n 2,13p "$0"; exit 1 ;;
esac

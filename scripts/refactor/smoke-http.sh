#!/bin/bash
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
T=$(mktemp -d)
# Fumaça HTTP: sobe a API (já buildada) no banco descartável e chama todas as rotas GET como
# admin do tenant demo e como super admin. Saída: "<rota> <papel> <status>" em $1.
# Sem números cadastrados, sem Evolution: nada sai para o WhatsApp.
OUT=${1:?arquivo de saída}
cd "$ROOT/apps/api" || exit 1
DB=$(grep '^DATABASE_URL=' ../../.env | cut -d= -f2- | tr -d '"'); BASE=${DB%/*}
export DATABASE_URL="$BASE/atendo_di_check" REDIS_URL="redis://localhost:6379/9" API_PORT=4999 EVOLUTION_BASE_URL="http://127.0.0.1:9" NODE_ENV=development
unset SEED_ADMIN_EMAIL SEED_ADMIN_PASSWORD
npx tsx prisma/seed.ts >$T/smoke-seed.txt 2>&1 || { echo SEED FALHOU; tail -5 $T/smoke-seed.txt; exit 1; }
node dist/src/main.js >$T/smoke-api.txt 2>&1 & pid=$!
trap 'kill $pid 2>/dev/null; wait $pid 2>/dev/null' EXIT
for i in $(seq 1 60); do sleep 0.5; curl -s -o /dev/null http://127.0.0.1:4999/health && break; done
H=http://127.0.0.1:4999
tok() { curl -s -X POST $H/auth/login -H 'content-type: application/json' -d "{\"email\":\"$1\",\"password\":\"$2\"}" | sed -E 's/.*"accessToken":"([^"]+)".*/\1/'; }
T_DEMO=$(tok demo@atendo.local demo12345); T_SA=$(tok admin@atendo.local admin12345)
[ ${#T_DEMO} -gt 40 ] && [ ${#T_SA} -gt 40 ] || { echo "LOGIN FALHOU: $T_DEMO"; exit 1; }
FAKE=00000000-0000-4000-8000-000000000000
grep -o "Mapped {[^}]*, GET}" $T/smoke-api.txt | sed -E 's/Mapped \{([^,]*), GET\}/\1/' | sort -u > $T/smoke-routes.txt
: > "$OUT"
while read -r r; do
  case "$r" in *events*|*stream*|*sse*) continue;; esac
  p=$(echo "$r" | sed -E "s#:[A-Za-z_]+#$FAKE#g")
  for papel in demo sa; do
    t=$T_DEMO; [ $papel = sa ] && t=$T_SA
    s=$(curl -s -o $T/smoke-body.txt -w '%{http_code}' --max-time 8 -H "authorization: Bearer $t" "$H$p")
    echo "$r $papel $s" >> "$OUT"
  done
done < $T/smoke-routes.txt
echo "rotas GET: $(wc -l < $T/smoke-routes.txt | tr -d ' ')  5xx: $(grep -cE ' 5[0-9][0-9]$' "$OUT")  timeout: $(grep -cE ' 000$' "$OUT")"

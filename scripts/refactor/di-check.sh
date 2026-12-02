#!/bin/bash
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
T=$(mktemp -d)
# Sobe API e worker contra banco descartável (atendo_di_check) e Redis db 9, só para validar a
# injeção de dependência do Nest. Nada real: sem números, sem Evolution, porta 4999.
cd "$ROOT/apps/api" || exit 1
DB=$(grep '^DATABASE_URL=' ../../.env | cut -d= -f2- | tr -d '"'); BASE=${DB%/*}
export DATABASE_URL="$BASE/atendo_di_check" REDIS_URL="redis://localhost:6379/9" API_PORT=4999 EVOLUTION_BASE_URL="http://127.0.0.1:9" NODE_ENV=development
npx nest build >$T/di-build.txt 2>&1 || { echo "BUILD FALHOU"; tail -20 $T/di-build.txt; exit 1; }
ok=0
for alvo in main worker; do
  node dist/src/$alvo.js >$T/di-$alvo.txt 2>&1 & pid=$!
  for i in $(seq 1 40); do
    sleep 0.5
    if grep -qE "Nest can't resolve|UnknownDependencies|Error:" $T/di-$alvo.txt; then break; fi
    if grep -qE "successfully started|Nest application successfully|listening|Worker (pronto|iniciado|started)|application context" $T/di-$alvo.txt; then break; fi
    kill -0 $pid 2>/dev/null || break
  done
  if grep -qE "Nest can't resolve|UnknownDependencies|Error:" $T/di-$alvo.txt; then echo "$alvo: ERRO"; grep -E "resolve|Error" $T/di-$alvo.txt | head -5; ok=1
  elif kill -0 $pid 2>/dev/null; then echo "$alvo: subiu"; else echo "$alvo: saiu"; tail -5 $T/di-$alvo.txt; ok=1; fi
  kill $pid 2>/dev/null; wait $pid 2>/dev/null
done
B="$ROOT/scripts/refactor/routes-baseline.txt"
grep -o "Mapped {[^}]*}" $T/di-main.txt | sort > $T/routes-now.txt
if ! diff -q $B $T/routes-now.txt >/dev/null; then echo "ROTAS MUDARAM:"; diff $B $T/routes-now.txt | head -10; ok=1; else echo "rotas: iguais ($(wc -l < $B | tr -d ' '))"; fi
exit $ok

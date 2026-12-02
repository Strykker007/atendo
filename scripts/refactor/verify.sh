#!/bin/bash
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
T=$(mktemp -d)
# Verificação da API a cada fatia: tipos, lint (só erros), testes, ciclos. Sai != 0 se algo falhar.
cd "$ROOT/apps/api" || exit 1
ok=0
npx tsc -p tsconfig.json --noEmit > $T/v-tc.txt 2>&1 || { echo "TSC:"; head -15 $T/v-tc.txt; ok=1; }
npx eslint src test --quiet > $T/v-l.txt 2>&1 || { echo "LINT:"; grep -E "error|^/" $T/v-l.txt | head -15; ok=1; }
npx vitest run > $T/v-t.txt 2>&1 || { echo "TESTES:"; grep -E "FAIL|Tests " $T/v-t.txt | head -15; ok=1; }
grep -E "Tests " $T/v-t.txt
(cd ../.. && node scripts/check-cycles.mjs > $T/v-c.txt 2>&1) || { ok=1; grep -E "✖| - " $T/v-c.txt | head -5; }; tail -1 $T/v-c.txt
echo "verify=$ok"
exit $ok

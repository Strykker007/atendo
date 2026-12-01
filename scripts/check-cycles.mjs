#!/usr/bin/env node
/**
 * Ciclos de import na API só podem diminuir (docs/plano-arquitetura.md, Fase 0/3).
 * Ao resolver um ciclo, baixe BASELINE no mesmo commit.
 */
import madge from 'madge';

const BASELINE = 8;

const res = await madge('apps/api/src', { fileExtensions: ['ts'], tsConfig: 'apps/api/tsconfig.json' });
const ciclos = res.circular();
for (const c of ciclos) console.log(' -', c.join(' > '));
if (ciclos.length > BASELINE) {
  console.error(`\n✖ ${ciclos.length} ciclos de import na API (linha de base: ${BASELINE}). Um ciclo novo entrou — quebre com evento ou mova o código compartilhado.`);
  process.exit(1);
}
if (ciclos.length < BASELINE) console.log(`\n✔ ${ciclos.length} ciclos — abaixo da linha de base (${BASELINE}). Atualize BASELINE em scripts/check-cycles.mjs.`);
else console.log(`\n✔ ${ciclos.length} ciclos (linha de base ${BASELINE}).`);

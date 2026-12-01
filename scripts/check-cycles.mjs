#!/usr/bin/env node
/**
 * Ciclos de import só podem diminuir (docs/plano-arquitetura.md, Fases 0 e 3).
 * Ao resolver um ciclo, baixe a linha de base do pacote no mesmo commit.
 */
import madge from 'madge';

const PACOTES = [
  { nome: 'api', dir: 'apps/api/src', tsConfig: 'apps/api/tsconfig.json', ext: ['ts'], base: 7 },
  { nome: 'web', dir: 'apps/web/src', tsConfig: 'apps/web/tsconfig.json', ext: ['ts', 'tsx'], base: 1 },
];

let falhou = false;
for (const p of PACOTES) {
  const res = await madge(p.dir, { fileExtensions: p.ext, tsConfig: p.tsConfig });
  const ciclos = res.circular();
  for (const c of ciclos) console.log(` - [${p.nome}] ${c.join(' > ')}`);
  if (ciclos.length > p.base) {
    console.error(`✖ ${p.nome}: ${ciclos.length} ciclos de import (linha de base ${p.base}). Um ciclo novo entrou — quebre com evento ou mova o código compartilhado.`);
    falhou = true;
  } else if (ciclos.length < p.base) {
    console.log(`✔ ${p.nome}: ${ciclos.length} ciclos — abaixo da linha de base (${p.base}). Atualize scripts/check-cycles.mjs.`);
  } else {
    console.log(`✔ ${p.nome}: ${ciclos.length} ciclos (linha de base ${p.base}).`);
  }
}
if (falhou) process.exit(1);

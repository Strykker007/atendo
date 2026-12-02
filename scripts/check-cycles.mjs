#!/usr/bin/env node
/**
 * Ciclos de import só podem diminuir (docs/plano-arquitetura.md, Fases 0 e 3).
 * Ao resolver um ciclo, baixe a linha de base do pacote no mesmo commit.
 */
import madge from 'madge';
import { resolve } from 'node:path';

const PACOTES = [
  { nome: 'api', pkg: 'apps/api', ext: ['ts'], base: 0 },
  { nome: 'web', pkg: 'apps/web', ext: ['ts', 'tsx'], base: 0 },
];

const raiz = process.cwd();
let falhou = false;
for (const p of PACOTES) {
  // de dentro do pacote: a resolução dos aliases do tsconfig (`@/...` no web) depende do cwd —
  // rodando da raiz o madge não resolvia nenhum e o web parecia sem ciclos
  process.chdir(resolve(raiz, p.pkg));
  const res = await madge('src', { fileExtensions: p.ext, tsConfig: 'tsconfig.json' });
  process.chdir(raiz);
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

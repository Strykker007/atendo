import { defineConfig } from 'vitest/config';
import { resolve } from 'node:path';

/**
 * Testes do front (docs/plano-arquitetura.md, Fase 0): regras puras da tela — ordem das
 * mensagens, conversa livre, avisos de formato. Sem navegador; componentes ficam para depois.
 */
export default defineConfig({
  resolve: { alias: { '@': resolve(__dirname, 'src') } },
  test: { include: ['src/**/*.test.ts'], environment: 'node', env: { TZ: 'UTC' } },
  esbuild: { jsx: 'automatic' },
});

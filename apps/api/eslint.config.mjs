import tseslint from 'typescript-eslint';

/**
 * Lint da API (docs/plano-arquitetura.md, Fase 0). Erros bloqueiam o CI; avisos são dívida
 * conhecida, que só pode diminuir.
 */
export default tseslint.config(
  { ignores: ['dist/**', 'node_modules/**', '.scripts-build/**', 'prisma/**', 'scripts/**'] },
  ...tseslint.configs.recommended,
  {
    files: ['src/**/*.ts', 'test/**/*.ts'],
    rules: {
      // arquivo grande é o que mais custou manutenção (conversations.service com 2.600 linhas)
      'max-lines': ['error', { max: 800, skipBlankLines: true, skipComments: true }],
      // dívida: 120 usos, quase todos lendo payload externo nos adapters (Evolution/Meta). Aviso até
      // os payloads ganharem tipos/zod; código novo não deve somar
      '@typescript-eslint/no-explicit-any': 'warn',
      // `_` marca o que é ignorado de propósito (desestruturação para tirar campo)
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_', ignoreRestSiblings: true }],
    },
  },
  {
    // Fase 1 (docs/plano-arquitetura.md): controller recebe, valida e delega — acesso a dados é do service
    files: ['src/**/*.controller.ts'],
    rules: {
      'no-restricted-syntax': ['error', {
        selector: "MemberExpression[object.type='ThisExpression'][property.name='prisma']",
        message: 'Controller não acessa o banco: mova a consulta para um service (docs/plano-arquitetura.md, Fase 1).',
      }],
    },
  },
  {
    // mocks de teste usam `any` para imitar o Prisma sem montar os tipos inteiros
    files: ['test/**/*.ts'],
    rules: { '@typescript-eslint/no-explicit-any': 'off' },
  },
);

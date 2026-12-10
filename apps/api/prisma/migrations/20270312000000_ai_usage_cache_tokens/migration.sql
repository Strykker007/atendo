-- Tokens de entrada que vieram do cache de prompt do fornecedor (docs/15-ia.md#cache-de-prompt).
-- Aditiva: colunas com padrão 0; a API anterior as ignora.
ALTER TABLE "ai_usage" ADD COLUMN "tokensCacheRead" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "ai_usage" ADD COLUMN "tokensCacheWrite" INTEGER NOT NULL DEFAULT 0;

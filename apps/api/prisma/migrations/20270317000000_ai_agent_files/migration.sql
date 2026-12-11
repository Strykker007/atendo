-- arquivos que o agente de IA envia na hora certa (docs/agente-ia.md#arquivos)
ALTER TABLE "ai_agents" ADD COLUMN "files" JSONB NOT NULL DEFAULT '[]';
-- leitura de fotos pela IA (docs/agente-ia.md#fotos-do-cliente)
ALTER TYPE "AiTaskKind" ADD VALUE IF NOT EXISTS 'vision';
ALTER TABLE "tenants" ADD COLUMN "aiReadImages" BOOLEAN NOT NULL DEFAULT false;

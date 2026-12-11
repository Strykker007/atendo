-- "Argumentar" no copiloto (docs/ia-vendedora.md#argumentar)
ALTER TYPE "AiTaskKind" ADD VALUE IF NOT EXISTS 'argue';
-- fluxo que o botão "Deixar a IA vender" dispara (docs/ia-vendedora.md#fluxo-próprio); nulo = fluxo interno
ALTER TABLE "tenants" ADD COLUMN "aiSellerFlowId" TEXT;

-- IA de vendas (docs/ia-vendas.md). Aditiva: três valores novos no enum e duas tabelas.
-- Junta as antigas 20270311–20270313 (nunca chegaram à produção); a análise fica em "details" (JSON).
ALTER TYPE "AiTaskKind" ADD VALUE IF NOT EXISTS 'sales_signal';
ALTER TYPE "AiTaskKind" ADD VALUE IF NOT EXISTS 'sale_check';
ALTER TYPE "AiTaskKind" ADD VALUE IF NOT EXISTS 'sales_help';

CREATE TABLE "conversation_sales_signals" (
    "conversationId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "intent" TEXT NOT NULL,
    "temperature" TEXT NOT NULL,
    "stage" TEXT,
    "details" JSONB NOT NULL DEFAULT '{}',
    "lastMessageId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "conversation_sales_signals_pkey" PRIMARY KEY ("conversationId")
);
CREATE INDEX "conversation_sales_signals_tenantId_temperature_idx" ON "conversation_sales_signals"("tenantId", "temperature");
ALTER TABLE "conversation_sales_signals" ADD CONSTRAINT "conversation_sales_signals_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "sale_checks" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "closeEventId" TEXT NOT NULL,
    "sellerId" TEXT,
    "closedAt" TIMESTAMP(3) NOT NULL,
    "value" DECIMAL(12,2),
    "verdict" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "evidence" TEXT,
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "reviewDecision" TEXT,
    "reviewNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "sale_checks_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "sale_checks_closeEventId_key" ON "sale_checks"("closeEventId");
CREATE INDEX "sale_checks_tenantId_verdict_reviewedAt_idx" ON "sale_checks"("tenantId", "verdict", "reviewedAt");
CREATE INDEX "sale_checks_conversationId_idx" ON "sale_checks"("conversationId");
ALTER TABLE "sale_checks" ADD CONSTRAINT "sale_checks_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

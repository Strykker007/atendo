-- Campos para preencher nas respostas rápidas (docs/respostas-rapidas.md). Aditiva.
ALTER TABLE "quick_replies" ADD COLUMN "fields" JSONB;
ALTER TABLE "quick_replies" ADD COLUMN "askMedia" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "quick_reply_uses" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "quickReplyId" TEXT NOT NULL,
    "userId" TEXT,
    "conversationId" TEXT,
    "aboutContactId" TEXT,
    "values" JSONB NOT NULL,
    "text" TEXT NOT NULL,
    "mediaKey" TEXT,
    "mediaType" TEXT,
    "mediaName" TEXT,
    "mediaMime" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "quick_reply_uses_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "quick_reply_uses_tenantId_quickReplyId_createdAt_idx" ON "quick_reply_uses"("tenantId", "quickReplyId", "createdAt");
ALTER TABLE "quick_reply_uses" ADD CONSTRAINT "quick_reply_uses_quickReplyId_fkey" FOREIGN KEY ("quickReplyId") REFERENCES "quick_replies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

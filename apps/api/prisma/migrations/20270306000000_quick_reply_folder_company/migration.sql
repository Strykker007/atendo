-- Pasta de respostas rápidas por unidade (docs/respostas-rapidas.md#pasta-por-unidade).
-- Aditiva: coluna opcional; null = pasta geral (como todas eram até aqui).
ALTER TABLE "quick_reply_folders" ADD COLUMN "companyId" TEXT;
CREATE INDEX "quick_reply_folders_companyId_idx" ON "quick_reply_folders"("companyId");
ALTER TABLE "quick_reply_folders" ADD CONSTRAINT "quick_reply_folders_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE SET NULL ON UPDATE CASCADE;

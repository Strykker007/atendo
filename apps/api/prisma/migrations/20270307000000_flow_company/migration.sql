-- Fluxo e chave Pix por unidade (docs/empresas.md#o-que-é-de-cada-unidade).
-- Aditiva: coluna opcional; null = fluxo de todas as unidades (como todos eram até aqui).
ALTER TABLE "flows" ADD COLUMN "companyId" TEXT;
CREATE INDEX "flows_companyId_idx" ON "flows"("companyId");
ALTER TABLE "flows" ADD CONSTRAINT "flows_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "pix_keys" ADD COLUMN "companyId" TEXT;
CREATE INDEX "pix_keys_companyId_idx" ON "pix_keys"("companyId");
ALTER TABLE "pix_keys" ADD CONSTRAINT "pix_keys_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Boas-vindas por unidade (docs/horarios.md#boas-vindas-por-unidade).
-- Aditiva: coluna opcional; null = todas as unidades seguem welcomeEnabled (como até aqui).
ALTER TABLE "tenant_settings" ADD COLUMN "welcomeByCompany" JSONB;

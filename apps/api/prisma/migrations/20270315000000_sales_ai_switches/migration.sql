-- IA de vendas: desligar por empresa e por contato (docs/ia-vendas.md#ligar-e-desligar)
ALTER TABLE "tenants" ADD COLUMN "salesAiOn" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "contacts" ADD COLUMN "salesAiOff" BOOLEAN NOT NULL DEFAULT false;

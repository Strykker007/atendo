-- IA vendedora (docs/ia-vendedora.md): agente vendedor da empresa e o fluxo interno do botão
-- "Deixar a IA vender". Aditiva: colunas com padrão; a API anterior as ignora (o fluxo interno
-- apareceria na lista dela como um fluxo manual comum, sem quebrar nada).
ALTER TABLE "ai_agents" ADD COLUMN "isSeller" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "flows" ADD COLUMN "system" TEXT;

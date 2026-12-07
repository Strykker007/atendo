-- IA de vendas: etapa da venda e avaliação do vendedor (docs/ia-vendas.md#avaliação-do-vendedor).
-- Aditiva: colunas opcionais; a API anterior as ignora.
ALTER TABLE "conversation_sales_signals" ADD COLUMN "stage" TEXT;
ALTER TABLE "conversation_sales_signals" ADD COLUMN "sellerTone" TEXT;
ALTER TABLE "conversation_sales_signals" ADD COLUMN "sellerTalk" TEXT;
ALTER TABLE "conversation_sales_signals" ADD COLUMN "sellerNote" TEXT;
ALTER TABLE "conversation_sales_signals" ADD COLUMN "slowestReplyMin" INTEGER;

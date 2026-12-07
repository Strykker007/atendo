-- IA de vendas: motivo do termômetro "fala demais / de menos", da régua objetiva (docs/ia-vendas.md#avaliação-do-vendedor).
-- Aditiva: coluna opcional; a API anterior a ignora.
ALTER TABLE "conversation_sales_signals" ADD COLUMN "sellerTalkWhy" TEXT;

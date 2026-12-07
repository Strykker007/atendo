-- IA de vendas: mensagem sugerida em cada análise e "Pedir ajuda" no ledger (docs/ia-vendas.md).
-- Aditiva: coluna opcional e valor novo no enum; a API anterior não usa nenhum dos dois.
ALTER TYPE "AiTaskKind" ADD VALUE 'sales_help';
ALTER TABLE "conversation_sales_signals" ADD COLUMN "suggestedReply" TEXT;

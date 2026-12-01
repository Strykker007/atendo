-- Observação livre do encerramento com resultado `lost` (nome configurável pela empresa) (docs/06-modelo-de-dados.md#encerramento). Aditiva.
ALTER TABLE "conversation_events" ADD COLUMN "closeNote" TEXT;

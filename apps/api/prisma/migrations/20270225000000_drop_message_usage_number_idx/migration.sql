-- Índice sem uso (auditoria de 01/12/2026, docs/escalabilidade.md#índices-sem-uso): 338 MB em
-- produção e zero leituras desde 19/10; toda consulta de message_usage filtra por tenantId.
-- Não apaga dado. Volta com: CREATE INDEX "message_usage_numberId_occurredAt_idx" ON "message_usage"("numberId", "occurredAt");
DROP INDEX IF EXISTS "message_usage_numberId_occurredAt_idx";

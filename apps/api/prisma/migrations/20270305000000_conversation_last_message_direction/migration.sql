-- Quem mandou a última mensagem da conversa (selo "Você" na lista e no kanban).
-- Aditiva: coluna opcional, a API anterior ignora. O backfill preenche as conversas abertas e as
-- que se mexeram nos últimos 30 dias, pela última mensagem que não é evento de sistema (usa o
-- índice messages(conversationId, createdAt)); as demais ficam nulas e só não mostram o selo.
ALTER TABLE "conversations" ADD COLUMN "lastMessageDirection" "MessageDirection";

UPDATE "conversations" c
SET "lastMessageDirection" = (
  SELECT m.direction FROM "messages" m
  WHERE m."conversationId" = c.id AND m.type <> 'system'
  ORDER BY m."createdAt" DESC
  LIMIT 1
)
WHERE c.status <> 'closed' OR c."lastMessageAt" > now() - interval '30 days';

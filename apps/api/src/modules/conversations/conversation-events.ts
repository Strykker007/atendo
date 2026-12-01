import type { ConversationEventType, ConversationOutcome, ConversationStatus, Prisma } from '@prisma/client';

/** Linha do histórico do atendimento (`conversation_events`). */
export type ConversationEventInput = {
  tenantId: string;
  conversationId: string;
  type: ConversationEventType;
  actorId?: string | null;
  targetId?: string | null;
  fromStatus?: ConversationStatus | null;
  toStatus?: ConversationStatus | null;
  outcome?: ConversationOutcome | null;
  outcomeValue?: Prisma.Decimal | null;
  reason?: string | null;
  tagIds?: string[];
  closeReasonId?: string | null;
  stageTagId?: string | null;
  tagSnapshot?: string[];
  ignoreInReports?: boolean;
  viaFlow?: string | null;
};

/**
 * Grava um evento do atendimento (assumiu, transferiu, encerrou, apagou mensagem…). Usado por
 * todos os services de conversa — em transação, passe o `tx`.
 */
export async function recordConversationEvent(db: Prisma.TransactionClient, e: ConversationEventInput) {
  // super_admin não tem linha em `users` deste tenant: entra como sistema, senão a FK quebra
  const actorId = e.actorId && (await db.user.findFirst({ where: { id: e.actorId, tenantId: e.tenantId }, select: { id: true } })) ? e.actorId : null;
  return db.conversationEvent.create({ data: { ...e, actorId }, select: { id: true } });
}

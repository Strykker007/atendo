import type { Prisma } from '@prisma/client';
import { isFreeConversation } from '@atendo/shared';

/** O que a lista e o cabeçalho do chat mostram do departamento (etiqueta com cor). */
export const DEPARTMENT_SELECT = { id: true, name: true, color: true, isActive: true } as const;
/**
 * Conversa livre: aberta e sem dono, fora da fila — o grupo (docs/grupos.md) e as de contato isento
 * marcadas antes de o isento passar a seguir a fila. Contato isento hoje é atendimento comum, só
 * fora dos relatórios (docs/contatos-isentos.md).
 */
/** Filtro do banco equivalente a `isFreeConversation` (@atendo/shared) — teste em test/conversation-mode.test.ts. */
export const LIVRE = { ticketExempt: true, status: 'in_progress', assigneeId: null } satisfies Prisma.ConversationWhereInput;
/** o que a lista de conversas traz de cada linha (abas, busca em todas as abas e conversa aberta) */
export const LIST_INCLUDE = { contact: { include: { tags: { include: { tag: true } } } }, tags: { include: { tag: true } }, assignee: { select: { id: true, name: true } }, botPausedBy: { select: { id: true, name: true } }, department: { select: DEPARTMENT_SELECT }, number: { select: { id: true, label: true, phone: true, color: true, provider: true, status: true } }, lastCloseReason: { select: { id: true, name: true, color: true } }, budgets: { where: { status: 'PAID', closeEventId: null }, select: { id: true, totalValue: true, paidAt: true } } } satisfies Prisma.ConversationInclude;
/** Mesma regra do `LIVRE`, em memória — vem do shared (fonte única, Fase 4 do docs/plano-arquitetura.md). */
export const ehLivre = isFreeConversation;
/** Conversa de número em modo livre (docs/contatos-isentos.md#modo-do-número): fora das abas da fila. */
export const NUMERO_LIVRE = { number: { attendanceMode: { in: ['free', 'free_reported'] } } } satisfies Prisma.ConversationWhereInput;
/** Visão "Conversas livres": contatos isentos e tudo dos números em modo livre. */
export const VISAO_LIVRE = { OR: [{ ticketExempt: true }, NUMERO_LIVRE] } satisfies Prisma.ConversationWhereInput;

import { describe, expect, it } from 'vitest';
import { conversationModeOf, isFreeConversation } from '@atendo/shared';
import { LIVRE } from '../src/modules/conversations/conversation-selects';
import { conversationPatchForMode } from '../src/modules/ignored-contacts/ignored-contacts';

/**
 * Fonte única do modo da conversa (docs/plano-arquitetura.md, Fase 4): o filtro do banco `LIVRE`
 * tem de dizer exatamente o mesmo que `isFreeConversation`, em todas as combinações.
 */
const casa = (where: Record<string, unknown>, row: Record<string, unknown>) => Object.entries(where).every(([k, v]) => row[k] === v);

describe('modo da conversa', () => {
  const combos = [true, false].flatMap((ticketExempt) => ['waiting', 'in_progress', 'closed'].flatMap((status) => [null, 'u1'].flatMap((assigneeId) => [true, false].map((freeReported) => ({ ticketExempt, status, assigneeId, freeReported })))));

  it('LIVRE (filtro do banco) = isFreeConversation (memória) em todas as combinações', () => {
    for (const c of combos) expect(casa(LIVRE, c), JSON.stringify(c)).toBe(isFreeConversation(c));
  });

  it('modos', () => {
    expect(conversationModeOf({ ticketExempt: false, status: 'in_progress', assigneeId: null })).toBe('ticket');
    expect(conversationModeOf({ ticketExempt: true, status: 'waiting', assigneeId: null })).toBe('exempt');
    expect(conversationModeOf({ ticketExempt: true, status: 'in_progress', assigneeId: 'u1' })).toBe('exempt');
    expect(conversationModeOf({ ticketExempt: true, status: 'in_progress', assigneeId: null })).toBe('free');
    expect(conversationModeOf({ ticketExempt: true, freeReported: true, status: 'in_progress', assigneeId: null })).toBe('free_reported');
  });

  it('no painel o dono vem como objeto: mesma regra', () => {
    expect(isFreeConversation({ ticketExempt: true, status: 'in_progress', assignee: null })).toBe(true);
    expect(isFreeConversation({ ticketExempt: true, status: 'in_progress', assignee: { id: 'u1' } })).toBe(false);
  });

  it('reaplicar o modo usa a mesma regra para saber se já é livre', () => {
    expect(conversationPatchForMode({ ticketExempt: true, freeReported: false, status: 'in_progress', assigneeId: null }, { modo: 'free', freeReported: false })).toBeNull();
  });
});

import { describe, expect, it } from 'vitest';
import { combineModes, conversationPatchForMode } from '../src/modules/ignored-contacts/ignored-contacts';

describe('combineModes (docs/contatos-isentos.md#modo-do-número)', () => {
  it('número normal segue a lista de contatos', () => {
    expect(combineModes('none', 'normal')).toEqual({ modo: 'none', freeReported: false });
    expect(combineModes('exempt', 'normal')).toEqual({ modo: 'exempt', freeReported: false });
    expect(combineModes('free', 'normal')).toEqual({ modo: 'free', freeReported: false });
  });
  it('número livre com relatório: livre que conta', () => {
    expect(combineModes('none', 'free_reported')).toEqual({ modo: 'free', freeReported: true });
  });
  it('contato isento num número livre com relatório: vale o "sem relatório"', () => {
    expect(combineModes('exempt', 'free_reported')).toEqual({ modo: 'free', freeReported: false });
  });
  it('número sem relatório com fila', () => {
    expect(combineModes('none', 'exempt')).toEqual({ modo: 'exempt', freeReported: false });
    expect(combineModes('free', 'exempt')).toEqual({ modo: 'free', freeReported: false });
  });
});

describe('conversationPatchForMode', () => {
  const aguardando = { status: 'waiting', assigneeId: null, ticketExempt: false, freeReported: false };
  it('virar livre abre a conversa sem dono', () => {
    expect(conversationPatchForMode(aguardando, { modo: 'free', freeReported: true })).toMatchObject({ ticketExempt: true, freeReported: true, status: 'in_progress', assigneeId: null });
  });
  it('já livre e igual: nada a gravar', () => {
    expect(conversationPatchForMode({ status: 'in_progress', assigneeId: null, ticketExempt: true, freeReported: true }, { modo: 'free', freeReported: true })).toBeNull();
  });
  it('deixar de ser livre volta para a fila', () => {
    expect(conversationPatchForMode({ status: 'in_progress', assigneeId: null, ticketExempt: true, freeReported: true }, { modo: 'none', freeReported: false })).toEqual({ ticketExempt: false, freeReported: false, status: 'waiting' });
  });
  it('isento comum não mexe no status', () => {
    expect(conversationPatchForMode({ status: 'in_progress', assigneeId: 'u1', ticketExempt: false, freeReported: false }, { modo: 'exempt', freeReported: false })).toEqual({ ticketExempt: true, freeReported: false });
  });
});

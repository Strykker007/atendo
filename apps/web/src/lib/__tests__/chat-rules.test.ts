import { describe, expect, it } from 'vitest';
import { isFreeChat, mensagensEmOrdem, type Message } from '@/lib/hooks/core';

const msg = (id: string, createdAt: string) => ({ id, createdAt }) as unknown as Message;

describe('mensagensEmOrdem', () => {
  it('ordena pelo horário mesmo quando a reconexão despeja fora de ordem', () => {
    // página 0 = mais recente, do mais novo para o mais antigo; a das 00:51 chegou antes da das 00:41
    const data = { pages: [[msg('c', '2026-12-01T00:51:00Z'), msg('b', '2026-12-01T00:41:00Z')], [msg('a', '2026-12-01T00:10:00Z')]], pageParams: [] };
    expect(mensagensEmOrdem(data).map((m) => m.id)).toEqual(['a', 'b', 'c']);
  });
  it('sem dados: lista vazia', () => {
    expect(mensagensEmOrdem(undefined)).toEqual([]);
  });
});

describe('isFreeChat (docs/contatos-isentos.md#conversa-livre)', () => {
  it('livre = isenta, aberta e sem dono', () => {
    expect(isFreeChat({ ticketExempt: true, status: 'in_progress', assignee: null })).toBe(true);
  });
  it('isenta com dono ou aguardando segue a fila', () => {
    expect(isFreeChat({ ticketExempt: true, status: 'in_progress', assignee: { id: 'u', name: 'Ana' } })).toBe(false);
    expect(isFreeChat({ ticketExempt: true, status: 'waiting', assignee: null })).toBe(false);
    expect(isFreeChat({ ticketExempt: false, status: 'in_progress', assignee: null })).toBe(false);
  });
});

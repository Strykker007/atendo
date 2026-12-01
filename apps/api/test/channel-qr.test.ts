import { describe, expect, it, vi } from 'vitest';
import { channelConversation } from '../src/modules/conversations/channel';

/** Troca do número de envio vale para QR Code também (docs/troca-de-numero.md, 01/12/2026). */
describe('channelConversation', () => {
  const db = (atual: unknown, historico: unknown) => ({
    conversation: { findFirst: vi.fn().mockResolvedValueOnce(atual).mockResolvedValueOnce(historico) },
  });

  it('número QR também acha a conversa que envia por ele', async () => {
    const d = db({ id: 'c1' }, null);
    expect(await channelConversation(d as never, { id: 'qr1', provider: 'evolution' }, 'k1')).toEqual({ id: 'c1' });
    expect(d.conversation.findFirst).toHaveBeenCalledWith({ where: { contactId: 'k1', channelNumberId: 'qr1' } });
  });

  it('sem canal atual, cai na que já enviou por ele (histórico)', async () => {
    const d = db(null, { id: 'c2' });
    expect(await channelConversation(d as never, { id: 'm1', provider: 'meta' }, 'k1', { tenantId: 't1' })).toEqual({ id: 'c2' });
  });

  it('nenhuma: segue com a conversa do próprio número', async () => {
    expect(await channelConversation(db(null, null) as never, { id: 'qr1', provider: 'evolution' }, 'k1')).toBeNull();
  });
});

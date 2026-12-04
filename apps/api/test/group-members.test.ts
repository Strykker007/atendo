import { describe, expect, it } from 'vitest';
import { mencoes, participantesDoGrupo } from '../src/modules/whatsapp/providers/evolution.provider';

describe('participantes do grupo (Evolution)', () => {
  it('lê @lid com telefone, telefone puro e admin', () => {
    const r = participantesDoGrupo({ participants: [
      { id: '193716698529990@lid', phoneNumber: '5534991234567@s.whatsapp.net', admin: 'admin' },
      { id: '5534988887777@s.whatsapp.net', admin: null, name: 'Ana' },
    ] });
    expect(r).toEqual([
      { jid: '193716698529990@lid', phone: '5534991234567', name: null, admin: true },
      { jid: '5534988887777@s.whatsapp.net', phone: '5534988887777', name: 'Ana', admin: false },
    ]);
  });
  it('@lid sem telefone: phoneNumber com os dígitos do próprio lid não vira telefone', () => {
    const [p] = participantesDoGrupo({ participants: [{ id: '193716698529990@lid', phoneNumber: '193716698529990@s.whatsapp.net' }] });
    expect(p.phone).toBeNull();
  });
});

describe('menções no envio', () => {
  it('só em grupo e sem repetir', () => {
    expect(mencoes({ to: '1203630@g.us', mentions: ['1@lid', '1@lid', '55@s.whatsapp.net'] })).toEqual({ mentioned: ['1@lid', '55@s.whatsapp.net'] });
    expect(mencoes({ to: '5534991234567', mentions: ['1@lid'] })).toEqual({});
    expect(mencoes({ to: '1203630@g.us' })).toEqual({});
  });
});

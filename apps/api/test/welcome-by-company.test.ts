import { describe, expect, it } from 'vitest';
import { welcomeForCompany, type WelcomeMessage } from '@atendo/shared';

const msg = (id: string, companyId?: string | null): WelcomeMessage => ({ id, companyId, items: [{ id: 'i', kind: 'text', text: id }] });
const msgs = [msg('geral'), msg('extra', 'E'), msg('mega', 'M')];

describe('boas-vindas por unidade (docs/horarios.md#boas-vindas-por-unidade)', () => {
  it('cada unidade recebe as gerais + as dela', () => {
    const ids = (c: string | null) => welcomeForCompany({ welcomeEnabled: true, welcomeMessages: msgs }, c).map((w) => w.id);
    expect(ids('M')).toEqual(['geral', 'mega']);
    expect(ids('E')).toEqual(['geral', 'extra']);
    expect(ids(null)).toEqual(['geral']);
  });
  it('liga/desliga da unidade vence o geral (Extra desligada, Mega ligada)', () => {
    const s = { welcomeEnabled: false, welcomeMessages: msgs, welcomeByCompany: { M: true, E: false } };
    expect(welcomeForCompany(s, 'M').map((w) => w.id)).toEqual(['geral', 'mega']);
    expect(welcomeForCompany(s, 'E')).toEqual([]);
    expect(welcomeForCompany(s, null)).toEqual([]);
  });
  it('unidade fora do mapa segue o geral', () => {
    expect(welcomeForCompany({ welcomeEnabled: false, welcomeMessages: msgs, welcomeByCompany: { M: true } }, 'E')).toEqual([]);
  });
});

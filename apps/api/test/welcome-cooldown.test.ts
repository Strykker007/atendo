import { describe, expect, it } from 'vitest';
import { planInbound } from '../src/modules/flows/hours-gate';

const base = { behavior: 'normal' as const, reply: 'message' as const, paused: false, newAttendance: true, activeRun: false };

describe('boas-vindas: cooldown de 6h', () => {
  it('primeira vez: manda', () => expect(planInbound({ ...base, hoursSinceLastMessage: null }).welcome).toBe(true));
  it('conversou há 2h: não repete a saudação, mas o atendimento segue', () => {
    const p = planInbound({ ...base, hoursSinceLastMessage: 2 });
    expect(p.welcome).toBe(false);
    expect(p.proceed).toBe(true);
  });
  it('conversou há 7h: manda de novo', () => expect(planInbound({ ...base, hoursSinceLastMessage: 7 }).welcome).toBe(true));
});

describe('resposta da faixa de atendimento não cumprimenta no meio da conversa', () => {
  const faixa = { ...base, behavior: 'notify_continue' as const, reply: 'flow' as const, newAttendance: false, open: true };
  it('contato respondendo quem está atendendo (chamou ontem): não manda', () => {
    const p = planInbound({ ...faixa, ongoing: true, hoursSinceLastMessage: 16 });
    expect(p.notifyFirst).toBe(false);
    expect(p.proceed).toBe(true);
  });
  it('falou há pouco: não manda', () => expect(planInbound({ ...faixa, hoursSinceLastMessage: 0.05 }).notifyFirst).toBe(false));
  it('aguardando/encerrada e conversa fria: manda', () => expect(planInbound({ ...faixa, hoursSinceLastMessage: 20 }).notifyFirst).toBe(true));
  it('fallback também respeita', () => expect(planInbound({ ...faixa, behavior: 'notify_fallback', ongoing: true }).notifyIfUnhandled).toBe(false));
  it('faixa fechada/almoço continua avisando', () => expect(planInbound({ ...faixa, open: false, ongoing: true, hoursSinceLastMessage: 0.05 }).notifyFirst).toBe(true));
});

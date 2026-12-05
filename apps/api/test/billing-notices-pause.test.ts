import { describe, expect, it, vi } from 'vitest';
import { FinanceClosingService } from '../src/modules/billing/finance-closing.service';
import { MonthlyBillingService } from '../src/modules/billing/monthly-billing.service';
import { StripeService } from '../src/modules/billing/stripe.service';

/** Avisos de cobrança pausados e baixa manual (docs/05-planos-e-cobranca.md#pausar-avisos-de-cobrança). */

const grupo = [{ key: 'group', kind: 'group', amount: 257 }];

function financeiro(asaasStatus: string | null) {
  const anuladas: string[] = [];
  const prisma: any = {
    subscription: {
      findUnique: vi.fn(async () => ({ tenantId: 't1', gateway: null, currentPeriodEnd: new Date('2026-11-26T02:59:59Z'), priceMonth: 257, units: 1, plan: { name: 'Starter', billingCycle: 'monthly', priceMonth: 257, limits: {} }, tenant: {} })),
      update: vi.fn(() => ({})),
    },
    financeClosing: { findUnique: vi.fn(async () => null) },
    financeEntry: { create: vi.fn(() => ({})) },
    $transaction: vi.fn(async () => []),
    invoice: {
      findMany: vi.fn(async () => [
        { id: 'inv1', externalId: 'pay_1', items: grupo },
        { id: 'inv2', externalId: 'pay_2', items: [{ kind: 'company' }] },
      ]),
      updateMany: vi.fn(async (a: any) => { anuladas.push(a.where.id); return { count: 1 }; }),
    },
  };
  const asaas: any = {
    enabled: true,
    getPayment: vi.fn(async () => (asaasStatus ? { status: asaasStatus, deleted: false } : null)),
    deletePayment: vi.fn(async () => undefined),
  };
  return { svc: new FinanceClosingService(prisma, asaas), anuladas, asaas };
}

describe('Recebido (baixa manual)', () => {
  it('anula o Pix avulso da mensalidade em aberto e apaga no Asaas', async () => {
    const { svc, anuladas, asaas } = financeiro('PENDING');
    await svc.receive('t1', 'u1', { amount: 257, date: '2026-12-05' });
    expect(anuladas).toEqual(['inv1']);
    expect(asaas.deletePayment).toHaveBeenCalledWith('pay_1');
  });

  it('Pix já pago no Asaas: não apaga o pagamento (a baixa vem pelo webhook)', async () => {
    const { svc, anuladas, asaas } = financeiro('RECEIVED');
    await svc.receive('t1', 'u1', { amount: 257, date: '2026-12-05' });
    expect(anuladas).toEqual([]);
    expect(asaas.deletePayment).not.toHaveBeenCalled();
  });
});

describe('avisos pausados', () => {
  it('sem faixa de mensalidade no painel', async () => {
    const prisma: any = { subscription: { findUnique: vi.fn(async () => ({ tenantId: 't1', gateway: null, status: 'active', awaitingActivation: false, currentPeriodEnd: new Date(), priceMonth: 257, units: 1, plan: { isFree: false, priceMonth: 257, billingCycle: 'monthly', limits: {} }, tenant: { document: null } })) } };
    const svc = new MonthlyBillingService(prisma, {} as any, {} as any, {} as any, {} as any, { paused: async () => true } as any);
    Object.defineProperty(svc, 'enabled', { get: () => true });
    expect(await svc.notice('t1')).toBeNull();
  });

  it('ninguém é suspenso sozinho', async () => {
    const prisma: any = { subscription: { findMany: vi.fn(async () => [{ id: 's1', tenantId: 't1' }]), updateMany: vi.fn() } };
    const svc = new StripeService(prisma, {} as any, {} as any, {} as any, {} as any, { paused: async () => true } as any);
    await svc.suspendOverdue();
    expect(prisma.subscription.updateMany).not.toHaveBeenCalled();
  });
});

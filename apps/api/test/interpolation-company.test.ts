import { describe, expect, it } from 'vitest';
import { InterpolationService } from '../src/common/interpolation/interpolation.service';

/** `{{empresa}}` = unidade do número (matriz/filial no mesmo cliente); sem unidade, o cliente. */
function svc(numero: { company: { name: string; deletedAt: Date | null } | null } | null) {
  const prisma = {
    tenant: { findUnique: async () => ({ name: 'Extra Popular' }) },
    whatsAppNumber: { findFirst: async () => numero },
    tenantSettings: { findUnique: async () => ({ timezone: 'America/Sao_Paulo' }) },
    contactAttribute: { findMany: async () => [] },
    globalVariable: { findMany: async () => [] },
  };
  return new InterpolationService(prisma as never);
}
const contato = { id: 'c1', name: 'Ana', phone: '5500000000000' };

describe('InterpolationService · {{empresa}}', () => {
  it('número de uma unidade: nome da unidade', async () => {
    const ctx = await svc({ company: { name: 'Farmácia Mega Popular', deletedAt: null } }).context('t1', contato, {}, { numberId: 'n1' });
    expect(ctx.globals?.empresa).toBe('Farmácia Mega Popular');
    expect(ctx.globals?.['company.name']).toBe('Farmácia Mega Popular');
  });
  it('número sem unidade, unidade removida ou sem número: nome do cliente', async () => {
    expect((await svc({ company: null }).context('t1', contato, {}, { numberId: 'n1' })).globals?.empresa).toBe('Extra Popular');
    expect((await svc({ company: { name: 'Antiga', deletedAt: new Date() } }).context('t1', contato, {}, { numberId: 'n1' })).globals?.empresa).toBe('Extra Popular');
    expect((await svc(null).context('t1', contato)).globals?.empresa).toBe('Extra Popular');
  });
});

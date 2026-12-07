import { describe, expect, it } from 'vitest';
import { demoSandbox } from '../src/modules/whatsapp/providers/evolution.provider';

describe('demoSandbox (docs/ia-vendas.md#simular-uma-venda)', () => {
  it('simula só as instâncias da demo fora de produção', () => {
    expect(demoSandbox('demo-loja-0', 'development')).toBe(true);
    expect(demoSandbox('demo-loja-1', 'test')).toBe(true);
    expect(demoSandbox('farmacia-x', 'development')).toBe(false);
  });
  it('nunca em produção', () => {
    expect(demoSandbox('demo-loja-0', 'production')).toBe(false);
  });
});

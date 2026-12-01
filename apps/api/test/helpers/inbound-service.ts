import { InboundService } from '../../src/modules/conversations/inbound.service';

/**
 * Monta o InboundService com dependências NOMEADAS (ver conversations-service.ts no mesmo
 * diretório): a refatoração muda o construtor e os testes não devem depender da ordem.
 */
type Deps = ConstructorParameters<typeof InboundService>;
const ORDEM = ['prisma', 'usage', 'gateway', 'conversations', 'lifecycle', 'presenter', 'messageActions', 'surveys', 'outbound', 'gapRecovery'] as const;
type Nome = (typeof ORDEM)[number];

export function makeInboundService(deps: Partial<Record<Nome, unknown>>): InboundService {
  if (InboundService.length !== ORDEM.length) throw new Error(`InboundService tem ${InboundService.length} dependências; atualize ORDEM em test/helpers/inbound-service.ts`);
  const args = ORDEM.map((n) => deps[n] ?? {}) as unknown as Deps;
  return new InboundService(...args);
}

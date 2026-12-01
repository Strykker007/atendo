import { ConversationsService } from '../../src/modules/conversations/conversations.service';

/**
 * Monta o ConversationsService com dependências NOMEADAS. Os testes passavam a lista por posição
 * e cada service extraído na refatoração (docs/plano-arquitetura.md, Fase 2) quebrava todos eles.
 * O que não for passado vira `{}`.
 */
type Deps = ConstructorParameters<typeof ConversationsService>;
const ORDEM = ['prisma', 'usage', 'gateway', 'storage', 'interpolation', 'redis', 'closeReasons', 'audit', 'outbound', 'permissions', 'presenter', 'notes', 'lifecycle'] as const;
type Nome = (typeof ORDEM)[number];

export function makeConversationsService(deps: Partial<Record<Nome, unknown>>): ConversationsService {
  // garante que a lista acompanha o construtor: um parâmetro novo sem nome aqui falha o teste
  if (ConversationsService.length !== ORDEM.length) throw new Error(`ConversationsService tem ${ConversationsService.length} dependências; atualize ORDEM em test/helpers/conversations-service.ts`);
  const args = ORDEM.map((n) => deps[n] ?? {}) as unknown as Deps;
  return new ConversationsService(...args);
}

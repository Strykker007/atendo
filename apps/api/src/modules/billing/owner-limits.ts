import { PLAN_FEATURES, type PlanLimits } from '@atendo/shared';

/** Base para empresa de dono sem assinatura: só os campos obrigatórios, o resto vem de `ownerLimits`. */
const NO_PLAN: PlanLimits = {
  maxNumbers: 0,
  maxAgents: 0,
  includedMessagesMonth: 0,
  includedTemplatesMonth: 0,
  overagePricePerMessage: null,
  overagePricePerTemplate: null,
  hardLimit: true,
  graceDays: 5,
};

/**
 * Empresa de um dono do sistema (docs/donos-do-sistema.md#acesso-amplo): todos os recursos e nenhum
 * limite de quantidade nem de quota de envio, qualquer que seja o plano. **IA não**: as interações
 * e análises incluídas e o teto de custo são os do plano; passou, paga com o saldo de IA como
 * qualquer cliente — IA tem custo por uso e não sai de graça nem para o dono (09/12/2026).
 */
export function ownerLimits(base: PlanLimits | null): PlanLimits {
  return {
    ...(base ?? NO_PLAN),
    maxNumbers: null,
    maxAgents: null,
    maxFlows: null,
    maxQuickReplies: null,
    maxCompanies: null,
    includedMessagesMonth: null,
    includedConversationsMonth: null,
    includedTemplatesMonth: null,
    hardLimit: false,
    features: [...PLAN_FEATURES],
  };
}

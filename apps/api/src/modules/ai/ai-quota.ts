import type { PlanLimits } from '@atendo/shared';

export interface AiQuotaDecision {
  ok: boolean;
  reason?: string;
  /**
   * Legado: excedente de IA na fatura. Não existe mais — nunca foi faturado (o `overageAmount` só
   * soma mensagens e templates). Passou do incluído, só o saldo de IA pré-pago libera.
   */
  overage?: boolean;
}

export interface AiUsageSnapshot {
  /** interações já usadas no mês */
  interactions: number;
  /** custo real acumulado no mês, em BRL */
  costBrl: number;
}

/**
 * Decide se o tenant pode fazer mais uma chamada de IA. Puro.
 *
 * Duas travas diferentes de propósito: a **quota** protege o cliente de uma fatura
 * surpresa; o **teto de custo** protege você. Mensagem tem custo previsível por unidade;
 * IA não — um fluxo mal feito pode chamar o modelo em loop.
 */
export function decideCanUseAi(
  plan: { limits: PlanLimits; status: string } | null,
  used: AiUsageSnapshot,
): AiQuotaDecision {
  if (!plan) return { ok: false, reason: 'Sem assinatura ativa' };
  if (plan.status === 'suspended' || plan.status === 'canceled') return { ok: false, reason: 'Assinatura suspensa' };

  const cap = plan.limits.aiMonthlyCostCap ?? 0;
  if (cap > 0 && used.costBrl >= cap) {
    return { ok: false, reason: 'Teto de gasto com IA do mês atingido. Fale com o suporte para aumentar.' };
  }

  const included = plan.limits.includedAiInteractionsMonth ?? 0;

  // `overagePricePerAiInteraction` é ignorado de propósito: excedente pós-pago de IA nunca entrou
  // na fatura, então liberava IA de graça. Passou do incluído → saldo de IA (decideWithCredit).
  if (used.interactions < included) return { ok: true };
  return {
    ok: false,
    reason: included
      ? `Limite de interações de IA do plano atingido (${included}/mês)`
      : 'IA não incluída no seu plano',
  };
}

/** Faixas do orçamento da plataforma que disparam alerta por e-mail (uma vez por mês cada). */
export const PLATFORM_ALERT_LEVELS = [50, 80, 100] as const;

/**
 * Orçamento global de IA: o gasto de **todos** os tenants somados contra o crédito da conta
 * do fornecedor. Puro. `budgetBrl` 0 = sem orçamento (não bloqueia nem alerta).
 *
 * É a trava que protege o dono da chave: o teto por tenant não impede que 200 clientes,
 * cada um dentro do próprio teto, somem uma fatura que ninguém planejou.
 */
export function platformBudgetStatus(spentBrl: number, budgetBrl: number) {
  if (!budgetBrl) return { blocked: false, level: null as number | null };
  const pct = (spentBrl / budgetBrl) * 100;
  const level = [...PLATFORM_ALERT_LEVELS].reverse().find((l) => pct >= l) ?? null;
  return { blocked: pct >= 100, level };
}

/**
 * IA da plataforma com o **saldo de IA** pré-pago (docs/15-ia.md#saldo-de-ia). Puro. Ordem:
 * incluído no plano → saldo → excedente na fatura → bloqueia. O saldo passa por cima do teto de
 * gasto e da quota (o cliente já pagou), mas não de assinatura suspensa/cancelada.
 */
export function decideWithCredit(
  plan: Parameters<typeof decideCanUseAi>[0],
  used: AiUsageSnapshot,
  balanceBrl: number,
): AiQuotaDecision & { credit?: boolean } {
  const base = decideCanUseAi(plan, used);
  if (base.ok && !base.overage) return base;
  if (!plan || plan.status === 'suspended' || plan.status === 'canceled') return base;
  if (balanceBrl > 0) return { ok: true, credit: true };
  if (base.ok) return base;
  return { ok: false, reason: `${base.reason}. Compre saldo de IA em Plano e uso para continuar.` };
}

/** Quanto sai do saldo: custo real × (1 + margem%). Arredondado em 6 casas, como o ledger. */
export const creditCharge = (costBrl: number, markupPct: number) => Math.round(costBrl * (1 + Math.max(0, markupPct) / 100) * 1e6) / 1e6;

/**
 * IA de vendas, análise automática (docs/ia-vendas.md#cota-e-saldo). Puro. Ordem: incluídas no plano →
 * saldo de IA (custo real × margem) → pausa. Nunca vira excedente na fatura nem passa por conta da
 * plataforma: o que não está pago não roda.
 */
export function decideSalesAnalysis(plan: { limits: PlanLimits; status: string } | null, used: number, balanceBrl: number): AiQuotaDecision & { credit?: boolean } {
  if (!plan) return { ok: false, reason: 'Sem assinatura ativa' };
  if (plan.status === 'suspended' || plan.status === 'canceled') return { ok: false, reason: 'Assinatura suspensa' };
  if (used < (plan.limits.includedSalesAnalysesMonth ?? 0)) return { ok: true };
  if (balanceBrl > 0) return { ok: true, credit: true };
  return { ok: false, reason: 'Análises da IA de vendas do mês esgotadas. Compre saldo de IA em Plano e uso para continuar.' };
}

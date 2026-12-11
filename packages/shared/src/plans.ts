export const BillingModel = { FIXED: 'fixed', USAGE: 'usage', HYBRID: 'hybrid' } as const;
export type BillingModel = (typeof BillingModel)[keyof typeof BillingModel];

/** Unidade cobrada do cliente. Mensagem é previsível; conversa é como a Meta cobra. */
export const BillingUnit = { MESSAGES: 'messages', CONVERSATIONS: 'conversations' } as const;
export type BillingUnit = (typeof BillingUnit)[keyof typeof BillingUnit];
export const BILLING_UNIT_LABEL: Record<BillingUnit, string> = { messages: 'mensagens enviadas', conversations: 'conversas' };

/**
 * Modalidade de cobrança do plano. `free` = sem gateway nem fatura (cortesia, degustação,
 * freemium); `custom` = valor negociado e cobrado por fora do Stripe (o dono atribui à mão).
 */
export const BillingCycle = { FREE: 'free', MONTHLY: 'monthly', YEARLY: 'yearly', CUSTOM: 'custom' } as const;
export type BillingCycle = (typeof BillingCycle)[keyof typeof BillingCycle];
export const BILLING_CYCLE_LABEL: Record<BillingCycle, string> = { free: 'Gratuito', monthly: 'Mensal', yearly: 'Anual', custom: 'Personalizado' };
/** Só estas modalidades viram preço recorrente no Stripe e podem ir para o checkout. */
export const isStripeBillable = (cycle: BillingCycle) => cycle === 'monthly' || cycle === 'yearly';

/** Limites de um plano. Vive em jsonb para você criar planos sem migration. */
export interface PlanLimits {
  /** números de WhatsApp (conexões). `null` = ilimitado */
  maxNumbers: number | null;
  /** atendentes/gerentes ativos. `null` = ilimitado */
  maxAgents: number | null;
  /** fluxos ATIVOS ao mesmo tempo (rascunho desativado não conta). Ausente/`null` = ilimitado */
  maxFlows?: number | null;
  /** respostas rápidas cadastradas. Ausente/`null` = ilimitado */
  maxQuickReplies?: number | null;
  /** empresas/unidades cadastradas (docs/empresas.md). Ausente/`null` = ilimitado */
  maxCompanies?: number | null;
  /**
   * Qual unidade conta para a quota deste plano. Ausente = `messages` (planos antigos).
   * O ledger registra **as duas** sempre; isto decide qual limita e qual vira excedente.
   */
  billingUnit?: BillingUnit;
  /** mensagens ENVIADAS incluídas/mês (o que gera custo/infra). `null` = ilimitado */
  includedMessagesMonth: number | null;
  /**
   * conversas incluídas/mês — uma conversa é uma janela de 24h com o mesmo contato.
   * `null` = ilimitado; **ausente = 0** (planos antigos, que limitavam por mensagem)
   */
  includedConversationsMonth?: number | null;
  overagePricePerConversation?: number | null;
  /**
   * templates Meta incluídos/mês. `null` = ilimitado — cuidado: cada template custa à Meta,
   * então ilimitado em plano fixo é custo sem teto
   */
  includedTemplatesMonth: number | null;
  /** null = bloqueia ao estourar; número = cobra excedente por mensagem */
  overagePricePerMessage: number | null;
  overagePricePerTemplate: number | null;
  hardLimit: boolean;
  /** dias de tolerância após falha de pagamento antes de suspender */
  graceDays: number;
  /** Funcionalidades plugáveis liberadas neste plano (ex.: 'flows'). Ausente = nenhuma. */
  features?: PlanFeature[];
  // ---- IA (opcional: planos antigos no banco não têm estes campos) ----
  /** interações de IA incluídas/mês. Ausente ou 0 = nenhuma */
  includedAiInteractionsMonth?: number;
  /** null/ausente = bloqueia ao estourar; número = cobra excedente por interação */
  overagePricePerAiInteraction?: number | null;
  /**
   * Teto de custo REAL de IA no mês (BRL). Corta o uso mesmo que o cliente esteja pagando
   * excedente — diferente de mensagem, a IA pode entrar em loop e queimar dinheiro em minutos.
   */
  aiMonthlyCostCap?: number;
  /**
   * IA de vendas (docs/ia-vendas.md#cota-e-saldo): análises automáticas incluídas no mês. Passou,
   * cada análise sai do saldo de IA comprado (custo real × margem); sem saldo, a análise automática
   * pausa até virar o mês. Ausente = 0 (só com saldo). Não tem "ilimitado".
   */
  includedSalesAnalysesMonth?: number;
}

export const PlanFeature = { FLOWS: 'flows', SCHEDULING: 'scheduling', AI_FLOWS: 'ai_flows', AI_COPILOT: 'ai_copilot', CAMPAIGNS: 'campaigns', PROACTIVE_MESSAGING: 'proactive_messaging', CONSULTANT_RANKING: 'consultant_ranking', SATISFACTION_SURVEYS: 'satisfaction_surveys', PIX_PAYMENTS: 'pix_payments', GROUPS_INBOX: 'groups_inbox', DAILY_REPORT: 'daily_report', TICKETS: 'tickets', AI_OWN_KEY: 'ai_own_key', SALES_AI: 'sales_ai', AI_TRANSCRIBE: 'ai_transcribe', AI_VISION: 'ai_vision' } as const;
export type PlanFeature = (typeof PlanFeature)[keyof typeof PlanFeature];
/** Lista fechada, para validar o que vem do formulário de planos. */
export const PLAN_FEATURES = Object.values(PlanFeature);

export const PLAN_FEATURE_LABEL: Record<PlanFeature, string> = {
  flows: 'Fluxos de automação',
  scheduling: 'Agendamento',
  ai_flows: 'IA nos fluxos',
  ai_copilot: 'Copiloto de IA',
  campaigns: 'Transmissão em massa',
  /** falar com quem não escreveu nas últimas 24h — só pelo número oficial (docs/envio.md#envio-frio) */
  proactive_messaging: 'Mensagem ativa (número oficial)',
  /** ranking de consultores + metas mensais (docs/metas.md) */
  consultant_ranking: 'Ranking e metas de consultores',
  /** pesquisa no encerramento + relatório (docs/pesquisa-de-satisfacao.md) */
  satisfaction_surveys: 'Pesquisa de satisfação (CSAT/NPS)',
  /** Pix com valor no orçamento, baixa automática pelo webhook do Asaas da empresa (docs/orcamentos.md#pix-automático) */
  pix_payments: 'Pix automático no orçamento (Asaas)',
  /** grupos marcados "Mostrar nas conversas" entram no painel como chat livre (docs/grupos.md#grupos-nas-conversas) */
  groups_inbox: 'Grupos nas conversas',
  /** e-mail diário com o resumo do dia anterior e o ranking da equipe para quem marcar (docs/relatorio-diario.md) */
  daily_report: 'Relatório diário por e-mail',
  /** tickets internos entre setores, com espera por motivo externo (docs/tickets.md) */
  tickets: 'Tickets internos',
  /** a empresa usa a própria chave da OpenAI/Anthropic: uso fora da cota e do teto, pago direto ao fornecedor (docs/15-ia.md#chave-própria-do-cliente) */
  ai_own_key: 'Chave de IA própria',
  /** classifica o cliente a cada mensagem, dica ao vendedor e confere o "comprou" no encerramento (docs/ia-vendas.md) */
  sales_ai: 'IA de vendas',
  /** botão "Transcrever" nos áudios do chat, sob demanda; conta como interação de IA (docs/transcricao-de-audio.md) */
  ai_transcribe: 'Transcrição de áudio',
  /** a IA (agente, IA de vendas, Argumentar) entende as fotos que o cliente manda; 1 interação por foto (docs/agente-ia.md#fotos-do-cliente) */
  ai_vision: 'Leitura de fotos pela IA',
};

/**
 * Recurso que exige outro no mesmo plano. A IA que lê a conversa (agente no fluxo, IA de vendas)
 * precisa entender áudio: sem a transcrição ela fica surda ao cliente que manda áudio, e o cliente
 * só descobriria tentando (decisão de 10/12/2026, docs/transcricao-de-audio.md#transcrição-automática-para-a-ia).
 */
export const PLAN_FEATURE_REQUIRES: Partial<Record<PlanFeature, PlanFeature[]>> = {
  ai_flows: ['ai_transcribe'],
  sales_ai: ['ai_transcribe'],
};

/** Lista de recursos com os exigidos incluídos (vale para o plano, o personalizado e a tela de planos). */
export function withRequiredFeatures(features: readonly PlanFeature[] = []): PlanFeature[] {
  const out = new Set(features);
  for (const f of features) for (const r of PLAN_FEATURE_REQUIRES[f] ?? []) out.add(r);
  return [...out];
}

/** Recursos marcados que exigem `feature` (para travar a caixa na tela de planos). */
export function featureRequiredBy(feature: PlanFeature, features: readonly PlanFeature[]): PlanFeature[] {
  return features.filter((f) => PLAN_FEATURE_REQUIRES[f]?.includes(feature));
}

/** Limites de quantidade checados na criação/ativação (ver `PlanLimitGuard` na API). */
export type CountLimit = 'maxNumbers' | 'maxAgents' | 'maxFlows' | 'maxQuickReplies' | 'maxCompanies';
export const COUNT_LIMIT_LABEL: Record<CountLimit, string> = { maxNumbers: 'números de WhatsApp', maxAgents: 'usuários', maxFlows: 'fluxos ativos', maxQuickReplies: 'respostas rápidas', maxCompanies: 'empresas' };
/** Teto do limite; `null` = ilimitado. Campo ausente (plano antigo) também é ilimitado. */
export const countLimit = (limits: PlanLimits, key: CountLimit): number | null => {
  const v = limits[key];
  return v === undefined || v === null ? null : Number(v);
};

export const USAGE_ALERT_THRESHOLDS = [0.8, 1.0] as const;

/**
 * Limites que o dono pode personalizar por cliente, por cima do plano base
 * (docs/05-planos-e-cobranca.md#personalização-por-cliente). Regras de cobrança (excedente,
 * hardLimit, carência) ficam de fora de propósito: mexer nelas por cliente é criar outro plano.
 */
export const OVERRIDABLE_LIMITS = [
  'maxNumbers', 'maxAgents', 'maxFlows', 'maxQuickReplies', 'maxCompanies',
  'includedMessagesMonth', 'includedConversationsMonth', 'includedTemplatesMonth', 'includedAiInteractionsMonth', 'includedSalesAnalysesMonth',
] as const;
export type OverridableLimit = (typeof OVERRIDABLE_LIMITS)[number];
export const OVERRIDABLE_LIMIT_LABEL: Record<OverridableLimit, string> = {
  maxNumbers: 'Números de WhatsApp',
  maxAgents: 'Usuários (atendentes/gerentes)',
  maxFlows: 'Fluxos ativos',
  maxQuickReplies: 'Respostas rápidas',
  maxCompanies: 'Empresas',
  includedMessagesMonth: 'Mensagens enviadas/mês',
  includedConversationsMonth: 'Conversas/mês',
  includedTemplatesMonth: 'Templates/mês',
  includedAiInteractionsMonth: 'Interações de IA/mês',
  includedSalesAnalysesMonth: 'Análises da IA de vendas/mês',
};
/** Só as chaves presentes sobrescrevem o plano; `null` = ilimitado. `features` substitui a lista inteira. */
export type PlanLimitsOverride = { [K in OverridableLimit]?: number | null } & { features?: PlanFeature[] };

/** Limites efetivos: plano base com a personalização por cima. Puro (API e tela usam o mesmo). */
export function mergeLimits(base: PlanLimits, override: PlanLimitsOverride | null | undefined): PlanLimits {
  if (!override) return base;
  const out: PlanLimits = { ...base };
  for (const k of OVERRIDABLE_LIMITS) {
    if (!(k in override)) continue;
    const v = override[k];
    // IA não tem "ilimitado" (o teto de custo é que protege); null vira 0 = sem IA
    if (k === 'includedAiInteractionsMonth' || k === 'includedSalesAnalysesMonth') out[k] = v ?? 0;
    else (out as unknown as Record<string, number | null>)[k] = v ?? null;
  }
  if (override.features) out.features = [...override.features];
  return out;
}

/**
 * IA de vendas no Atendo (docs/ia-vendas.md): como a IA lê o cliente da conversa e a conferência
 * do "comprou" no encerramento. Os valores são fechados: a API recusa o que a IA devolver fora deles.
 */
export const SALES_INTENTS = ['browsing', 'comparing', 'ready', 'post_sale', 'complaint', 'other'] as const;
export type SalesIntent = (typeof SALES_INTENTS)[number];
export const SALES_INTENT_LABEL: Record<SalesIntent, string> = {
  browsing: 'Pesquisando',
  comparing: 'Comparando',
  ready: 'Pronto para comprar',
  post_sale: 'Pós-venda',
  complaint: 'Reclamação',
  other: 'Outro assunto',
};

export const SALES_TEMPERATURES = ['hot', 'warm', 'cooling', 'cold'] as const;
export type SalesTemperature = (typeof SALES_TEMPERATURES)[number];
export const SALES_TEMPERATURE_LABEL: Record<SalesTemperature, string> = {
  hot: 'Quente',
  warm: 'Morno',
  cooling: 'Esfriando',
  cold: 'Frio',
};

export const SALES_OBJECTIONS = ['price', 'deadline', 'trust', 'thinking', 'other'] as const;
export type SalesObjection = (typeof SALES_OBJECTIONS)[number];
export const SALES_OBJECTION_LABEL: Record<SalesObjection, string> = {
  price: 'Preço',
  deadline: 'Prazo/entrega',
  trust: 'Confiança',
  thinking: '"Vou pensar"',
  other: 'Outra',
};

export const SALES_PROFILES = ['price', 'hurry', 'technical', 'undecided'] as const;
export type SalesProfile = (typeof SALES_PROFILES)[number];
export const SALES_PROFILE_LABEL: Record<SalesProfile, string> = {
  price: 'Sensível a preço',
  hurry: 'Com pressa',
  technical: 'Técnico',
  undecided: 'Indeciso',
};

export interface SalesSignal {
  conversationId: string;
  intent: SalesIntent;
  temperature: SalesTemperature;
  objection: SalesObjection | null;
  profile: SalesProfile | null;
  reason: string;
  tip: string | null;
  updatedAt: string;
}

/** Veredito da conferência do "comprou" (docs/ia-vendas.md#conferência-do-comprou). */
export const SALE_VERDICTS = ['confirmed', 'doubtful', 'no_purchase'] as const;
export type SaleVerdict = (typeof SALE_VERDICTS)[number];
export const SALE_VERDICT_LABEL: Record<SaleVerdict, string> = {
  confirmed: 'Compra confirmada',
  doubtful: 'Compra duvidosa',
  no_purchase: 'Sem sinal de compra',
};

export interface SaleCheckView {
  id: string;
  conversationId: string;
  contactName: string | null;
  sellerId: string | null;
  sellerName: string | null;
  closedAt: string;
  value: number | null;
  verdict: SaleVerdict;
  source: 'budget' | 'ai';
  reason: string;
  evidence: string | null;
  reviewedAt: string | null;
  reviewedByName: string | null;
  reviewDecision: 'confirmed' | 'rejected' | null;
  reviewNote: string | null;
}

/**
 * Quem vê a classificação de uma conversa: o vendedor dono dela e quem está acima dele — quem vê os
 * atendimentos da equipe (`conversations.view_all`, já limitado pela árvore de departamentos) e o
 * admin. Conversa sem dono: só quem está acima.
 */
export function canSeeSalesSignal(v: { id: string; role: string; permissions?: readonly string[] }, assigneeId: string | null | undefined) {
  if (v.role === 'super_admin' || v.role === 'tenant_admin') return true;
  if (v.permissions?.includes('conversations.view_all')) return true;
  return !!assigneeId && assigneeId === v.id;
}

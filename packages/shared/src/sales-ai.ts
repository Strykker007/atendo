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

/**
 * Metodologia: as etapas da venda no varejo (docs/ia-vendas.md#metodologia). A IA diz em que etapa a
 * conversa está e o que o vendedor pulou; a dica e a ajuda puxam para a próxima etapa.
 */
export const SALES_STAGES = ['approach', 'discovery', 'presentation', 'objection', 'closing', 'after_sale'] as const;
export type SalesStage = (typeof SALES_STAGES)[number];
export const SALES_STAGE_LABEL: Record<SalesStage, string> = {
  approach: 'Abordagem',
  discovery: 'Sondagem',
  presentation: 'Apresentação',
  objection: 'Objeção',
  closing: 'Fechamento',
  after_sale: 'Pós-venda',
};

/** Como o vendedor está tratando o cliente (só mensagens escritas por uma pessoa, não as automáticas). */
export const SELLER_TONES = ['cordial', 'neutral', 'rude'] as const;
export type SellerTone = (typeof SELLER_TONES)[number];
export const SELLER_TONE_LABEL: Record<SellerTone, string> = {
  cordial: 'Cordial',
  neutral: 'Seco',
  rude: 'Grosseiro',
};

/** Termômetro de quanto o vendedor fala: respostas secas que não conduzem, na medida, ou textão. */
export const SELLER_TALK = ['too_little', 'balanced', 'too_much'] as const;
export type SellerTalk = (typeof SELLER_TALK)[number];
export const SELLER_TALK_LABEL: Record<SellerTalk, string> = {
  too_little: 'Fala de menos',
  balanced: 'Na medida',
  too_much: 'Fala demais',
};

export interface SalesSignal {
  conversationId: string;
  intent: SalesIntent;
  temperature: SalesTemperature;
  objection: SalesObjection | null;
  profile: SalesProfile | null;
  reason: string;
  tip: string | null;
  /** etapa da venda em que a conversa está (null nas classificações antigas) */
  stage: SalesStage | null;
  /** avaliação do vendedor: null enquanto nenhuma pessoa respondeu */
  sellerTone: SellerTone | null;
  sellerTalk: SellerTalk | null;
  /** por que o termômetro deu isso (régua objetiva): "3 mensagens seguidas sem o cliente responder" */
  sellerTalkWhy: string | null;
  /** o que melhorar, citando a fala do vendedor */
  sellerNote: string | null;
  /** próxima mensagem pronta para o vendedor revisar ("Usar no campo"); null = nada a mandar agora */
  suggestedReply: string | null;
  /** maior espera do cliente por uma resposta da loja neste atendimento, em minutos */
  slowestReplyMin: number | null;
  updatedAt: string;
}

/** "Pedir ajuda à IA" (docs/ia-vendas.md#pedir-ajuda): o que fazer e a mensagem pronta para revisar. */
export interface SalesHelp {
  advice: string;
  message: string;
}

/** Uma troca anterior da conversa com a IA — o vendedor continua de onde parou. */
export interface SalesHelpTurn {
  question: string;
  advice: string;
}

/**
 * Consumo da IA no mês (docs/ia-vendas.md#consumo). `costBrl`/`costCapBrl`/`sales` só para quem
 * acompanha a equipe; o vendedor vê as interações (o "Pedir ajuda" gasta delas).
 */
export interface SalesAiUsage {
  period: string;
  interactions: { used: number; included: number; overageAllowed: boolean };
  /**
   * análises automáticas (docs/ia-vendas.md#cota-e-saldo): `paused` = acabaram as incluídas e não há
   * saldo — a análise automática parou até virar o mês ou comprar saldo
   */
  analyses: { used: number; included: number; paused: boolean };
  /** saldo de IA comprado (R$) e quantas análises ele paga, pelo custo médio */
  creditBalanceBrl?: number;
  analysesWithCredit?: number;
  /** custo real médio de uma análise neste mês (R$); null = nenhuma ainda */
  avgAnalysisCostBrl?: number | null;
  costBrl?: number;
  /** teto de gasto do mês; 0 = sem teto */
  costCapBrl?: number;
  sales?: Record<'signal' | 'check' | 'help', { count: number; tokens: number; costBrl: number }>;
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

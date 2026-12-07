import { IsArray, IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { PLAN_FEATURES, type BillingCycle } from '@atendo/shared';

/**
 * Limites de um plano. Espelha `PlanLimits` (packages/shared) com validação — isto vem de
 * formulário, e um `includedMessagesMonth` como texto viraria quota quebrada no meio do mês.
 */
class PlanLimitsDto {
  /** `null` = ilimitado (vale para os quatro limites de quantidade) */
  @IsOptional() @IsInt() @Min(0) @Max(1000) maxNumbers: number | null;
  @IsOptional() @IsInt() @Min(0) @Max(1000) maxAgents: number | null;
  @IsOptional() @IsInt() @Min(0) @Max(10_000) maxFlows?: number | null;
  @IsOptional() @IsInt() @Min(0) @Max(100_000) maxQuickReplies?: number | null;
  @IsOptional() @IsInt() @Min(0) @Max(1000) maxCompanies?: number | null;
  @IsOptional() @IsIn(['messages', 'conversations']) billingUnit?: 'messages' | 'conversations';
  /** incluídos/mês: `null` = ilimitado */
  @IsOptional() @IsInt() @Min(0) includedMessagesMonth: number | null;
  @IsOptional() @IsInt() @Min(0) includedConversationsMonth?: number | null;
  @IsOptional() @IsInt() @Min(0) includedTemplatesMonth: number | null;
  @IsOptional() @IsNumber() @Min(0) overagePricePerMessage?: number | null;
  @IsOptional() @IsNumber() @Min(0) overagePricePerTemplate?: number | null;
  @IsOptional() @IsNumber() @Min(0) overagePricePerConversation?: number | null;
  @IsBoolean() hardLimit: boolean;
  @IsInt() @Min(0) @Max(60) graceDays: number;
  @IsOptional() @IsArray() @IsIn(PLAN_FEATURES, { each: true }) features?: string[];
  @IsOptional() @IsInt() @Min(0) includedAiInteractionsMonth?: number;
  /** IA de vendas: análises automáticas incluídas/mês (docs/ia-vendas.md#cota-e-saldo) */
  @IsOptional() @IsInt() @Min(0) includedSalesAnalysesMonth?: number;
  @IsOptional() @IsNumber() @Min(0) overagePricePerAiInteraction?: number | null;
  @IsOptional() @IsNumber() @Min(0) aiMonthlyCostCap?: number;
}

/** O que acontece com quem já assina quando o preço muda. */
class ApplyToExistingDto {
  @IsIn(['never', 'scheduled', 'now']) mode: 'never' | 'scheduled' | 'now';
  /** aviso prévio, em dias, quando `scheduled` */
  @IsOptional() @IsInt() @Min(0) @Max(365) days?: number;
}

export class PlanDto {
  @IsString() @MaxLength(40) name: string;
  @IsNumber() @Min(0) @Max(99_999) priceMonth: number;
  /** valor anual, só lido com `billingCycle = yearly` */
  @IsOptional() @IsNumber() @Min(0) @Max(999_999) priceYear?: number | null;
  /** gratuito: sem gateway nem fatura; o mesmo que `billingCycle = free` */
  @IsOptional() @IsBoolean() isFree?: boolean;
  @IsOptional() @IsIn(['free', 'monthly', 'yearly', 'custom']) billingCycle?: BillingCycle;
  /** dias de gratuidade; ausente/null em plano gratuito = permanente */
  @IsOptional() @IsInt() @Min(1) @Max(3650) durationDays?: number | null;
  /** custo estimado para servir um cliente deste plano por mês */
  @IsOptional() @IsNumber() @Min(0) @Max(99_999) costMonth?: number;
  @IsIn(['fixed', 'usage', 'hybrid']) billingModel: 'fixed' | 'usage' | 'hybrid';
  @ValidateNested() @Type(() => PlanLimitsDto) limits: PlanLimitsDto;
  @IsOptional() @IsBoolean() isActive?: boolean;
  /** só é lido quando o preço muda; ausente = mantém quem já assina no preço atual */
  @IsOptional() @ValidateNested() @Type(() => ApplyToExistingDto) applyToExisting?: ApplyToExistingDto;
}

export class CheckoutDto {

  @IsUUID() planId: string;
}

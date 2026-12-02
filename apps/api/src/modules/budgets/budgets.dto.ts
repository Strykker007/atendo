import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsBoolean, IsDate, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUrl, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { BUDGET_MAX_HOURS, BUDGET_MAX_ITEMS, BUDGET_VALIDITY, type BudgetStatus, type BudgetValidity } from '@atendo/shared';


class BudgetItemDto {
  @IsString() @MaxLength(120) name: string;
  @IsOptional() @IsString() @MaxLength(120) dosage?: string;
  @IsInt() @Min(1) @Max(9999) quantity: number;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(1_000_000) unitPrice: number;
}

export class CreateBudgetDto {
  @ValidateNested({ each: true }) @Type(() => BudgetItemDto) @ArrayMinSize(1) @ArrayMaxSize(BUDGET_MAX_ITEMS) items: BudgetItemDto[];
  /** chave Pix cadastrada da empresa — copiada para o orçamento */
  @IsOptional() @IsString() pixKeyId?: string;
  @IsOptional() @IsUrl({ protocols: ['https'], require_protocol: true }) @MaxLength(500) paymentUrl?: string;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
  /** validade da tela (`BUDGET_VALIDITY`); ganha de `validHours`. Nenhum dos dois = até o fim do dia */
  @IsOptional() @IsIn(BUDGET_VALIDITY) validity?: BudgetValidity;
  @IsOptional() @IsInt() @Min(1) @Max(BUDGET_MAX_HOURS) validHours?: number;
  /** Pix automático: cobrança no Asaas da empresa, baixa pelo webhook (recurso `pix_payments`) */
  @IsOptional() @IsBoolean() autoPix?: boolean;
  /** CPF/CNPJ de quem paga (o Asaas exige). Ausente = o da ficha do contato; informado = grava na ficha */
  @IsOptional() @IsString() @MaxLength(20) cpfCnpj?: string;
  /** orçamento por texto: fica esperando a aprovação do cliente, sem link (e sem cobrança) até `approve` */
  @IsOptional() @IsBoolean() quote?: boolean;
  /** desconto em R$ sobre a soma dos itens (o total já sai descontado) */
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(10_000_000) discount?: number;
  /** desconto em %: ganha de `discount` (o valor em R$ sai daqui sobre a soma dos itens) */
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) @Max(99.99) discountPercent?: number;
}

export class ApproveBudgetDto {
  /** false = cliente paga em cartão ou dinheiro: aprova sem gerar o Pix automático (o link não é enviado) */
  @IsOptional() @IsBoolean() link?: boolean;
}

export class UpdateBudgetDto {
  /** atendente confirma o pagamento (ou desfaz, voltando a pendente); EXPIRED descarta orçamento ainda sem aprovação */
  @IsIn(['PENDING', 'PAID', 'EXPIRED']) status: 'PENDING' | 'PAID' | 'EXPIRED';
}

export class ListBudgetsDto {
  @IsOptional() @IsIn(['PENDING', 'PAID', 'EXPIRED', 'REFUNDED']) status?: BudgetStatus;
  /** `auto` = Pix automático (Asaas); `fora` = chave/link + comprovante/marcado à mão */
  @IsOptional() @IsIn(['auto', 'fora']) via?: 'auto' | 'fora';
  @IsOptional() @IsString() userId?: string;
  /** período pela criação do orçamento (ISO; `to` exclusivo) */
  @IsOptional() @Type(() => Date) @IsDate() from?: Date;
  @IsOptional() @Type(() => Date) @IsDate() to?: Date;
  @IsOptional() @IsString() @MaxLength(100) search?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
}

import { IsNumber, IsOptional, Max, Min } from 'class-validator';


export class BudgetDto {
  /** orçamento mensal em reais; null/0 = sem orçamento (sem aviso) */
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(10_000_000) budget?: number | null;
}

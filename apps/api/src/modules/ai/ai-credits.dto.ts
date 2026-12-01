import { IsBoolean, IsNumber, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

export const AI_CREDIT_MIN = 10;

export const AI_CREDIT_MAX = 5000;

export class PurchaseDto {
  @IsNumber() @Min(AI_CREDIT_MIN) @Max(AI_CREDIT_MAX) amountBrl: number;
  @IsOptional() @IsString() @MaxLength(20) document?: string;
}

export class AutoUseDto {
  @IsBoolean() autoUseOnFreeLimit: boolean;
}

export class MarkupDto {
  @IsNumber() @Min(0) @Max(1000) markupPct: number;
}

export class GrantDto {
  @IsNumber() @Min(-AI_CREDIT_MAX) @Max(AI_CREDIT_MAX) amountBrl: number;
  @IsOptional() @IsString() @MaxLength(200) note?: string;
}

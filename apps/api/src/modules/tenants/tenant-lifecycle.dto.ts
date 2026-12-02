import { IsBoolean, IsOptional } from 'class-validator';


export class DeactivateDto {
  /** o dono confirmou: cancela também a assinatura no Asaas/Stripe */
  @IsOptional() @IsBoolean() cancelBilling?: boolean;
}

import { IsISO8601, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

export class TokenDto {
  @IsString() token: string;
}

export class CreateRequestDto extends TokenDto {
  @IsString() @MinLength(3) @MaxLength(300) reason: string;
  /** gestor que vai aprovar; ausente = qualquer um com `team.manage` */
  @IsOptional() @IsUUID() approverId?: string;
}

export class ApproveDto {
  /** até quando vale a liberação (dia + hora escolhidos pelo gestor) */
  @IsISO8601() validUntil: string;
}

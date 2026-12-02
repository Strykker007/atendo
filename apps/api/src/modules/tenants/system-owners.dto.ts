import { IsBoolean, IsEmail, IsIn, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

export class PromoteDto {
  @IsUUID() userId!: string;
}

export class InviteOwnerDto {
  @IsString() @MinLength(2) @MaxLength(80) name!: string;
  @IsEmail() email!: string;
}

export class LinkDto {
  @IsUUID() tenantId!: string;
  @IsIn(['tenant_admin', 'manager', 'agent']) role!: 'tenant_admin' | 'manager' | 'agent';
  /** atua como dono nesta empresa: ela ganha o acesso amplo (docs/donos-do-sistema.md#acesso-amplo) */
  @IsOptional() @IsBoolean() owner?: boolean;
}

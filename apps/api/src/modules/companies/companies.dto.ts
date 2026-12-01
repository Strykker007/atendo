import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';


export class CompanyDto {
  @IsString() @MaxLength(60) name: string;
  /** com ou sem pontuação; guardado só com dígitos */
  @IsOptional() @IsString() @MaxLength(20) cnpj?: string | null;
  @IsOptional() @IsString() @MaxLength(200) description?: string | null;
  /** números da empresa; ausente = não mexe. Substitui a lista inteira (número sai de outra empresa) */
  @IsOptional() @IsArray() @ArrayMaxSize(500) @IsUUID('4', { each: true }) numberIds?: string[];
  /** quem opera a empresa; ausente = não mexe. Substitui a lista inteira */
  @IsOptional() @IsArray() @ArrayMaxSize(500) @IsUUID('4', { each: true }) userIds?: string[];
}

/** Cobrança da empresa (docs/empresas.md#cobrança). Só o dono mexe. */
export class CompanyBillingDto {
  /** CONSOLIDATED_GROUP = herda a assinatura do cliente; INDIVIDUAL = assinatura própria */
  @IsIn(['INDIVIDUAL', 'CONSOLIDATED_GROUP']) billingType: 'INDIVIDUAL' | 'CONSOLIDATED_GROUP';
  /** ativa para cobrança: inativa não entra na conta do grupo nem gera vencimento */
  @IsOptional() @IsBoolean() isActive?: boolean;
  /** plano da assinatura própria; obrigatório na primeira vez em INDIVIDUAL */
  @IsOptional() @IsUUID() planId?: string;
  /** preço contratado (equivalente mensal); null = o do plano */
  @IsOptional() @IsNumber() @Min(0) @Max(99_999) priceMonth?: number | null;
  /** próximo vencimento, `AAAA-MM-DD` */
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) currentPeriodEnd?: string;
  @IsOptional() @IsIn(['trialing', 'active', 'past_due', 'suspended', 'canceled']) status?: 'trialing' | 'active' | 'past_due' | 'suspended' | 'canceled';
}

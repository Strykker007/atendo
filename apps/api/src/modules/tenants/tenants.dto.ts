import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsEmail, IsIn, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { TYPING_SPEED_KEYS, type TypingSpeed } from '@atendo/shared';


export class CreateTenantDto {
  @IsString() @MaxLength(80) name: string;
  @Matches(/^[a-z0-9-]{3,40}$/) slug: string;
  @IsUUID() planId: string;
  @IsEmail() adminEmail: string;
  @IsString() @MaxLength(80) adminName: string;
  /** Sem senha = o admin recebe convite por e-mail para definir a dele */
  @IsOptional() @IsString() @MinLength(8) adminPassword?: string;
  /**
   * Modelo de perfil (Farmácia, Clínica…). Ausente = o modelo marcado como padrão (se houver);
   * `null` = nenhum: só os três perfis do catálogo.
   */
  @IsOptional() @IsUUID() templateId?: string | null;
}

/** Dados cadastrais. String vazia limpa o campo. */
export class TenantProfileDto {
  @IsOptional() @IsString() @MaxLength(150) legalName?: string;
  /** CPF (11) ou CNPJ (14) — pontuação é removida antes de validar */
  @IsOptional() @IsString() @MaxLength(20) document?: string;
  @IsOptional() @IsString() @MaxLength(80) contactName?: string;
  @IsOptional() @IsString() @MaxLength(120) billingEmail?: string;
  @IsOptional() @IsString() @MaxLength(20) phone?: string;
  @IsOptional() @IsString() @MaxLength(10) zipCode?: string;
  @IsOptional() @IsString() @MaxLength(150) street?: string;
  @IsOptional() @IsString() @MaxLength(20) addressNumber?: string;
  @IsOptional() @IsString() @MaxLength(80) complement?: string;
  @IsOptional() @IsString() @MaxLength(80) district?: string;
  @IsOptional() @IsString() @MaxLength(80) city?: string;
  @IsOptional() @IsString() @MaxLength(2) state?: string;
  @IsOptional() @IsString() @MaxLength(2000) notes?: string;
}

export class UpdateTenantDto {
  @IsOptional() @IsString() @MaxLength(80) name?: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @IsUUID() planId?: string;
  @IsOptional() @IsIn(['trialing', 'active', 'past_due', 'suspended', 'canceled']) subscriptionStatus?: 'trialing' | 'active' | 'past_due' | 'suspended' | 'canceled';
  /** vencimento do plano (`AAAA-MM-DD`). Só para assinatura sem gateway: no Stripe/Asaas quem manda é o gateway */
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) currentPeriodEnd?: string;
  @IsOptional() @ValidateNested() @Type(() => TenantProfileDto) profile?: TenantProfileDto;
  /** INDIVIDUAL = preço cheio do plano; CONSOLIDATED_GROUP = plano × empresas ativas (docs/empresas.md#cobrança) */
  @IsOptional() @IsIn(['INDIVIDUAL', 'CONSOLIDATED_GROUP']) billingType?: 'INDIVIDUAL' | 'CONSOLIDATED_GROUP';
}

export class CreateAgentDto {
  @IsEmail() email: string;
  @IsString() @MaxLength(80) name: string;
  /** Opcional: com senha = cria direto (modo antigo); sem senha = manda convite por e-mail */
  @IsOptional() @IsString() @MinLength(8) password?: string;
  /** agent (padrão) ou manager */
  @IsOptional() @IsIn(['agent', 'manager']) role?: 'agent' | 'manager';
  /** Perfil escolhido para a pessoa. Ele decide as permissões; o papel técnico é derivado dele. */
  @IsOptional() @IsUUID() profileId?: string;
}

class BulkPersonDto {
  @IsEmail() @MaxLength(120) email: string;
  @IsString() @MinLength(1) @MaxLength(80) name: string;
  /** perfil desta pessoa; ausente = o `profileId` do lote */
  @IsOptional() @IsUUID() profileId?: string;
}

/** Várias pessoas de uma vez, cada uma no seu perfil, sempre por convite (docs/18-perfis-de-acesso.md#cadastro-em-massa). */
export class BulkAgentsDto {
  @IsOptional() @IsIn(['agent', 'manager']) role?: 'agent' | 'manager';
  @IsOptional() @IsUUID() profileId?: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => BulkPersonDto) people: BulkPersonDto[];
}

export class UpdateAgentDto {
  @IsOptional() @IsString() @MaxLength(80) name?: string;
  /** E-mail é o login (único na plataforma): trocar encerra as sessões da pessoa. */
  @IsOptional() @IsEmail() @MaxLength(120) email?: string;
  /** Só entre atendente e gerente, e só o admin da conta muda; admin não é promovido por aqui. */
  @IsOptional() @IsIn(['agent', 'manager']) role?: 'agent' | 'manager';
  @IsOptional() @IsBoolean() isActive?: boolean;
  /** Perfil de acesso; string vazia desvincula e volta ao padrão do papel. */
  @IsOptional() @IsString() profileId?: string;
  /** Números que a pessoa opera. Lista vazia = todos (ver number-scope.ts). */
  @IsOptional() @IsArray() @IsUUID('4', { each: true }) numberIds?: string[];
  /** Números em que a tela de conversas já abre filtrada (docs/18-perfis-de-acesso.md#número-padrão). Vazio = todos */
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsUUID('4', { each: true }) defaultNumberIds?: string[];
  /** Departamentos da pessoa (tela única de Acesso, docs/18-perfis-de-acesso.md#tela-de-acesso) */
  @IsOptional() @IsArray() @ArrayMaxSize(100) @IsUUID('4', { each: true }) departmentIds?: string[];
  /** Números em que a pessoa RECEBE atendimento automático (docs/distribuicao-por-numero.md). Só o admin da conta */
  @IsOptional() @IsArray() @ArrayMaxSize(100) @IsUUID('4', { each: true }) receiveNumberIds?: string[];
  /** Redefinir senha do atendente */
  @IsOptional() @IsString() @MinLength(8) password?: string;
  /** Velocidade do "digitando…" simulado das mensagens que ele não digitou (TYPING_SPEEDS) */
  @IsOptional() @IsIn(TYPING_SPEED_KEYS) typingSpeed?: TypingSpeed;
}

/** Gestão de clientes (super_admin) e de atendentes (tenant_admin). */
export class DefaultNumbersDto {
  @IsArray() @ArrayMaxSize(50) @IsUUID('4', { each: true }) numberIds!: string[];
}

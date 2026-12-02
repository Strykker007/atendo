import { ArrayMaxSize, IsArray, IsUUID, IsBoolean, IsEnum, IsInt, IsNumber, IsObject, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { NumberAttendanceMode, SendDelayProfile, WhatsAppProvider as ProviderKind } from '@prisma/client';
import { type SendLimits } from '@atendo/shared';

export class CreateNumberDto {
  @Matches(/^\+?[1-9]\d{7,14}$/) phone: string;
  @IsString() label: string;
  /** cor do canal no painel (#rrggbb) */
  @IsOptional() @Matches(/^#[0-9a-fA-F]{6}$/) color?: string;
  @IsEnum(ProviderKind) provider: ProviderKind;
  @IsObject() config: Record<string, unknown>;
}

/** Fim da janela da Meta (cadastro incorporado): código de 30 s + ids que a janela devolveu. */
export class MetaSignupDto {
  @IsString() @MaxLength(1024) code: string;
  @Matches(/^\d{5,25}$/) wabaId: string;
  /** coexistência: a janela pode devolver só a WABA */
  @IsOptional() @Matches(/^\d{5,25}$/) phoneNumberId?: string;
  @IsString() @MaxLength(60) label: string;
  /** manter o número no aplicativo WhatsApp Business do celular (coexistência) */
  @IsOptional() @IsBoolean() coexist?: boolean;
  @IsOptional() @Matches(/^#[0-9a-fA-F]{6}$/) color?: string;
  /** portfólio escolhido na janela (`business_id` do evento FINISH); sem ele, o dono da WABA */
  @IsOptional() @Matches(/^\d{5,25}$/) businessId?: string;
}

export class MetaRequestCodeDto {
  @IsEnum(['SMS', 'VOICE']) method: 'SMS' | 'VOICE';
}

export class MetaVerifyCodeDto {
  @Matches(/^\d{6}$/, { message: 'O código tem 6 números.' }) code: string;
}

export class SwitchProviderDto {
  @IsEnum(ProviderKind) provider: ProviderKind;
  @IsObject() config: Record<string, unknown>;
}

export class NumberReceiversDto {
  @IsArray() @ArrayMaxSize(500) @IsUUID('4', { each: true }) userIds!: string[];
}

/** Modo de atendimento em todos os números da conta (docs/contatos-isentos.md#modo-do-número). */
export class AttendanceModeAllDto {
  @IsEnum(NumberAttendanceMode) attendanceMode!: NumberAttendanceMode;
}

export class UpdateNumberDto {
  @IsOptional() @IsString() @MaxLength(60) label?: string;
  /** corrigir o telefone digitado errado (só QR Code: o da API oficial vem da Meta). Ao conectar, o WhatsApp informa o real e ele é gravado de novo */
  @IsOptional() @Matches(/^\+?[1-9]\d{7,14}$/, { message: 'Telefone inválido: use DDI + DDD + número, só dígitos' }) phone?: string;
  /** modo de atendimento (docs/contatos-isentos.md#modo-do-número). Só o admin da conta */
  @IsOptional() @IsEnum(NumberAttendanceMode) attendanceMode?: NumberAttendanceMode;
  @IsOptional() @Matches(/^#[0-9a-fA-F]{6}$/) color?: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
  /** reservado: só quem tem o número marcado em Equipe enxerga (docs/18-perfis-de-acesso.md#número-reservado). Só o admin da conta */
  @IsOptional() @IsBoolean() reserved?: boolean;
  /** departamento em que as conversas do número nascem (docs/departamentos.md#departamento-do-número); null tira. Só o admin da conta */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() defaultDepartmentId?: string | null;
  /** proteção contra bloqueio: ritmo de envio e teto diário */
  @IsOptional() @IsEnum(SendDelayProfile) sendDelay?: SendDelayProfile;
  @IsOptional() @IsInt() @Min(0) @Max(100_000) sendDailyLimit?: number;
  /** teto de transmissão por 24h (QR Code) — dono do sistema */
  @IsOptional() @IsInt() @Min(0) @Max(5_000) campaignDailyLimit?: number;
  /** `true` encerra o aquecimento (chip antigo que só é novo no Atendo). Não dá para religar. */
  @IsOptional() @IsBoolean() endWarmup?: boolean;
  /** limites da fila de envio (`Partial<SendLimits>`); campo ausente/null = padrão do provider. null limpa tudo */
  @IsOptional() @IsObject() sendLimits?: Partial<SendLimits> | null;
  /**
   * Custo mensal desta linha (servidor, chip, taxa do provider). É o que faz a margem por
   * cliente deixar de ser chute. Só o dono do sistema altera — para o cliente, o custo da
   * operação não é informação dele, e deixá-lo editável permitiria "zerar" o próprio custo.
   */
  @IsOptional() @IsNumber() @Min(0) @Max(99_999) infraCostMonth?: number;
}

export class ConnectDto {
  /** reconectar mesmo durante a pausa após queda forçada (o usuário confirmou o risco) */
  @IsOptional() @IsBoolean() force?: boolean;
}

export class CallMutesDto {
  @IsArray() @ArrayMaxSize(200) @IsUUID('all', { each: true }) numberIds: string[];
}

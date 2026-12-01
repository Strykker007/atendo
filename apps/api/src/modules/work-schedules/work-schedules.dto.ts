import { ArrayMaxSize, IsArray, IsEmail, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';


const TYPES = ['FIXED_12X36', 'COMMERCIAL_44H', 'CUSTOM'] as const;

type ScheduleType = (typeof TYPES)[number];

const HM = /^([01]\d|2[0-3]):[0-5]\d$/;

const YMD = /^\d{4}-\d{2}-\d{2}$/;

export class ScheduleDto {
  @IsString() @MinLength(1) @MaxLength(80) name: string;
  @IsIn(TYPES) type: ScheduleType;
  @Matches(HM) startTime: string;
  @Matches(HM) endTime: string;
  @IsOptional() @IsArray() @ArrayMaxSize(7) @IsInt({ each: true }) @Min(0, { each: true }) @Max(6, { each: true }) workDays?: number[];
  @IsOptional() @IsInt() @Min(0) @Max(168) restHours?: number;
  @IsOptional() @Matches(YMD) anchorDate?: string | null;
  @IsOptional() @IsInt() @Min(0) @Max(120) toleranceMinutes?: number;
  @IsOptional() @IsInt() @Min(0) @Max(30) exitGraceMinutes?: number;
}

export class UpdateScheduleDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(80) name?: string;
  @IsOptional() @IsIn(TYPES) type?: ScheduleType;
  @IsOptional() @Matches(HM) startTime?: string;
  @IsOptional() @Matches(HM) endTime?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(7) @IsInt({ each: true }) @Min(0, { each: true }) @Max(6, { each: true }) workDays?: number[];
  @IsOptional() @IsInt() @Min(0) @Max(168) restHours?: number;
  @IsOptional() @Matches(YMD) anchorDate?: string | null;
  @IsOptional() @IsInt() @Min(0) @Max(120) toleranceMinutes?: number;
  @IsOptional() @IsInt() @Min(0) @Max(30) exitGraceMinutes?: number;
}

export class AssignScheduleDto {
  /** null/ausente = tira da escala (sem trava de horário) */
  @IsOptional() @IsUUID() scheduleId?: string | null;
}

export class OverrideDto {
  @IsUUID() userId: string;
  /** por quantas horas a liberação vale, a partir de agora */
  @IsInt() @Min(1) @Max(72) hours: number;
  @IsOptional() @IsString() @MaxLength(200) reason?: string;
}

/** Renovar acesso temporário: nova validade, contada a partir de agora */
export class RenewTemporaryDto {
  @IsInt() @Min(1) @Max(72) hours: number;
}

export class MakePermanentDto {
  /** e-mail real da pessoa; obrigatório se o login ainda for o provisório (`plantao-…@….temp`) */
  @IsOptional() @IsEmail() @MaxLength(160) email?: string;
}

export class TemporaryUserDto {
  @IsString() @MinLength(1) @MaxLength(80) name: string;
  /** validade do plantão em horas (ex.: 12) */
  @IsInt() @Min(1) @Max(72) hours: number;
  /** opcional: também prende a conta a uma escala */
  @IsOptional() @IsUUID() scheduleId?: string;
  /** números que a conta opera; vazio = todos (ver number-scope.ts) */
  @IsOptional() @IsArray() @IsUUID('4', { each: true }) numberIds?: string[];
}

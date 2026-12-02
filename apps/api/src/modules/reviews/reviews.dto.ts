import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength, ValidateIf, ValidateNested } from 'class-validator';
import { REVIEW_KINDS, type ReviewKind } from '@atendo/shared';


export class CreateReviewDto {
  @IsUUID() conversationId: string;
  /** o encerramento (linha da auditoria); ausente = o último encerramento da conversa */
  @IsOptional() @IsUUID() closeEventId?: string;
  /** quem atendeu; ausente = quem encerrou */
  @IsOptional() @IsUUID() agentId?: string;
  @IsIn(REVIEW_KINDS) kind: ReviewKind;
  @IsString() @MinLength(3) @MaxLength(4000) text: string;
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsUUID('4', { each: true }) messageIds?: string[];
}

export class AckDto {
  @IsOptional() @IsString() @MaxLength(2000) reply?: string;
}

class KindRuleDto {
  @IsBoolean() requiresAck: boolean;
  @ValidateIf((_, v) => v !== null) @IsInt() @Min(1) @Max(200) deadlineHours: number | null;
  @IsBoolean() blocksClaim: boolean;
}

class KindsDto {
  @ValidateNested() @Type(() => KindRuleDto) correction: KindRuleDto;
  @ValidateNested() @Type(() => KindRuleDto) opportunity: KindRuleDto;
  @ValidateNested() @Type(() => KindRuleDto) guidance: KindRuleDto;
  @ValidateNested() @Type(() => KindRuleDto) praise: KindRuleDto;
}

export class SettingsDto {
  @ValidateNested() @Type(() => KindsDto) kinds: KindsDto;
  @IsBoolean() notifyReviewerOnOverdue: boolean;
}

export class ListQuery {
  @IsOptional() @IsUUID() agentId?: string;
  /** `me` = só os que eu enviei (aba Enviados) */
  @IsOptional() @IsIn(['me']) reviewer?: 'me';
  @IsOptional() @IsIn(REVIEW_KINDS) kind?: ReviewKind;
  /** período do apontamento (ISO); `to` exclusivo */
  @IsOptional() @IsDateString() from?: string;
  @IsOptional() @IsDateString() to?: string;
  /** nome/telefone do contato ou trecho do texto */
  @IsOptional() @IsString() @MaxLength(100) search?: string;
  @IsOptional() @IsIn(['pending', 'overdue', 'acknowledged', 'all']) status?: 'pending' | 'overdue' | 'acknowledged' | 'all';
}

import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { SURVEY_EXTRA_QUESTIONS_MAX, SURVEY_SCALES, type SurveyScale } from '@atendo/shared';


export class ExtraQuestionDto {
  @IsString() @MaxLength(40) id: string;
  @IsString() @MaxLength(1000) text: string;
  @IsIn([...SURVEY_SCALES]) scale: SurveyScale;
}

export class SurveyDto {
  @IsString() @MaxLength(80) name: string;
  @IsIn([...SURVEY_SCALES]) scale: SurveyScale;
  @IsString() @MaxLength(1000) question: string;
  @IsOptional() @IsBoolean() allowDecline?: boolean;
  /** vira botão na CSAT de 3 pontos: o WhatsApp corta em 20 caracteres */
  @IsOptional() @IsString() @MaxLength(20) declineLabel?: string;
  @IsOptional() @IsBoolean() askComment?: boolean;
  /** até 2 além da principal; cada uma só sai depois da resposta anterior */
  @IsOptional() @IsArray() @ArrayMaxSize(SURVEY_EXTRA_QUESTIONS_MAX) @ValidateNested({ each: true }) @Type(() => ExtraQuestionDto) extraQuestions?: ExtraQuestionDto[];
  @IsOptional() @IsString() @MaxLength(1000) commentPrompt?: string | null;
  @IsOptional() @IsString() @MaxLength(1000) thanksMessage?: string | null;
  @IsOptional() @IsString() @MaxLength(1000) declinedMessage?: string | null;
  @IsOptional() @IsInt() @Min(1) @Max(168) expiresHours?: number;
  @IsOptional() @IsBoolean() isDefault?: boolean;
}

export class UpdateSurveyDto {
  @IsOptional() @IsString() @MaxLength(80) name?: string;
  @IsOptional() @IsIn([...SURVEY_SCALES]) scale?: SurveyScale;
  @IsOptional() @IsString() @MaxLength(1000) question?: string;
  @IsOptional() @IsBoolean() allowDecline?: boolean;
  @IsOptional() @IsString() @MaxLength(20) declineLabel?: string;
  @IsOptional() @IsBoolean() askComment?: boolean;
  /** até 2 além da principal; cada uma só sai depois da resposta anterior */
  @IsOptional() @IsArray() @ArrayMaxSize(SURVEY_EXTRA_QUESTIONS_MAX) @ValidateNested({ each: true }) @Type(() => ExtraQuestionDto) extraQuestions?: ExtraQuestionDto[];
  @IsOptional() @IsString() @MaxLength(1000) commentPrompt?: string | null;
  @IsOptional() @IsString() @MaxLength(1000) thanksMessage?: string | null;
  @IsOptional() @IsString() @MaxLength(1000) declinedMessage?: string | null;
  @IsOptional() @IsInt() @Min(1) @Max(168) expiresHours?: number;
  @IsOptional() @IsBoolean() isDefault?: boolean;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

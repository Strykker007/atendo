import { ArrayMaxSize, ArrayNotEmpty, IsArray, IsBoolean, IsHexColor, IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';


export type CloseReasonOutcome = 'won' | 'lost' | 'both';

export class CloseReasonDto {
  @IsString() @MaxLength(80) name: string;
  @IsOptional() @IsHexColor() color?: string;
  /** em qual resultado aparece */
  @IsOptional() @IsIn(['won', 'lost', 'both']) outcome?: CloseReasonOutcome;
  /** motivo de atendimento interno: só no encerramento interno, e o atendimento sai dos relatórios */
  @IsOptional() @IsBoolean() ignoreInReports?: boolean;
  @IsOptional() @IsBoolean() requiresTag?: boolean;
}

export class UpdateCloseReasonDto {
  @IsOptional() @IsString() @MaxLength(80) name?: string;
  @IsOptional() @IsHexColor() color?: string;
  @IsOptional() @IsIn(['won', 'lost', 'both']) outcome?: CloseReasonOutcome;
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @IsBoolean() ignoreInReports?: boolean;
  @IsOptional() @IsBoolean() requiresTag?: boolean;
}

export class OrderDto {
  @IsArray() @ArrayNotEmpty() @ArrayMaxSize(500) @IsUUID('4', { each: true }) ids: string[];
}

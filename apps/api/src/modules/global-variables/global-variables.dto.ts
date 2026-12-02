import { IsOptional, IsString, MaxLength } from 'class-validator';
import { GLOBAL_VARIABLE_KEY_MAX, GLOBAL_VARIABLE_VALUE_MAX } from '@atendo/shared';


export class CreateGlobalVariableDto {
  @IsString() @MaxLength(80) label: string;
  /** sem chave = gerada do rótulo ("Chave PIX" → `chave_pix`) */
  @IsOptional() @IsString() @MaxLength(GLOBAL_VARIABLE_KEY_MAX) key?: string;
  @IsString() @MaxLength(GLOBAL_VARIABLE_VALUE_MAX) value: string;
}

export class UpdateGlobalVariableDto {
  @IsOptional() @IsString() @MaxLength(80) label?: string;
  @IsOptional() @IsString() @MaxLength(GLOBAL_VARIABLE_KEY_MAX) key?: string;
  @IsOptional() @IsString() @MaxLength(GLOBAL_VARIABLE_VALUE_MAX) value?: string;
}

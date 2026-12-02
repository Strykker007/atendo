import { IsArray, IsObject, IsOptional, IsString, MaxLength, ValidateIf } from 'class-validator';

export class ProfileDto {
  @IsString() @MaxLength(60) name: string;
  @IsOptional() @IsString() @MaxLength(200) description?: string;
  @IsArray() permissions: string[];
  /** acesso padrão (números, recebe auto., departamentos); null = tira o padrão. Ver access-template.ts */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsObject() accessTemplate?: Record<string, unknown> | null;
}

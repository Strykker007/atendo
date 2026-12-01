import { ArrayMaxSize, IsArray, IsBoolean, IsHexColor, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';


export class DepartmentDto {
  @IsString() @MaxLength(40) name: string;
  @IsOptional() @IsString() @MaxLength(200) description?: string | null;
  @IsOptional() @IsHexColor() color?: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
  /** departamento acima (docs/departamentos.md#hierarquia); null = topo */
  @IsOptional() @IsUUID('4') parentId?: string | null;
  /** participantes; ausente = não mexe. Substitui a lista inteira */
  @IsOptional() @IsArray() @ArrayMaxSize(500) @IsUUID('4', { each: true }) userIds?: string[];
}

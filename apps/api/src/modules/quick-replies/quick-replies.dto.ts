import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsInt, IsOptional, IsString, IsUUID, MaxLength, Min, ValidateNested } from 'class-validator';


export class FolderDto {
  @IsString() @MaxLength(60) name: string;
  @IsOptional() @IsInt() @Min(0) position?: number;
}

export class ReplyDto {
  @IsUUID() folderId: string;
  @IsString() @MaxLength(80) title: string;
  /** com anexo, este texto vira a legenda */
  @IsString() @MaxLength(4096) body: string;
  @IsOptional() @IsInt() @Min(0) position?: number;
  // anexo: `null` remove o que existia
  @IsOptional() @IsString() @MaxLength(300) mediaKey?: string | null;
  @IsOptional() @IsIn(['image', 'audio', 'video', 'document']) mediaType?: string | null;
  @IsOptional() @IsString() @MaxLength(200) mediaName?: string | null;
  @IsOptional() @IsString() @MaxLength(100) mediaMime?: string | null;
}

class ReorderItemDto {
  @IsUUID() id: string;
  @IsInt() @Min(0) position: number;
  /** só para respostas: arrastar para outra pasta */
  @IsOptional() @IsUUID() folderId?: string;
}

export class ReorderDto {
  @IsArray() @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => ReorderItemDto) items: ReorderItemDto[];
}

export class IdsDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(500) @IsUUID('all', { each: true }) ids: string[];
}

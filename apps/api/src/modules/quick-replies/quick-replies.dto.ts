import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsObject, IsOptional, IsString, IsUUID, MaxLength, Min, ValidateNested } from 'class-validator';
import { REPLY_FIELDS_MAX } from '@atendo/shared';


export class FolderDto {
  @IsString() @MaxLength(60) name: string;
  @IsOptional() @IsInt() @Min(0) position?: number;
  /** unidade dona da pasta (docs/respostas-rapidas.md#pasta-por-unidade); null = geral */
  @IsOptional() @IsUUID() companyId?: string | null;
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
  /** campos para preencher (`ReplyField[]`, normalizados por `sanitizeReplyFields`); `null`/[] = resposta comum */
  @IsOptional() @IsArray() @ArrayMaxSize(REPLY_FIELDS_MAX) fields?: unknown[] | null;
  /** pede foto/arquivo na hora do envio — tira o anexo fixo */
  @IsOptional() @IsBoolean() askMedia?: boolean;
}

/** Envio de um modelo com campos (docs/respostas-rapidas.md#envios-anteriores). */
export class ReplyUseDto {
  @IsOptional() @IsUUID() conversationId?: string;
  @IsOptional() @IsUUID() aboutContactId?: string;
  @IsObject() values: Record<string, string | string[]>;
  @IsString() @MaxLength(8000) text: string;
  @IsOptional() @IsString() @MaxLength(300) mediaKey?: string;
  @IsOptional() @IsIn(['image', 'audio', 'video', 'document']) mediaType?: string;
  @IsOptional() @IsString() @MaxLength(200) mediaName?: string;
  @IsOptional() @IsString() @MaxLength(100) mediaMime?: string;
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

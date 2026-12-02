import type { TagKind } from '@prisma/client';
import { ArrayMaxSize, ArrayNotEmpty, IsArray, IsBoolean, IsHexColor, IsIn, IsInt, IsOptional, IsString, IsUUID, MaxLength, Min, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { MAX_CONFLICTS_PER_TAG } from './conflicts';

export const KINDS: TagKind[] = ['transition', 'permanent'];

export class TagDto {
  @IsString() @MaxLength(40) name: string;
  /** transição (atendimento) ou permanente (contato); padrão transição */
  @IsOptional() @IsIn(KINDS) kind?: TagKind;
  @IsOptional() @IsHexColor() color?: string;
  /** vira coluna no Kanban */
  @IsOptional() @IsBoolean() isKanban?: boolean;
  /** aparece para escolha ao encerrar como "Comprou" */
  @IsOptional() @IsBoolean() showOnWon?: boolean;
  /** aparece para escolha ao encerrar como "Não comprou" */
  @IsOptional() @IsBoolean() showOnLost?: boolean;
  /** ordem da coluna; para reordenar várias de uma vez use PATCH /kanban/columns */
  @IsOptional() @IsInt() @Min(0) position?: number;
}

/** teto de uma ação em massa — a tela manda as selecionadas, que cabem folgado aqui */
const BULK_MAX = 500;

export class BulkIdsDto {
  @IsArray() @ArrayNotEmpty() @ArrayMaxSize(BULK_MAX) @IsUUID('4', { each: true }) ids: string[];
}

export class BulkUpdateDto extends BulkIdsDto {
  @IsOptional() @IsIn(KINDS) kind?: TagKind;
  @IsOptional() @IsHexColor() color?: string;
  @IsOptional() @IsBoolean() isKanban?: boolean;
  @IsOptional() @IsBoolean() showOnWon?: boolean;
  @IsOptional() @IsBoolean() showOnLost?: boolean;
}

export class OrderDto {
  /** todas as tags na ordem nova (a lista inteira, arrastada na tela de Tags) */
  @IsArray() @ArrayNotEmpty() @ArrayMaxSize(1000) @IsUUID('4', { each: true }) ids: string[];
}

export class ConflictsDto {
  /** a lista inteira de opostas desta tag (substitui); vazia = sem conflito */
  @IsArray() @ArrayMaxSize(MAX_CONFLICTS_PER_TAG) @IsUUID('4', { each: true }) ids: string[];
}

class BulkCreateItemDto {
  @IsString() @MaxLength(40) name: string;
  /** cor desta tag; sem ela, a `color` geral */
  @IsOptional() @IsHexColor() color?: string;
}

export class BulkCreateDto {
  /** uma por tag (a tela manda uma linha por tag); repetida ou já existente é ignorada */
  @IsArray() @ArrayNotEmpty() @ArrayMaxSize(BULK_MAX) @ValidateNested({ each: true }) @Type(() => BulkCreateItemDto) items: BulkCreateItemDto[];
  @IsOptional() @IsHexColor() color?: string;
  @IsOptional() @IsIn(KINDS) kind?: TagKind;
  @IsOptional() @IsBoolean() isKanban?: boolean;
  @IsOptional() @IsBoolean() showOnWon?: boolean;
  @IsOptional() @IsBoolean() showOnLost?: boolean;
}

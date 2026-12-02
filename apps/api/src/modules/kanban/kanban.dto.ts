import { ArrayMaxSize, IsArray, IsBoolean, IsEnum, IsIn, IsOptional, IsString, IsUUID, Matches, MaxLength, ValidateIf } from 'class-validator';
import { Transform } from 'class-transformer';
import { ConversationOrigin } from '@prisma/client';
import { type ReorderColumnsInput } from '@atendo/shared';

/** query `?a=1,2` ou `?a=1&a=2` → lista */
export const lista = ({ value }: { value: unknown }) => (Array.isArray(value) ? value : String(value).split(',').filter(Boolean));

const booleano = ({ value }: { value: unknown }) => value === true || value === '1' || value === 'true';

/** Mesmos filtros da lista de conversas que fazem sentido para atendimento aberto. */
export class BoardQuery {
  /** um número ou vários separados por vírgula */
  @IsOptional() @Matches(/^[0-9a-f-]{36}(,[0-9a-f-]{36}){0,49}$/i, { message: 'numberId inválido' }) numberId?: string;
  /** id do departamento ou `none` (só as sem departamento) */
  @IsOptional() @ValidateIf((_, v) => v !== 'none') @IsUUID() departmentId?: string;
  /** tag da conversa OU do contato */
  @IsOptional() @Transform(lista) @IsArray() @ArrayMaxSize(50) @IsUUID('4', { each: true }) tagIds?: string[];
  @IsOptional() @IsIn(['waiting', 'in_progress']) status?: 'waiting' | 'in_progress';
  /** só com `conversations.view_all`; `none` = sem atendente */
  @IsOptional() @ValidateIf((_, v) => v !== 'none') @IsUUID() assigneeId?: string;
  @IsOptional() @IsEnum(ConversationOrigin) origin?: ConversationOrigin;
  @IsOptional() @Transform(booleano) @IsBoolean() unread?: boolean;
  @IsOptional() @IsString() @MaxLength(100) search?: string;
}

export class ReorderDto implements ReorderColumnsInput {
  @IsArray() @ArrayMaxSize(200) @IsUUID('4', { each: true }) tagIds: string[];
}


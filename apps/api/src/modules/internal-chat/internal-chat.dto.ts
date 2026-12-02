import { ArrayMaxSize, ArrayNotEmpty, IsArray, IsIn, IsISO8601, IsNotEmpty, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';


export class CreateChatDto {
  /** outros membros (quem cria entra sozinho). Um id e sem nome = conversa direta */
  @IsArray() @ArrayNotEmpty() @ArrayMaxSize(50) @IsUUID('all', { each: true }) userIds: string[];
  /** nome do grupo; obrigatório com mais de um membro */
  @IsOptional() @IsString() @MaxLength(60) name?: string;
}

export class SendDto {
  @IsString() @IsNotEmpty() @MaxLength(4000) text: string;
  /** responder a uma mensagem da mesma conversa */
  @IsOptional() @IsUUID() replyToId?: string;
}

export class MembersDto {
  @IsArray() @ArrayNotEmpty() @ArrayMaxSize(50) @IsUUID('all', { each: true }) userIds: string[];
}

export class RenameDto {
  @IsString() @IsNotEmpty() @MaxLength(60) name: string;
}

export class PageQuery {
  /** mensagens anteriores a este instante (rolar para cima) */
  @IsOptional() @IsISO8601() before?: string;
}

/** Recortes da fila de suporte (docs/chat-interno.md#fila-de-suporte). Sem `view` = todos os canais com mensagem. */
const SUPPORT_VIEWS = ['queue', 'mine', 'active', 'resolved', 'all'] as const;

export class SupportListQuery {
  @IsOptional() @IsIn(SUPPORT_VIEWS) view?: (typeof SUPPORT_VIEWS)[number];
}

export class AuditQuery {
  /** só as conversas de que esta pessoa participa */
  @IsOptional() @IsUUID() userId?: string;
}

import { IsISO8601, IsNotEmpty, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

export class OpenDto {
  @IsUUID() userId: string;
}

export class SendDto {
  @IsString() @IsNotEmpty() @MaxLength(4000) text: string;
  @IsOptional() @IsUUID() replyToId?: string;
}

export class PageQuery {
  @IsOptional() @IsISO8601() before?: string;
}

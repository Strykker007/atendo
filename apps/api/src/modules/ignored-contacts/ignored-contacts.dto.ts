import { IsBoolean, IsOptional, IsString, IsUUID, MaxLength, ValidateIf } from 'class-validator';


export class CreateIgnoredDto {
  /** telefone digitado (com DDI) — ou `contactId` de um contato existente */
  @ValidateIf((o: CreateIgnoredDto) => !o.contactId) @IsString() @MaxLength(40) phone?: string;
  @IsOptional() @IsUUID() contactId?: string;
  @IsOptional() @IsString() @MaxLength(80) label?: string;
  /** conversa livre: sempre aberta, sem dono, ninguém encerra (docs/contatos-isentos.md#conversa-livre) */
  @IsOptional() @IsBoolean() freeChat?: boolean;
}

export class UpdateIgnoredDto {
  @IsBoolean() freeChat!: boolean;
}

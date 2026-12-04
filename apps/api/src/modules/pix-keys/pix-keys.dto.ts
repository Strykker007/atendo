import { ArrayMaxSize, IsArray, IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { PIX_KEY_TYPES, type PixKeyType } from '@atendo/shared';


export const PIX_KEYS_MAX = 30;

export class PixKeyDto {
  @IsString() @MaxLength(60) title: string;
  @IsIn(PIX_KEY_TYPES) keyType: PixKeyType;
  @IsString() @MaxLength(77) key: string;
  /** nome do recebedor no cartão; vazio = o título */
  @IsOptional() @IsString() @MaxLength(60) holderName?: string;
  /** unidade dona (docs/empresas.md#o-que-é-de-cada-unidade); null = todas; ausente = não muda */
  @IsOptional() @IsUUID() companyId?: string | null;
}

export class ReorderPixKeysDto {
  /** ids na ordem nova (a do chat) */
  @IsArray() @ArrayMaxSize(PIX_KEYS_MAX) @IsUUID('4', { each: true }) ids: string[];
}

import { IsIn, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { AI_KEY_PROVIDER_IDS, type AiKeyProvider } from '@atendo/shared';

export class SaveOwnKeyDto {
  @IsIn(AI_KEY_PROVIDER_IDS) provider: AiKeyProvider;
  @IsString() @MinLength(20) @MaxLength(400) apiKey: string;
  /** vazio = padrão do fornecedor; só letras, números, ponto, hífen, dois-pontos e barra */
  @IsOptional() @IsString() @MaxLength(100) @Matches(/^[\w.:\/-]*$/) model?: string;
}

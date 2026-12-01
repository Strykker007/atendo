import { IsIn, IsInt, IsOptional, IsString, IsUrl, Matches, Max, MaxLength, Min } from 'class-validator';
import { SECURE_MEDIA_MAX_HOURS, SECURE_MEDIA_MIMES } from '@atendo/shared';


export class CreateSecureMediaDto {
  /** chave devolvida pelo upload do painel (`media/<tenant>/…`) */
  @IsString() @MaxLength(300) @Matches(/^media\//) mediaKey!: string;
  @IsIn(SECURE_MEDIA_MIMES as unknown as string[]) mimeType!: string;
  @IsOptional() @IsString() @MaxLength(200) fileName?: string;
  /** vai só para a página — nunca para o WhatsApp */
  @IsOptional() @IsString() @MaxLength(1000) caption?: string;
  @IsOptional() @IsInt() @Min(1) @Max(SECURE_MEDIA_MAX_HOURS) validHours?: number;
  /**
   * Endereço do painel aberto agora (`window.location.origin`): o link sai no domínio da marca que
   * o atendente usa, como no orçamento. A API monta a frase da empresa com ele.
   */
  @IsOptional() @IsUrl({ require_tld: false, protocols: ['http', 'https'], require_protocol: true }) @MaxLength(200) linkBase?: string;
}

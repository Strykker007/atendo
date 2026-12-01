import { ArrayMaxSize, IsArray, IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';
import { IMPORT_MAX_ROWS } from './contacts-io';


export class ImportDto {
  /** conteúdo de um .csv (`;`, `,` ou tabulação) */
  @IsOptional() @IsString() @MaxLength(20_000_000) csv?: string;
  /** planilha já lida no navegador (.xlsx): linhas × colunas, a 1ª pode ser o cabeçalho */
  @IsOptional() @IsArray() @ArrayMaxSize(IMPORT_MAX_ROWS + 1) rows?: string[][];
  /** a planilha vence o que já está na ficha (inclusive o nome digitado pela equipe) */
  @IsOptional() @IsBoolean() overwrite?: boolean;
  /** só confere e devolve o relatório, sem gravar */
  @IsOptional() @IsBoolean() dryRun?: boolean;
}

import { ArrayMaxSize, IsArray, IsBoolean, IsObject, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

export class CreateDto {
  @IsString() @MaxLength(60) name: string;
  @IsOptional() @IsString() @MaxLength(300) description?: string;
}

export class UpdateDto {
  @IsOptional() @IsString() @MaxLength(60) name?: string;
  @IsOptional() @IsString() @MaxLength(300) description?: string;
  /** vira o modelo pré-escolhido no "Novo cliente" (desmarca o anterior) */
  @IsOptional() @IsBoolean() isDefault?: boolean;
  /** conteúdo inteiro (perfis, respostas, fluxos, motivos) — o editor salva tudo de uma vez */
  @IsOptional() @IsObject() content?: Record<string, unknown>;
}

export class RolloutDto {
  /** clientes que recebem; ausente = todos os ativos */
  @IsOptional() @IsArray() @ArrayMaxSize(5000) @IsUUID('4', { each: true }) tenantIds?: string[];
  /** perfis do modelo a aplicar, pelo nome */
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsString({ each: true }) profiles?: string[];
  @IsOptional() @IsBoolean() closeReasons?: boolean;
  @IsOptional() @IsBoolean() replaceCloseReasons?: boolean;
  @IsOptional() @IsBoolean() tags?: boolean;
  /** configurações de atendimento do modelo (encerramento com/sem venda, assinatura, nomes) */
  @IsOptional() @IsBoolean() settings?: boolean;
  @IsOptional() @IsBoolean() aiAgents?: boolean;
  @IsOptional() @IsBoolean() ticketTypes?: boolean;
  /** departamentos do modelo que o cliente não tem (com a hierarquia) */
  @IsOptional() @IsBoolean() departments?: boolean;
  /** só calcula (prévia), sem gravar */
  @IsOptional() @IsBoolean() dryRun?: boolean;
}

export class CaptureDto {
  @IsUUID() tenantId: string;
  @IsString() @MaxLength(60) name: string;
}

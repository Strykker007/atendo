import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsObject, IsOptional, IsString, IsUUID, IsInt, MaxLength, Min } from 'class-validator';
import { type FlowDefinition, type HttpNode, type VariableAssignment, type FlowTrigger } from '@atendo/shared';

export class FlowDto {
  @IsString() @MaxLength(80) name: string;
  @IsOptional() @IsString() @MaxLength(300) description?: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @IsBoolean() showInChat?: boolean;
  @IsOptional() @IsBoolean() showOnClosing?: boolean;
  /** unidade dona (docs/empresas.md#o-que-é-de-cada-unidade); null = todas */
  @IsOptional() @IsUUID() companyId?: string | null;
  @IsObject() trigger: FlowTrigger;
  @IsObject() definition: FlowDefinition;
}

export class UpdateFlowDto {
  @IsOptional() @IsString() @MaxLength(80) name?: string;
  @IsOptional() @IsString() @MaxLength(300) description?: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @IsBoolean() showInChat?: boolean;
  @IsOptional() @IsBoolean() showOnClosing?: boolean;
  @IsOptional() @IsUUID() companyId?: string | null;
  @IsOptional() @IsObject() trigger?: FlowTrigger;
  @IsOptional() @IsObject() definition?: FlowDefinition;
  /** versão que o editor carregou; diferente da do banco = 409 `flow_version_conflict`. Ausente (interruptor da lista) = sem checagem */
  @IsOptional() @IsInt() @Min(1) version?: number;
}

export class IdsDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100) @IsUUID('all', { each: true }) ids: string[];
}

export class ActiveDto extends IdsDto {
  @IsBoolean() isActive: boolean;
}

/** Teste do bloco "API externa" no editor: o card como está (salvo ou não) e valores de exemplo. */
export class TestHttpDto {
  @IsObject() data: HttpNode['data'];
  @IsOptional() @IsObject() vars?: Record<string, string>;
}

export class TransformPreviewDto {
  @IsArray() @ArrayMaxSize(30) assignments: VariableAssignment[];
  @IsOptional() @IsObject() vars?: Record<string, string>;
}

export class StartDto {
  @IsUUID() conversationId: string;
  /** robô pausado na conversa: true = o atendente confirmou retomar o robô e iniciar o fluxo */
  @IsOptional() @IsBoolean() resumeBot?: boolean;
}

export class ReorderFlowsDto {
  @IsArray() @ArrayMaxSize(1000) @IsUUID('4', { each: true }) ids: string[];
}

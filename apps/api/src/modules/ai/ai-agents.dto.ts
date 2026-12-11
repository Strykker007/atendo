import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsObject, IsOptional, IsString, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { AGENT_DOCS_MODES, AGENT_MAX_FILES, AGENT_MAX_STAGES, AGENT_TONES, type AgentDocsMode, type AgentFile, type AgentStage, type AgentToolTargets, type AgentTone } from '@atendo/shared';

export class AgentDto {
  @IsOptional() @IsString() @MaxLength(80) name?: string;
  @IsOptional() @IsString() @MaxLength(2000) persona?: string;
  @IsOptional() @IsIn(Object.keys(AGENT_TONES)) tone?: AgentTone;
  @IsOptional() @IsString() @MaxLength(4000) rules?: string;
  @IsOptional() @IsString() @MaxLength(20000) knowledge?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(AGENT_MAX_STAGES) stages?: AgentStage[];
  @IsOptional() @IsObject() targets?: AgentToolTargets;
  @IsOptional() @IsInt() @Min(1) @Max(100) maxReplies?: number;
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @IsIn(Object.keys(AGENT_DOCS_MODES)) docsMode?: AgentDocsMode;
  @IsOptional() @IsBoolean() isSeller?: boolean;
  /** conferidos e limpos no service (`cleanFiles`) */
  @IsOptional() @IsArray() @ArrayMaxSize(AGENT_MAX_FILES) files?: AgentFile[];
}

class SimMessage {
  @IsIn(['contact', 'agent']) from: 'contact' | 'agent';
  @IsString() @MaxLength(2000) text: string;
}

export class KnowledgeSearchDto {
  @IsString() @MaxLength(1000) q: string;
}

export class SimulateDto {
  @IsArray() @ArrayMaxSize(40) @ValidateNested({ each: true }) @Type(() => SimMessage) messages: SimMessage[];
  @IsOptional() @IsString() @MaxLength(100) stageId?: string;
}

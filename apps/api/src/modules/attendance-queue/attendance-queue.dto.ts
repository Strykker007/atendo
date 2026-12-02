import { IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';
import { AGENT_PAUSE_MAX_MINUTES, AGENT_PAUSE_REASONS, type AgentPauseReason } from '@atendo/shared';


export class PauseDto {
  @IsIn(Object.keys(AGENT_PAUSE_REASONS)) reason: AgentPauseReason;
  /** vazio = até eu voltar */
  @IsOptional() @IsInt() @Min(5) @Max(AGENT_PAUSE_MAX_MINUTES) minutes?: number;
}

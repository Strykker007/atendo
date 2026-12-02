import { Body, Controller, Injectable, OnModuleInit, Param, Post, UseGuards } from '@nestjs/common';
import { IsIn, IsOptional } from 'class-validator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { FeatureGuard, RequireFeature } from '../billing/feature.guard';
import { ConversationScopeGuard } from '../conversations/conversation-scope.guard';
import { ConversationHooks } from '../conversations/conversation-hooks';
import { BOT_PAUSE_MINUTES } from '../conversations/bot-pause';
import { FlowEngineService } from './flow-engine.service';

class BotPauseDto {
  /** minutos (30, 60, 240); ausente/nulo = até retomar manualmente */
  @IsOptional() @IsIn([...BOT_PAUSE_MINUTES]) minutes?: number | null;
}

/**
 * Pausar/retomar o robô numa conversa (docs/fluxos.md#pausar-o-robô-na-conversa). Mesmas rotas e
 * MESMOS guards de quando moravam no ConversationsController — inclusive o ConversationScopeGuard
 * (número e departamento da conversa) —; saíram de lá para o módulo de conversas não depender do de
 * fluxos (docs/plano-arquitetura.md, Fase 3).
 */
@Controller('conversations')
@UseGuards(JwtAuthGuard, PermissionsGuard, ConversationScopeGuard)
export class FlowBotController {
  constructor(private readonly flows: FlowEngineService) {}

  /** Pausar o robô (fluxos) só nesta conversa. Interrompe o fluxo em andamento. */
  @Post(':id/bot/pause')
  @UseGuards(FeatureGuard)
  @RequireFeature('flows')
  pauseBot(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: BotPauseDto) {
    return this.flows.pauseBot(u.tenantId, id, u, dto.minutes ?? null);
  }

  @Post(':id/bot/resume')
  @UseGuards(FeatureGuard)
  @RequireFeature('flows')
  resumeBot(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.flows.resumeBot(u.tenantId, id, u);
  }
}

/** Inscreve o motor no gancho de encerramento do módulo de conversas (ConversationHooks). */
@Injectable()
export class FlowHooksRegistrar implements OnModuleInit {
  constructor(private readonly hooks: ConversationHooks, private readonly flows: FlowEngineService) {}
  onModuleInit() {
    this.hooks.onCloseFlow((tenantId, conversationId, flowId) => this.flows.startOnClose(tenantId, conversationId, flowId));
  }
}

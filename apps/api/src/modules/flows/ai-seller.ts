import { BadRequestException, Body, Controller, Get, Injectable, Post, UseGuards } from '@nestjs/common';
import { IsUUID } from 'class-validator';
import type { FlowDefinition } from '@atendo/shared';
import { PrismaService } from '../../common/prisma/prisma.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { TenantGuard } from '../auth/tenant.guard';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { FeatureGuard, RequireFeature } from '../billing/feature.guard';
import { AiAgentsService } from '../ai/ai-agents';
import { FlowEngineService, SELLER_HAND_BACK_VAR } from './flow-engine.service';
import { botPaused } from '../conversations/bot-pause';

/** marca do fluxo interno do botão (coluna `flows.system`) */
export const AI_SELLER_FLOW = 'ai_seller';

/** Início → IA (agente vendedor). Sem saídas: concluir ou falhar devolve ao vendedor (`agentStep`). */
export function sellerDefinition(agentId: string): FlowDefinition {
  return {
    nodes: [
      { id: 'start', type: 'start', position: { x: 0, y: 0 }, data: {} },
      { id: 'ia', type: 'ai', position: { x: 0, y: 160 }, data: { mode: 'agent', aiAgentId: agentId, instructions: '' } },
    ],
    edges: [{ id: 'start-ia', source: 'start', target: 'ia' }],
  } as FlowDefinition;
}

/**
 * "Deixar a IA vender" (docs/ia-vendedora.md): o vendedor passa a conversa para o agente vendedor
 * com um clique, sem montar fluxo. Por baixo é um fluxo interno (fora da tela Fluxos e do limite do
 * plano), para reaproveitar o motor: pausar/cancelar pelo chat, nova tentativa, notas internas.
 */
@Injectable()
export class AiSellerService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly agents: AiAgentsService,
    private readonly engine: FlowEngineService,
  ) {}

  async status(tenantId: string) {
    const a = await this.agents.seller(tenantId);
    return { available: !!a?.isActive, agentName: a?.name ?? null, inactive: !!a && !a.isActive };
  }

  /** O fluxo interno do tenant, apontando para o vendedor atual (cria ou corrige). */
  async ensureFlow(tenantId: string, agentId: string) {
    const definition = sellerDefinition(agentId) as object;
    const atual = await this.prisma.flow.findFirst({ where: { tenantId, system: AI_SELLER_FLOW }, select: { id: true, definition: true, isActive: true } });
    if (!atual) {
      const f = await this.prisma.flow.create({
        data: { tenantId, system: AI_SELLER_FLOW, name: 'IA vendedora', description: 'Fluxo interno do botão "Deixar a IA vender".', trigger: { type: 'manual' }, definition, showInChat: false, isActive: true },
        select: { id: true },
      });
      return f.id;
    }
    if (!atual.isActive || JSON.stringify(atual.definition) !== JSON.stringify(definition)) {
      await this.prisma.flow.update({ where: { id: atual.id }, data: { definition, isActive: true, version: { increment: 1 } } });
    }
    return atual.id;
  }

  async start(u: AuthUser, conversationId: string) {
    const agent = await this.agents.seller(u.tenantId);
    if (!agent) throw new BadRequestException('Nenhum agente está marcado como vendedor. Em Fluxos → Agentes de IA, abra o agente e marque "Vendedor da empresa".');
    if (!agent.isActive) throw new BadRequestException(`O agente vendedor "${agent.name}" está desligado. Ligue-o em Fluxos → Agentes de IA.`);
    const conv = await this.prisma.conversation.findFirst({ where: { id: conversationId, tenantId: u.tenantId }, select: { id: true, status: true, botPausedAt: true, botPausedUntil: true } });
    if (!conv) throw new BadRequestException('Conversa não encontrada');
    if (conv.status === 'closed') throw new BadRequestException('A conversa está encerrada.');
    const flowId = await this.ensureFlow(u.tenantId, agent.id);
    // apertar o botão é pedir que o robô atue: fluxos pausados nesta conversa voltam
    if (botPaused(conv)) await this.engine.resumeBot(u.tenantId, conv.id, u);
    await this.engine.start(flowId, conv.id, u.id, { vars: { [SELLER_HAND_BACK_VAR]: u.id } });
    return { ok: true, agentName: agent.name };
  }
}

class StartSellerDto {
  @IsUUID() conversationId: string;
}

@Controller('ai-seller')
@UseGuards(JwtAuthGuard, TenantGuard, FeatureGuard)
@RequireFeature('ai_flows')
export class AiSellerController {
  constructor(private readonly svc: AiSellerService) {}

  /** Tem agente vendedor ligado? O chat só mostra o botão quando sim. */
  @Get()
  status(@CurrentUser() u: AuthUser) {
    return this.svc.status(u.tenantId);
  }

  @Post('start')
  start(@CurrentUser() u: AuthUser, @Body() dto: StartSellerDto) {
    return this.svc.start(u, dto.conversationId);
  }
}

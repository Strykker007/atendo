import { PrismaService } from '../../common/prisma/prisma.service';
import { type AuthUser } from '../auth/current-user.decorator';
import { FlowEngineService } from './flow-engine.service';
import { Injectable } from '@nestjs/common';

/** Regras das rotas de FlowStopController (docs/plano-arquitetura.md, Fase 1: controller só recebe e delega). */
@Injectable()
export class FlowStopService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly engine: FlowEngineService,
  ) {}

  async stop(u: AuthUser, id: string) {
    await this.prisma.conversation.findFirstOrThrow({ where: { id, tenantId: u.tenantId } });
    const run = await this.engine.stop(id);
    return { stopped: !!run };
  }

  /** Cancelar (menu de pausa): encerra o fluxo, pausado ou não, e libera a automação da conversa. */
  async cancel(u: AuthUser, id: string) {
    await this.prisma.conversation.findFirstOrThrow({ where: { id, tenantId: u.tenantId } });
    return this.engine.cancelFlow(u.tenantId, id, u);
  }

  /** Fluxo da conversa: rodando, esperando ou pausado (`paused`, com `pausedFrom`). */
  async active(u: AuthUser, id: string) {
    const run = await this.prisma.flowRun.findFirst({ where: { conversationId: id, tenantId: u.tenantId, status: { in: ['running', 'waiting', 'paused'] } }, include: { flow: { select: { id: true, name: true, system: true } } } });
    return run ? { id: run.id, status: run.status, pausedFrom: run.pausedFrom, currentNodeId: run.currentNodeId, flow: run.flow, startedAt: run.startedAt, waitUntil: run.waitUntil } : null;
  }
}

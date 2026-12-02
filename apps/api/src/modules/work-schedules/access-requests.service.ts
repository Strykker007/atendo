import { BadRequestException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { type AuthUser } from '../auth/current-user.decorator';
import { ConversationsGateway } from '../conversations/conversations.gateway';
import { ApproveDto } from './access-requests.dto';
import { Injectable } from '@nestjs/common';

/** a liberação aprovada vale no máximo isto a partir de agora */
const MAX_APPROVAL_MS = 7 * 86_400_000;

/** Regras das rotas de AccessRequestsController (docs/plano-arquitetura.md, Fase 1: controller só recebe e delega). */
@Injectable()
export class AccessRequestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly gateway: ConversationsGateway,
  ) {}

  list(u: AuthUser) {
    return this.prisma.scheduleAccessRequest.findMany({
      where: { tenantId: u.tenantId, status: 'pending' },
      orderBy: { createdAt: 'asc' },
      select: { id: true, reason: true, createdAt: true, updatedAt: true, user: { select: { id: true, name: true, schedule: { select: { id: true, name: true } } } }, approver: { select: { id: true, name: true } } },
    });
  }

  async approve(u: AuthUser, id: string, dto: ApproveDto) {
    const req = await this.pending(u, id);
    const now = new Date();
    const validUntil = new Date(dto.validUntil);
    if (validUntil <= now) throw new BadRequestException('Escolha um horário no futuro.');
    if (validUntil.getTime() - now.getTime() > MAX_APPROVAL_MS) throw new BadRequestException('A autorização vale no máximo 7 dias.');
    const decisor = await this.decisor(u);
    const override = await this.prisma.$transaction(async (tx) => {
      const o = await tx.scheduleOverride.create({ data: { tenantId: u.tenantId, userId: req.userId, validFrom: now, validUntil, approvedById: decisor.id, reason: req.reason } });
      await tx.scheduleAccessRequest.update({ where: { id }, data: { status: 'approved', decidedById: decisor.id, decidedByName: decisor.name, decidedAt: now, overrideId: o.id } });
      return o;
    });
    this.gateway.emitAccessRequest(u.tenantId, [], { id, decided: true });
    // a pessoa pode estar com a tela de fim de turno aberta: destrava na hora
    this.gateway.emitShiftUnlocked(u.tenantId, req.userId);
    return { ok: true, validUntil: override.validUntil };
  }

  async deny(u: AuthUser, id: string) {
    await this.pending(u, id);
    const decisor = await this.decisor(u);
    await this.prisma.scheduleAccessRequest.update({ where: { id }, data: { status: 'denied', decidedById: decisor.id, decidedByName: decisor.name, decidedAt: new Date() } });
    this.gateway.emitAccessRequest(u.tenantId, [], { id, decided: true });
    return { ok: true };
  }

  private async pending(u: AuthUser, id: string) {
    const req = await this.prisma.scheduleAccessRequest.findFirst({ where: { id, tenantId: u.tenantId }, select: { id: true, userId: true, reason: true, status: true } });
    if (!req) throw new NotFoundException('Pedido não encontrado.');
    if (req.status !== 'pending') throw new BadRequestException('Este pedido já foi respondido.');
    return req;
  }

  /** Dono "entrando como": a decisão fica sem usuário do cliente, com o nome dele. */
  private async decisor(u: AuthUser) {
    return u.impersonatorId ? { id: null, name: u.name } : { id: u.id, name: u.name };
  }
}

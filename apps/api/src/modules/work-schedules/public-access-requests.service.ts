import { BadRequestException } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ShiftAccessService } from '../auth/shift-access.service';
import { can } from '../auth/permissions';
import { ConversationsGateway } from '../conversations/conversations.gateway';
import { CreateRequestDto, TokenDto } from './access-requests.dto';
import { Injectable } from '@nestjs/common';

/** Quem pode aprovar: ativos do cliente com `team.manage` (pelo perfil ou pelo papel). */
async function approversOf(prisma: PrismaService, tenantId: string, exceptId: string) {
  const rows = await prisma.user.findMany({
    where: { tenantId, isActive: true, id: { not: exceptId }, role: { in: ['tenant_admin', 'manager', 'agent'] } },
    select: { id: true, name: true, role: true, profile: { select: { permissions: true } } },
    orderBy: { name: 'asc' },
  });
  return rows
    .filter((r) => can({ role: r.role as 'tenant_admin' | 'manager' | 'agent', profilePermissions: r.profile?.permissions ?? null }, 'team.manage'))
    .map((r) => ({ id: r.id, name: r.name, role: r.role }));
}

/** Regras das rotas de PublicAccessRequestsController (docs/plano-arquitetura.md, Fase 1: controller só recebe e delega). */
@Injectable()
export class PublicAccessRequestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly shift: ShiftAccessService,
    private readonly gateway: ConversationsGateway,
  ) {}

  /** Para quem a pessoa pode pedir. */
  async approvers(dto: TokenDto) {
    const t = await this.shift.verifyRequestToken(dto.token);
    return approversOf(this.prisma, t.tenantId, t.userId);
  }

  /** Envia o pedido. Já havia um pendente: atualiza motivo e destinatário (não vira fila de pedidos repetidos). */
  async create(dto: CreateRequestDto) {
    const t = await this.shift.verifyRequestToken(dto.token);
    const reason = dto.reason.trim();
    if (reason.length < 3) throw new BadRequestException('Conte rapidamente o motivo do pedido.');
    const aprovadores = await approversOf(this.prisma, t.tenantId, t.userId);
    if (dto.approverId && !aprovadores.some((a) => a.id === dto.approverId)) throw new BadRequestException('Essa pessoa não pode aprovar o pedido.');
    if (!aprovadores.length) throw new BadRequestException('Ninguém da sua equipe pode aprovar pedidos agora. Fale com o administrador da conta.');
    const user = await this.prisma.user.findFirstOrThrow({ where: { id: t.userId, tenantId: t.tenantId }, select: { name: true } });
    const pendente = await this.prisma.scheduleAccessRequest.findFirst({ where: { userId: t.userId, status: 'pending' }, select: { id: true } });
    const data = { reason, approverId: dto.approverId ?? null };
    const req = pendente
      ? await this.prisma.scheduleAccessRequest.update({ where: { id: pendente.id }, data, select: { id: true, status: true, createdAt: true } })
      : await this.prisma.scheduleAccessRequest.create({ data: { tenantId: t.tenantId, userId: t.userId, ...data }, select: { id: true, status: true, createdAt: true } });
    // aviso ao vivo para quem vai aprovar (o escolhido, ou todos que podem)
    const destino = dto.approverId ? [dto.approverId] : aprovadores.map((a) => a.id);
    this.gateway.emitAccessRequest(t.tenantId, destino, { id: req.id, userName: user.name, reason });
    return req;
  }

  /** Situação do último pedido — a tela de login acompanha enquanto espera. */
  async status(dto: TokenDto) {
    const t = await this.shift.verifyRequestToken(dto.token);
    const req = await this.prisma.scheduleAccessRequest.findFirst({
      where: { userId: t.userId },
      orderBy: { createdAt: 'desc' },
      select: { id: true, status: true, decidedByName: true, decidedAt: true, overrideId: true },
    });
    if (!req) return null;
    const override = req.overrideId ? await this.prisma.scheduleOverride.findUnique({ where: { id: req.overrideId }, select: { validUntil: true } }) : null;
    return { id: req.id, status: req.status, decidedByName: req.decidedByName, decidedAt: req.decidedAt, validUntil: override?.validUntil ?? null };
  }
}

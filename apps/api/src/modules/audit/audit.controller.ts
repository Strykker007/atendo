import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { PrismaService } from '../../common/prisma/prisma.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { TenantGuard } from '../auth/tenant.guard';
import { PermissionsGuard, RequirePermission } from '../auth/permissions.guard';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';


const ListQuery = z.object({
  action: z.enum(['conversation.closed_internal', 'conversation.deleted']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  /** período [from, to) e quem fez — filtros da tela Relatórios → Atendimentos internos */
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  actorId: z.string().uuid().optional(),
});

/**
 * Leitura da auditoria. `profiles.manage` (por padrão só o Administrador): quem decide quem pode
 * encerrar como interno é quem confere se houve abuso — gerente não audita a si mesmo.
 */
@Controller('audit-logs')
@UseGuards(JwtAuthGuard, TenantGuard, PermissionsGuard)
@RequirePermission('profiles.manage')
export class AuditController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async list(@CurrentUser() u: AuthUser, @Query() q: Record<string, string | undefined>) {
    const f = ListQuery.parse(q);
    const where: Prisma.AuditLogWhereInput = {
      tenantId: u.tenantId,
      ...(f.action && { action: f.action }),
      ...(f.actorId && { actorId: f.actorId }),
      ...((f.from || f.to) && { createdAt: { ...(f.from && { gte: new Date(f.from) }), ...(f.to && { lt: new Date(f.to) }) } }),
    };
    const [total, rows] = await Promise.all([
      this.prisma.auditLog.count({ where }),
      this.prisma.auditLog.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (f.page - 1) * f.pageSize, take: f.pageSize }),
    ]);
    return { total, page: f.page, pageSize: f.pageSize, rows };
  }
}

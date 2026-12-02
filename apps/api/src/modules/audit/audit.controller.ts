import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { TenantGuard } from '../auth/tenant.guard';
import { PermissionsGuard, RequirePermission } from '../auth/permissions.guard';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { AuditService } from './audit.service';

/**
 * Leitura da auditoria. `profiles.manage` (por padrão só o Administrador): quem decide quem pode
 * encerrar como interno é quem confere se houve abuso — gerente não audita a si mesmo.
 */
@Controller('audit-logs')
@UseGuards(JwtAuthGuard, TenantGuard, PermissionsGuard)
@RequirePermission('profiles.manage')
export class AuditController {
  constructor(private readonly svc: AuditService) {}

  @Get()
  list(@CurrentUser() u: AuthUser, @Query() q: Record<string, string | undefined>) {
    return this.svc.list(u, q);
  }
}

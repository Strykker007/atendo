import { Controller, Get, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles, RolesGuard } from '../auth/roles.guard';
import { NoTenantOk } from '../auth/tenant.guard';
import { MonitorService } from './monitor.service';

/**
 * Monitor do dono do sistema (docs/08-frontend.md): quem de cada
 * cliente está com o painel aberto agora e a saúde de cada número. Ao vivo pelo socket da sala
 * `owners` (`tenant_presence`, `tenant_number`); o painel recarrega este endpoint.
 */
@Controller('monitor')
@UseGuards(JwtAuthGuard, RolesGuard)
export class MonitorController {
  constructor(private readonly svc: MonitorService) {}

  @Get('tenants')
  @NoTenantOk()
  @Roles('super_admin')
  tenants() {
    return this.svc.tenants();
  }
}

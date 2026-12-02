import { Body, Controller, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles, RolesGuard } from '../auth/roles.guard';
import { NoTenantOk } from '../auth/tenant.guard';
import { DeactivateDto } from './tenant-lifecycle.dto';
import { TenantLifecycleService } from './tenant-lifecycle.service';

/** Só o dono do sistema. Reativar não refaz a cobrança: atribua o plano em Clientes, se cancelou. */
@Controller('tenants')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('super_admin')
export class TenantLifecycleController {
  constructor(private readonly lifecycle: TenantLifecycleService) {}

  @Post(':id/deactivate') @NoTenantOk()
  deactivate(@Param('id', ParseUUIDPipe) id: string, @Body() dto: DeactivateDto) { return this.lifecycle.deactivate(id, dto); }

  @Post(':id/reactivate') @NoTenantOk()
  reactivate(@Param('id', ParseUUIDPipe) id: string) { return this.lifecycle.reactivate(id); }
}

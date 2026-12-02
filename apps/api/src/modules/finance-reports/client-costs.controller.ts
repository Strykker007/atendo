import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles, RolesGuard } from '../auth/roles.guard';
import { NoTenantOk } from '../auth/tenant.guard';
import { ClientCostsService } from './client-costs.service';

@Controller('billing/client-costs')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('super_admin')
@NoTenantOk()
export class ClientCostsController {
  constructor(private readonly costs: ClientCostsService) {}

  @Get()
  report(@Query('period') period: string) {
    return this.costs.report(period);
  }
}

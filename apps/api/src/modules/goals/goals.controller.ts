import { Body, Controller, Get, Param, Put, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { TenantGuard } from '../auth/tenant.guard';
import { PermissionsGuard, RequirePermission } from '../auth/permissions.guard';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { FeatureGuard, RequireFeature } from '../billing/feature.guard';
import { SaveGoalsDto } from './goals.dto';
import { GoalsService } from './goals.service';

/**
 * Metas mensais de vendas por consultor (docs/metas.md). Cadastrar: `team.manage`; ver o
 * progresso: `reports.view`. O mês é o do fuso do cliente.
 */
@Controller()
@UseGuards(JwtAuthGuard, TenantGuard, PermissionsGuard, FeatureGuard)
@RequireFeature('consultant_ranking')
export class GoalsController {
  constructor(private readonly svc: GoalsService) {}

  @Get('sales-goals/:month')
  @RequirePermission('reports.view')
  list(@CurrentUser() u: AuthUser, @Param('month') month: string) {
    return this.svc.list(u, month);
  }

  @Put('sales-goals/:month')
  @RequirePermission('team.manage')
  save(@CurrentUser() u: AuthUser, @Param('month') month: string, @Body() dto: SaveGoalsDto) {
    return this.svc.save(u, month, dto);
  }

  @Get('reports/goals')
  @RequirePermission('reports.view')
  progress(@CurrentUser() u: AuthUser, @Query('month') month?: string) {
    return this.svc.progress(u, month);
  }
}

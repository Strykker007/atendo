import { BadRequestException, Body, Controller, Get, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { PermissionsGuard, RequirePermission } from '../auth/permissions.guard';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { periodOf } from './usage.service';
import { BudgetDto } from './meta-costs.dto';
import { MetaCostsService } from './meta-costs.service';

/** "Atualizar agora" na tela: no máximo uma leitura da Meta a cada 10 min por cliente */
const REFRESH_MIN_MS = 10 * 60_000;

@Controller('billing')
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
export class MetaCostsController {
  /** última leitura manual por cliente (memória da réplica: basta para não martelar a Meta) */
  private readonly ultimaLeitura = new Map<string, number>();

  constructor(private readonly costs: MetaCostsService) {}

  private tenant(user: AuthUser) {
    if (!user.tenantId) throw new BadRequestException('Entre como um cliente para ver o gasto com a Meta.');
    return user.tenantId;
  }

  @Get('meta-costs')
  @RequirePermission('billing.manage')
  summary(@CurrentUser() user: AuthUser, @Query('period') period?: string) {
    const p = period && /^\d{4}-(0[1-9]|1[0-2])$/.test(period) ? period : periodOf();
    return this.costs.summary(this.tenant(user), p);
  }

  @Post('meta-costs/refresh')
  @RequirePermission('billing.manage')
  async refresh(@CurrentUser() user: AuthUser) {
    const tenantId = this.tenant(user);
    const ultima = this.ultimaLeitura.get(tenantId) ?? 0;
    if (Date.now() - ultima < REFRESH_MIN_MS) throw new BadRequestException('O gasto foi atualizado há pouco. Tente de novo em alguns minutos.');
    this.ultimaLeitura.set(tenantId, Date.now());
    await this.costs.syncTenant(tenantId);
    return { ok: true };
  }

  @Patch('meta-budget')
  @RequirePermission('billing.manage')
  budget(@CurrentUser() user: AuthUser, @Body() dto: BudgetDto) {
    return this.costs.setBudget(this.tenant(user), dto.budget ?? null);
  }
}

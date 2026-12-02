import { Body, Controller, Delete, Get, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard, RequirePermission } from '../auth/permissions.guard';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { FeatureGuard, RequireFeature } from '../billing/feature.guard';
import { ReportsService } from './reports.service';

@Controller('reports')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@RequirePermission('reports.view')
/** Rotas dos relatórios. O cálculo (e a documentação de cada um) está em ReportsService. */
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Post('run')
  run(@CurrentUser() u: AuthUser, @Body() body: unknown) {
    return this.reports.run(u, body);
  }

  @Get('overview')
  overview(@CurrentUser() u: AuthUser, @Query() q: Record<string, string | undefined>) {
    return this.reports.overview(u, q);
  }

  @Get('companies')
  byCompany(@CurrentUser() u: AuthUser, @Query() q: Record<string, string | undefined>) {
    return this.reports.byCompany(u, q);
  }

  @Get('companies/options')
  companyOptions(@CurrentUser() u: AuthUser) {
    return this.reports.companyOptions(u);
  }

  @Get('attendances')
  attendances(@CurrentUser() u: AuthUser, @Query() q: Record<string, string | undefined>) {
    return this.reports.attendances(u, q);
  }

  @Get('sales/details')
  salesDetails(@CurrentUser() u: AuthUser, @Query() q: Record<string, string | undefined>) {
    return this.reports.salesDetails(u, q);
  }

  @Get('ranking-consultants')
  @UseGuards(FeatureGuard)
  @RequireFeature('consultant_ranking')
  rankingConsultants(@CurrentUser() u: AuthUser, @Query() q: Record<string, string | undefined>) {
    return this.reports.rankingConsultants(u, q);
  }

  @Get('daily-email')
  dailyEmail(@CurrentUser() u: AuthUser) {
    return this.reports.dailyEmail(u);
  }

  @Put('daily-email')
  @UseGuards(FeatureGuard)
  @RequireFeature('daily_report')
  setDailyEmail(@CurrentUser() u: AuthUser, @Body() body: unknown) {
    return this.reports.setDailyEmail(u, body);
  }

  @Get('saved')
  saved(@CurrentUser() u: AuthUser) {
    return this.reports.saved(u);
  }

  @Post('saved')
  save(@CurrentUser() u: AuthUser, @Body() body: { name: string; definition: unknown }) {
    return this.reports.save(u, body);
  }

  @Delete('saved/:id')
  remove(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.reports.remove(u, id);
  }
}

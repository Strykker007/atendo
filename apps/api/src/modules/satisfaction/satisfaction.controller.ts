import { Body, Controller, Delete, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { TenantGuard } from '../auth/tenant.guard';
import { RolesGuard } from '../auth/roles.guard';
import { PermissionsGuard, RequirePermission } from '../auth/permissions.guard';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { FeatureGuard, RequireFeature } from '../billing/feature.guard';
import { SurveyDto, UpdateSurveyDto } from './satisfaction.dto';
import { SatisfactionSurveysService } from './satisfaction-surveys.service';
import { SatisfactionReportService } from './satisfaction-report.service';

/**
 * Pesquisas de satisfação (docs/pesquisa-de-satisfacao.md). Listar é de todos (o modal de
 * encerrar precisa); criar/editar: `settings.manage`. Excluir = desativar: as respostas guardam
 * o id e o relatório do mês fechado não pode perder a linha.
 */
@Controller('satisfaction-surveys')
@UseGuards(JwtAuthGuard, TenantGuard, RolesGuard, PermissionsGuard, FeatureGuard)
@RequireFeature('satisfaction_surveys')
export class SatisfactionSurveysController {
  constructor(private readonly svc: SatisfactionSurveysService) {}

  @Get()
  list(@CurrentUser() u: AuthUser) {
    return this.svc.list(u);
  }

  @Post()
  @RequirePermission('settings.manage')
  create(@CurrentUser() u: AuthUser, @Body() dto: SurveyDto) {
    return this.svc.create(u, dto);
  }

  @Patch(':id')
  @RequirePermission('settings.manage')
  update(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: UpdateSurveyDto) {
    return this.svc.update(u, id, dto);
  }

  @Delete(':id')
  @RequirePermission('settings.manage')
  remove(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.remove(u, id);
  }
}

/**
 * Relatório de satisfação (docs/pesquisa-de-satisfacao.md#relatório). Base: pesquisas ENVIADAS
 * no período (as que falharam no envio ficam fora — o cliente nunca as viu). O consultor é o
 * congelado na resposta, não o dono atual da conversa.
 */
@Controller('reports/satisfaction')
@UseGuards(JwtAuthGuard, TenantGuard, PermissionsGuard, FeatureGuard)
@RequireFeature('satisfaction_surveys')
@RequirePermission('reports.view')
export class SatisfactionReportController {
  constructor(private readonly svc: SatisfactionReportService) {}

  @Get()
  report(@CurrentUser() u: AuthUser, @Query() q: Record<string, string | undefined>) {
    return this.svc.report(u, q);
  }
}

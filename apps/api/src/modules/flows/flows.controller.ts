import { Body, Controller, Delete, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { PermissionsGuard, RequirePermission } from '../auth/permissions.guard';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { FeatureGuard, RequireFeature } from '../billing/feature.guard';
import { Throttle } from '@nestjs/throttler';
import { FlowStopService } from './flow-stop.service';
import { ActiveDto, FlowDto, IdsDto, ReorderFlowsDto, StartDto, TestHttpDto, TransformPreviewDto, UpdateFlowDto } from './flows.dto';
import { FlowsService } from './flows.service';

/** Fluxos de automação — funcionalidade plugável no plano (`features: ['flows']`). */
@Controller('flows')
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard, FeatureGuard)
@RequireFeature('flows')
export class FlowsController {
  constructor(private readonly svc: FlowsService) {}

  @Get()
  list(@CurrentUser() u: AuthUser) {
    return this.svc.list(u);
  }

  @Get(':id')
  one(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.one(u, id);
  }

  @Get(':id/references')
  references(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.references(u, id);
  }

  @Post()
  @RequirePermission('flows.manage')
  create(@CurrentUser() u: AuthUser, @Body() dto: FlowDto) {
    return this.svc.create(u, dto);
  }

  @Patch('reorder')
  @RequirePermission('flows.manage')
  reorder(@CurrentUser() u: AuthUser, @Body() dto: ReorderFlowsDto) {
    return this.svc.reorder(u, dto);
  }

  @Patch(':id')
  @RequirePermission('flows.manage')
  update(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() body: UpdateFlowDto) {
    return this.svc.update(u, id, body);
  }

  @Delete(':id')
  @RequirePermission('flows.manage')
  remove(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.remove(u, id);
  }

  @Post('test-http')
  @RequirePermission('flows.manage')
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  testHttp(@CurrentUser() u: AuthUser, @Body() dto: TestHttpDto) {
    return this.svc.testHttp(u, dto);
  }

  @Post('transform-preview')
  @RequirePermission('flows.manage')
  @Throttle({ default: { ttl: 60_000, limit: 120 } })
  transformPreview(@CurrentUser() u: AuthUser, @Body() dto: TransformPreviewDto) {
    return this.svc.transformPreview(u, dto);
  }

  @Post('delete')
  @RequirePermission('flows.manage')
  removeBatch(@CurrentUser() u: AuthUser, @Body() dto: IdsDto) {
    return this.svc.removeBatch(u, dto);
  }

  @Post(':id/duplicate')
  @RequirePermission('flows.manage')
  duplicate(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.duplicate(u, id);
  }

  @Post('duplicate')
  @RequirePermission('flows.manage')
  duplicateBatch(@CurrentUser() u: AuthUser, @Body() dto: IdsDto) {
    return this.svc.duplicateBatch(u, dto);
  }

  @Post('active')
  @RequirePermission('flows.manage')
  setActiveBatch(@CurrentUser() u: AuthUser, @Body() dto: ActiveDto) {
    return this.svc.setActiveBatch(u, dto);
  }

  @Get(':id/export')
  @RequirePermission('flows.manage')
  export(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.export(u, id);
  }

  @Post('export')
  @RequirePermission('flows.manage')
  exportBatch(@CurrentUser() u: AuthUser, @Body() dto: IdsDto) {
    return this.svc.exportBatch(u, dto);
  }

  @Post('import')
  @RequirePermission('flows.manage')
  import(@CurrentUser() u: AuthUser, @Body() body: unknown) {
    return this.svc.import(u, body);
  }

  @Get(':id/runs')
  runs(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.runs(u, id);
  }

  @Post(':id/start')
  start(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: StartDto) {
    return this.svc.start(u, id, dto);
  }
}

/** Parar o fluxo da conversa — fora do guard de feature (quem tem run ativo precisa poder parar). */
@Controller('conversations')
@UseGuards(JwtAuthGuard)
export class FlowStopController {
  constructor(private readonly svc: FlowStopService) {}

  @Post(':id/flow/stop')
  stop(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.stop(u, id);
  }

  @Post(':id/flow/cancel')
  cancel(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.cancel(u, id);
  }

  @Get(':id/flow')
  active(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.active(u, id);
  }
}

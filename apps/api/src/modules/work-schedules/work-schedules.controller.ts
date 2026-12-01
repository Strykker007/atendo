import { Body, Controller, Delete, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard, RequirePermission } from '../auth/permissions.guard';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { PlanLimitGuard, RequireLimit } from '../billing/plan-limit.guard';
import { AssignScheduleDto, MakePermanentDto, OverrideDto, RenewTemporaryDto, ScheduleDto, TemporaryUserDto, UpdateScheduleDto } from './work-schedules.dto';
import { WorkSchedulesService } from './work-schedules.service';

/** Modelos de escala do tenant e vínculo com colaboradores (docs/escalas.md). */
@Controller('work-schedules')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@RequirePermission('team.manage')
export class WorkSchedulesController {
  constructor(private readonly svc: WorkSchedulesService) {}

  @Get()
  list(@CurrentUser() u: AuthUser) {
    return this.svc.list(u);
  }

  @Post()
  create(@CurrentUser() u: AuthUser, @Body() dto: ScheduleDto) {
    return this.svc.create(u, dto);
  }

  @Patch(':id')
  update(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: UpdateScheduleDto) {
    return this.svc.update(u, id, dto);
  }

  @Delete(':id')
  remove(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.remove(u, id);
  }

  @Get('team')
  team(@CurrentUser() u: AuthUser) {
    return this.svc.team(u);
  }

  @Get('overrides')
  overrides(@CurrentUser() u: AuthUser) {
    return this.svc.overrides(u);
  }

  @Post('overrides')
  createOverride(@CurrentUser() u: AuthUser, @Body() dto: OverrideDto) {
    return this.svc.createOverride(u, dto);
  }

  @Delete('overrides/:id')
  revokeOverride(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.revokeOverride(u, id);
  }
}

/** Vínculo de escala e contas temporárias / descartáveis (docs/escalas.md). */
@Controller('users')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@RequirePermission('team.manage')
export class UsersScheduleController {
  constructor(private readonly svc: WorkSchedulesService) {}

  @Patch(':id/schedule')
  assign(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: AssignScheduleDto) {
    return this.svc.assign(u, id, dto);
  }

  @Get('temporary')
  temporary(@CurrentUser() u: AuthUser) {
    return this.svc.temporary(u);
  }

  @Post('temporary')
  @UseGuards(PlanLimitGuard)
  @RequireLimit('maxAgents')
  createTemporary(@CurrentUser() u: AuthUser, @Body() dto: TemporaryUserDto) {
    return this.svc.createTemporary(u, dto);
  }

  @Post('temporary/:id/renew')
  renewTemporary(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: RenewTemporaryDto) {
    return this.svc.renewTemporary(u, id, dto);
  }

  @Post('temporary/:id/make-permanent')
  makePermanent(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: MakePermanentDto) {
    return this.svc.makePermanent(u, id, dto);
  }

  @Post('temporary/:id/expire')
  expireTemporary(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.expireTemporary(u, id);
  }
}

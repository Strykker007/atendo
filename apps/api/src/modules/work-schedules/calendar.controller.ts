import { Body, Controller, Delete, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard, RequirePermission } from '../auth/permissions.guard';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { ExceptionDto, MoveDto } from './calendar.dto';
import { ScheduleCalendarService } from './schedule-calendar.service';

/**
 * Calendário da escala (docs/escalas.md#calendário): os turnos de cada dia calculados da regra,
 * com as exceções (folga, turno extra, troca) que o gestor lança arrastando no quadro.
 */
@Controller('work-schedules')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@RequirePermission('team.manage')
export class ScheduleCalendarController {
  constructor(private readonly svc: ScheduleCalendarService) {}

  @Get('calendar')
  calendar(@CurrentUser() u: AuthUser, @Query('from') from: string, @Query('to') to: string) {
    return this.svc.calendar(u, from, to);
  }

  @Post('exceptions')
  createException(@CurrentUser() u: AuthUser, @Body() dto: ExceptionDto) {
    return this.svc.createException(u, dto);
  }

  @Delete('exceptions/:id')
  removeException(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.removeException(u, id);
  }

  @Post('exceptions/move')
  move(@CurrentUser() u: AuthUser, @Body() dto: MoveDto) {
    return this.svc.move(u, dto);
  }
}

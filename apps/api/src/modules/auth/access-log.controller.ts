import { Controller, Get, Param, ParseUUIDPipe, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from './jwt-auth.guard';
import { PermissionsGuard, RequirePermission } from './permissions.guard';
import { CurrentUser, type AuthUser } from './current-user.decorator';
import { AccessLogService } from './access-log.service';

/**
 * Registro de acessos (docs/registro-de-acessos.md): quem esteve logado em cada dia e o histórico
 * de logins de uma pessoa, em calendário. Dias e horas no fuso do cliente.
 */
@Controller('access-log')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@RequirePermission('team.manage')
export class AccessLogController {
  constructor(private readonly svc: AccessLogService) {}

  @Get('people')
  people(@CurrentUser() u: AuthUser) {
    return this.svc.people(u);
  }

  @Get('day')
  day(@CurrentUser() u: AuthUser, @Query('date') date?: string) {
    return this.svc.day(u, date);
  }

  @Get('user/:id')
  user(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query('month') month?: string) {
    return this.svc.user(u, id, month);
  }
}

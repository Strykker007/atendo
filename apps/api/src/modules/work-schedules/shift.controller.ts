import { Controller, Get, HttpCode, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard, ShiftLockOk } from '../auth/jwt-auth.guard';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { ShiftService } from './shift.service';

/**
 * Tela de fim de turno (docs/escalas.md#fim-de-turno). Funciona com a sessão travada: é tudo
 * que a pessoa ainda pode fazer depois que o turno acabou — ver o resumo, devolver os
 * atendimentos abertos para a fila (o cliente não fica preso com quem saiu) e pedir mais tempo.
 */
@Controller('me/shift')
@UseGuards(JwtAuthGuard)
@ShiftLockOk()
export class ShiftController {
  constructor(private readonly svc: ShiftService) {}

  @Get()
  summary(@CurrentUser() u: AuthUser) {
    return this.svc.summary(u);
  }

  @Post('handoff')
  @HttpCode(200)
  handoff(@CurrentUser() u: AuthUser, @Query('auto') auto?: string) {
    return this.svc.handoff(u, auto);
  }
}

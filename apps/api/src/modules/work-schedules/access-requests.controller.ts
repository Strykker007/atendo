import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard, RequirePermission } from '../auth/permissions.guard';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { ApproveDto, CreateRequestDto, TokenDto } from './access-requests.dto';
import { PublicAccessRequestsService } from './public-access-requests.service';
import { AccessRequestsService } from './access-requests.service';

/**
 * Pedido de autorização de plantão pela tela de login (docs/escalas.md#pedido-de-autorização).
 * Sem sessão: quem foi barrado pela escala recebe no 403 do login um `requestToken` (30 min,
 * segredo próprio) que só abre estas três rotas.
 */
@Controller('auth/access-requests')
@Throttle({ default: { ttl: 60_000, limit: 20 } })
export class PublicAccessRequestsController {
  constructor(private readonly svc: PublicAccessRequestsService) {}

  @Post('approvers')
  @HttpCode(200)
  approvers(@Body() dto: TokenDto) {
    return this.svc.approvers(dto);
  }

  @Post()
  @HttpCode(200)
  create(@Body() dto: CreateRequestDto) {
    return this.svc.create(dto);
  }

  @Post('status')
  @HttpCode(200)
  status(@Body() dto: TokenDto) {
    return this.svc.status(dto);
  }
}

/** Lado do gestor: pedidos pendentes, aprovar (escolhendo até quando) ou recusar. */
@Controller('work-schedules/access-requests')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@RequirePermission('team.manage')
export class AccessRequestsController {
  constructor(private readonly svc: AccessRequestsService) {}

  @Get()
  list(@CurrentUser() u: AuthUser) {
    return this.svc.list(u);
  }

  @Post(':id/approve')
  approve(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ApproveDto) {
    return this.svc.approve(u, id, dto);
  }

  @Post(':id/deny')
  deny(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.deny(u, id);
  }
}

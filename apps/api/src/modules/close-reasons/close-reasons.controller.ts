import { Body, Controller, Delete, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { TenantGuard } from '../auth/tenant.guard';
import { RolesGuard } from '../auth/roles.guard';
import { PermissionsGuard, RequirePermission } from '../auth/permissions.guard';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { CloseReasonDto, OrderDto, UpdateCloseReasonDto } from './close-reasons.dto';
import { CloseReasonsService } from './close-reasons.service';

/**
 * Motivos de encerramento (docs/06-modelo-de-dados.md#encerramento). Listar é de todos (o modal
 * de encerrar precisa); cadastrar/editar: `settings.manage`. Excluir = desativar: o histórico
 * guarda o id e o nome, e o relatório do mês fechado não pode perder a linha.
 */
@Controller('close-reasons')
@UseGuards(JwtAuthGuard, TenantGuard, RolesGuard, PermissionsGuard)
export class CloseReasonsController {
  constructor(private readonly svc: CloseReasonsService) {}

  @Get()
  list(@CurrentUser() u: AuthUser) {
    return this.svc.list(u);
  }

  @Post()
  @RequirePermission('settings.manage')
  create(@CurrentUser() u: AuthUser, @Body() dto: CloseReasonDto) {
    return this.svc.create(u, dto);
  }

  @Patch('order')
  @RequirePermission('settings.manage')
  order(@CurrentUser() u: AuthUser, @Body() dto: OrderDto) {
    return this.svc.order(u, dto);
  }

  @Patch(':id')
  @RequirePermission('settings.manage')
  update(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: UpdateCloseReasonDto) {
    return this.svc.update(u, id, dto);
  }

  @Delete(':id')
  @RequirePermission('settings.manage')
  remove(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.remove(u, id);
  }
}

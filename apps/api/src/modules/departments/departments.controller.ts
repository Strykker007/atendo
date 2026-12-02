import { Body, Controller, Delete, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard, RequirePermission } from '../auth/permissions.guard';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { DepartmentDto } from './departments.dto';
import { DepartmentsService } from './departments.service';

/**
 * Departamentos (Vendas, Suporte, Balcão…). A listagem é aberta a toda a equipe — o filtro da
 * fila, a etiqueta da conversa e a transferência precisam dela. Criar, editar e escolher quem
 * participa é gestão de equipe (`team.manage`). Ver docs/departamentos.md.
 */
@Controller('departments')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class DepartmentsController {
  constructor(private readonly svc: DepartmentsService) {}

  @Get()
  list(@CurrentUser() u: AuthUser) {
    return this.svc.list(u);
  }

  @Post()
  @RequirePermission('team.manage')
  create(@CurrentUser() u: AuthUser, @Body() dto: DepartmentDto) {
    return this.svc.create(u, dto);
  }

  @Patch(':id')
  @RequirePermission('team.manage')
  update(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: Partial<DepartmentDto>) {
    return this.svc.update(u, id, dto);
  }

  @Delete(':id')
  @RequirePermission('team.manage')
  remove(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.remove(u, id);
  }
}


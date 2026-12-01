import { BadRequestException, Body, ConflictException, Controller, Delete, Get, NotFoundException, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { TenantGuard } from '../auth/tenant.guard';
import { RolesGuard } from '../auth/roles.guard';
import { PermissionsGuard, RequirePermission } from '../auth/permissions.guard';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { CloseReasonDto, OrderDto, UpdateCloseReasonDto } from './close-reasons.dto';
import { select } from './close-reasons.service';

export const CLOSE_REASONS_MAX = 100;

/**
 * Motivos de encerramento (docs/06-modelo-de-dados.md#encerramento). Listar é de todos (o modal
 * de encerrar precisa); cadastrar/editar: `settings.manage`. Excluir = desativar: o histórico
 * guarda o id e o nome, e o relatório do mês fechado não pode perder a linha.
 */
@Controller('close-reasons')
@UseGuards(JwtAuthGuard, TenantGuard, RolesGuard, PermissionsGuard)
export class CloseReasonsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  list(@CurrentUser() u: AuthUser) {
    return this.prisma.closeReason.findMany({ where: { tenantId: u.tenantId }, orderBy: [{ position: 'asc' }, { name: 'asc' }], select });
  }

  @Post()
  @RequirePermission('settings.manage')
  async create(@CurrentUser() u: AuthUser, @Body() dto: CloseReasonDto) {
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('Dê um nome ao motivo');
    const total = await this.prisma.closeReason.count({ where: { tenantId: u.tenantId, isActive: true } });
    if (total >= CLOSE_REASONS_MAX) throw new BadRequestException(`Limite de ${CLOSE_REASONS_MAX} motivos ativos`);
    // nome de um motivo desativado: reativa em vez de duplicar (o histórico continua no mesmo id)
    const antigo = await this.prisma.closeReason.findFirst({ where: { tenantId: u.tenantId, name } });
    if (antigo) {
      if (antigo.isActive) throw new ConflictException('Já existe um motivo com esse nome');
      return this.prisma.closeReason.update({ where: { id: antigo.id }, data: { isActive: true, outcome: dto.outcome ?? 'both', ignoreInReports: dto.ignoreInReports ?? false, requiresTag: dto.requiresTag ?? false, ...(dto.color && { color: dto.color }) }, select });
    }
    return this.prisma.closeReason.create({ data: { tenantId: u.tenantId, name, outcome: dto.outcome ?? 'both', ignoreInReports: dto.ignoreInReports ?? false, requiresTag: dto.requiresTag ?? false, position: total, ...(dto.color && { color: dto.color }) }, select });
  }

  @Patch('order')
  @RequirePermission('settings.manage')
  async order(@CurrentUser() u: AuthUser, @Body() dto: OrderDto) {
    await this.prisma.$transaction(dto.ids.map((id, position) => this.prisma.closeReason.updateMany({ where: { id, tenantId: u.tenantId }, data: { position } })));
    return { ok: true };
  }

  @Patch(':id')
  @RequirePermission('settings.manage')
  async update(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: UpdateCloseReasonDto) {
    await this.findOrThrow(u.tenantId, id);
    const name = dto.name?.trim();
    if (name === '') throw new BadRequestException('Dê um nome ao motivo');
    return this.prisma.closeReason
      .update({ where: { id }, data: { ...(name && { name }), ...(dto.color && { color: dto.color }), ...(dto.outcome && { outcome: dto.outcome }), ...(dto.isActive !== undefined && { isActive: dto.isActive }), ...(dto.ignoreInReports !== undefined && { ignoreInReports: dto.ignoreInReports }), ...(dto.requiresTag !== undefined && { requiresTag: dto.requiresTag }) }, select })
      .catch((e) => {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException('Já existe um motivo com esse nome');
        throw e;
      });
  }

  /** Desativa (some do encerramento e do filtro de novos); histórico e relatório continuam com o nome. */
  @Delete(':id')
  @RequirePermission('settings.manage')
  async remove(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    await this.findOrThrow(u.tenantId, id);
    await this.prisma.closeReason.update({ where: { id }, data: { isActive: false } });
    return { ok: true };
  }

  private async findOrThrow(tenantId: string, id: string) {
    if (!(await this.prisma.closeReason.findFirst({ where: { id, tenantId }, select: { id: true } }))) throw new NotFoundException('Motivo não encontrado');
  }
}

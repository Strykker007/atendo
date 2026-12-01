import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles, RolesGuard } from '../auth/roles.guard';
import { NoTenantOk } from '../auth/tenant.guard';
import { ConversationsGateway, isOwner } from '../conversations/conversations.gateway';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { CreateNoticeDto, UpdateNoticeDto } from './notices.dto';

/** quantos avisos o sino mostra — é histórico recente, não arquivo */
const ACTIVE_LIMIT = 30;

/**
 * Avisos globais do dono do sistema (docs/avisos.md). Não são de tenant: valem para todo
 * cliente logado, chegam ao vivo pelo socket (`system_notice`) e ficam no sino enquanto ativos.
 */
@Controller()
@UseGuards(JwtAuthGuard, RolesGuard)
export class NoticesController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly gateway: ConversationsGateway,
  ) {}

  /** Avisos ativos — para os clientes. O dono escreveu os avisos: o sino dele fica vazio. */
  @Get('notices/active')
  @NoTenantOk()
  active(@CurrentUser() u: AuthUser) {
    if (isOwner(u)) return [];
    return this.prisma.systemNotice.findMany({ where: { active: true }, orderBy: { createdAt: 'desc' }, take: ACTIVE_LIMIT });
  }

  @Get('super-admin/notices')
  @NoTenantOk()
  @Roles('super_admin')
  list() {
    return this.prisma.systemNotice.findMany({ orderBy: { createdAt: 'desc' }, take: 100 });
  }

  @Post('super-admin/notices')
  @NoTenantOk()
  @Roles('super_admin')
  async create(@Body() dto: CreateNoticeDto) {
    const notice = await this.prisma.systemNotice.create({ data: { title: dto.title.trim(), message: dto.message.trim(), type: dto.type ?? 'INFO' } });
    this.gateway.emitSystemNotice(notice);
    return notice;
  }

  /** Desativar tira do sino de todos (não reenvia o popup ao reativar). */
  @Patch('super-admin/notices/:id')
  @NoTenantOk()
  @Roles('super_admin')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateNoticeDto) {
    return this.prisma.systemNotice.update({ where: { id }, data: { active: dto.active } });
  }
}

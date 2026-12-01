import { BadRequestException, Body, Controller, ForbiddenException, Get, NotFoundException, Param, Post, UseGuards } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { TenantGuard } from '../auth/tenant.guard';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { PauseDto } from './attendance-queue.dto';
import { AgentPauseService, AttendanceQueueService } from './attendance-queue.service';

/** Fila e pausa (docs/fila-de-atendimento.md). Qualquer pessoa da equipe usa a própria pausa. */
@Controller('queue')
@UseGuards(JwtAuthGuard, TenantGuard)
export class AttendanceQueueController {
  constructor(
    private readonly queue: AttendanceQueueService,
    private readonly pauses: AgentPauseService,
    private readonly prisma: PrismaService,
  ) {}

  @Get('status')
  status(@CurrentUser() u: AuthUser) {
    return this.queue.status(u);
  }

  @Post('pause')
  async pause(@CurrentUser() u: AuthUser, @Body() dto: PauseDto) {
    if (u.impersonatorId) throw new BadRequestException('Quem está "entrando como" não entra em pausa pela pessoa.');
    const p = await this.pauses.pause(u.tenantId, u.id, dto.reason, dto.minutes ?? null);
    return { pause: p };
  }

  @Post('resume')
  async resume(@CurrentUser() u: AuthUser) {
    const r = await this.pauses.resume(u.tenantId, u.id, u.id);
    this.queue.kick(u.tenantId);
    return r;
  }

  /** Gerente tira alguém da pausa (esqueceu ligado). */
  @Post('agents/:id/resume')
  async resumeOther(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    if (!(u.role === 'super_admin' || u.permissions?.includes('conversations.view_all'))) throw new ForbiddenException('Só quem acompanha a equipe tira outra pessoa da pausa.');
    const alvo = await this.prisma.user.findFirst({ where: { id, tenantId: u.tenantId }, select: { id: true } });
    if (!alvo) throw new NotFoundException('Pessoa não encontrada.');
    const r = await this.pauses.resume(u.tenantId, id, u.id);
    this.queue.kick(u.tenantId);
    return r;
  }
}

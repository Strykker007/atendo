import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuthService } from '../auth/auth.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard, RequirePermission } from '../auth/permissions.guard';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { creatorCompanyIds, teamWhere } from '../auth/team-scope';
import { ShiftAccessService } from '../auth/shift-access.service';
import { PlanLimitGuard, RequireLimit } from '../billing/plan-limit.guard';
import { UsageService } from '../billing/usage.service';
import { TenantProvisioningService } from '../tenants/tenant-provisioning.service';
import { ConversationsGateway } from '../conversations/conversations.gateway';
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
  constructor(
    private readonly prisma: PrismaService,
    private readonly auth: AuthService,
    private readonly shift: ShiftAccessService,
    private readonly provisioning: TenantProvisioningService,
    private readonly gateway: ConversationsGateway,
    private readonly usage: UsageService,
  ) {}

  /** Associa (ou tira) a escala de um colaborador. Gerente só mexe em atendentes, como na equipe. */
  @Patch(':id/schedule')
  async assign(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: AssignScheduleDto) {
    if (dto.scheduleId) {
      const ok = await this.prisma.workSchedule.count({ where: { id: dto.scheduleId, tenantId: u.tenantId } });
      if (!ok) throw new BadRequestException('Escala não encontrada.');
    }
    const roles = u.role === 'manager' ? ['agent' as const] : ['agent' as const, 'manager' as const];
    const { count } = await this.prisma.user.updateMany({ where: { id, tenantId: u.tenantId, role: { in: roles }, ...teamWhere(u) }, data: { scheduleId: dto.scheduleId ?? null } });
    if (!count) throw new BadRequestException('Este colaborador não pode receber escala (admins nunca são travados por horário).');
    // escala nova pode deixar a pessoa fora do turno: reavalia já
    await this.shift.cutSessions([id]);
    this.gateway.emitShiftLocked(u.tenantId, id);
    return { ok: true };
  }

  @Get('temporary')
  async temporary(@CurrentUser() u: AuthUser) {
    const rows = await this.prisma.user.findMany({
      where: { tenantId: u.tenantId, isTemporary: true, ...teamWhere(u) },
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: { id: true, name: true, email: true, isActive: true, accessExpiresAt: true, expiredAt: true, lastLoginAt: true, createdAt: true, schedule: { select: { id: true, name: true } }, temporaryCreatedBy: { select: { id: true, name: true } } },
    });
    const now = new Date();
    return rows.map((r) => ({ ...r, status: r.expiredAt || (r.accessExpiresAt && r.accessExpiresAt <= now) ? 'EXPIRED' : r.isActive ? 'ACTIVE' : 'INACTIVE' }));
  }

  /**
   * "Gerar acesso temporário": conta provisória de atendente para freelancer/substituto. A
   * senha volta UMA vez nesta resposta (não fica legível em lugar nenhum). Vencido o prazo, a
   * conta expira sozinha e não serve para outro dia.
   */
  @Post('temporary')
  @UseGuards(PlanLimitGuard)
  @RequireLimit('maxAgents')
  async createTemporary(@CurrentUser() u: AuthUser, @Body() dto: TemporaryUserDto) {
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('Informe o nome.');
    if (dto.scheduleId) {
      const ok = await this.prisma.workSchedule.count({ where: { id: dto.scheduleId, tenantId: u.tenantId } });
      if (!ok) throw new BadRequestException('Escala não encontrada.');
    }
    const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: u.tenantId }, select: { slug: true } });
    const domain = tenant.slug.replace(/^-+|-+$/g, '') || 'conta';
    const email = `plantao-${randomBytes(4).toString('hex')}@${domain}.temp`;
    const password = randomBytes(9).toString('base64url');
    const now = new Date();
    const accessExpiresAt = new Date(now.getTime() + dto.hours * 3_600_000);
    const user = await this.prisma.user.create({
      data: {
        tenantId: u.tenantId, email, name, role: 'agent', passwordHash: await this.auth.hashPassword(password), passwordSetAt: now,
        isTemporary: true, accessExpiresAt, scheduleId: dto.scheduleId ?? null, temporaryCreatedById: u.impersonatorId ? null : u.id,
      },
      select: { id: true, name: true, email: true },
    });
    await this.provisioning.linkRoleProfile(u.tenantId, user.id, 'agent');
    // criado por quem é restrito: nasce no(s) condomínio(s) dele (docs/empresas.md#equipe)
    const empresas = creatorCompanyIds(u);
    if (empresas.length) await this.prisma.userCompany.createMany({ data: empresas.map((companyId) => ({ userId: user.id, companyId })), skipDuplicates: true });
    if (dto.numberIds?.length) {
      const valid = await this.prisma.whatsAppNumber.findMany({ where: { id: { in: dto.numberIds }, tenantId: u.tenantId, deletedAt: null }, select: { id: true } });
      await this.prisma.userNumber.createMany({ data: valid.map((n) => ({ userId: user.id, numberId: n.id })), skipDuplicates: true });
    }
    return { ...user, password, accessExpiresAt };
  }

  /**
   * Renova um acesso temporário (expirado ou ainda valendo): volta a valer por `hours` horas a partir
   * de agora, com a mesma conta e a mesma senha. Reativar pela Equipe não basta: a conta continuaria
   * expirada (docs/escalas.md#renovar-acesso-temporário).
   */
  @Post('temporary/:id/renew')
  async renewTemporary(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: RenewTemporaryDto) {
    const target = await this.prisma.user.findFirst({ where: { id, tenantId: u.tenantId, isTemporary: true, ...teamWhere(u) }, select: { id: true, isActive: true } });
    if (!target) throw new NotFoundException('Acesso temporário não encontrado.');
    // conta desativada volta a ocupar vaga do plano: mesma conta da criação (PlanLimitGuard)
    if (!target.isActive) await this.usage.assertRoom(u.tenantId, 'maxAgents');
    const accessExpiresAt = new Date(Date.now() + dto.hours * 3_600_000);
    await this.prisma.user.update({ where: { id: target.id }, data: { isActive: true, expiredAt: null, accessExpiresAt } });
    return { ok: true, accessExpiresAt };
  }

  /**
   * Temporário que ficou na equipe: vira conta normal (sem prazo, ativa). Login provisório exige
   * o e-mail real; com e-mail novo, a senha do plantão deixa de valer e a pessoa define a dela pelo
   * convite. Mesmo e-mail com senha já definida (aceitou convite antes): entra direto com a dela.
   * (docs/escalas.md#tornar-permanente)
   */
  @Post('temporary/:id/make-permanent')
  async makePermanent(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: MakePermanentDto) {
    const target = await this.prisma.user.findFirst({ where: { id, tenantId: u.tenantId, isTemporary: true, ...teamWhere(u) }, select: { id: true, isActive: true, email: true, passwordSetAt: true } });
    if (!target) throw new NotFoundException('Acesso temporário não encontrado.');
    const email = dto.email?.trim().toLowerCase() || target.email?.toLowerCase() || '';
    if (!email || email.endsWith('.temp')) throw new BadRequestException('Informe o e-mail da pessoa: o login provisório (plantao-…@….temp) não serve para a conta permanente.');
    const trocouEmail = email !== target.email?.toLowerCase();
    if (trocouEmail) {
      const dono = await this.prisma.user.findFirst({ where: { email: { equals: email, mode: 'insensitive' }, id: { not: target.id } }, select: { id: true } });
      if (dono) throw new BadRequestException('Este e-mail já é login de outra conta.');
    }
    // expirado/desativado volta a ocupar vaga do plano (mesma conta da criação)
    if (!target.isActive) await this.usage.assertRoom(u.tenantId, 'maxAgents');
    const convidar = trocouEmail || !target.passwordSetAt;
    await this.prisma.user.update({
      where: { id: target.id },
      data: {
        isTemporary: false, accessExpiresAt: null, expiredAt: null, isActive: true, email,
        // senha do plantão foi entregue por terceiros: com login novo, só vale a que a pessoa definir
        ...(convidar && { passwordHash: await this.auth.hashPassword(randomBytes(24).toString('base64url')), passwordSetAt: null, invitedAt: new Date() }),
      },
    });
    if (!convidar) return { ok: true, invited: false };
    const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: u.tenantId }, select: { name: true } });
    const link = await this.auth.sendInvite(target.id, u.name, tenant.name).catch(() => null);
    return { ok: true, invited: true, emailSent: !!link, inviteLink: link ?? (await this.auth.inviteLink(target.id)).link };
  }

  /** Encerra o acesso temporário antes do prazo (status EXPIRED, sessões derrubadas). */
  @Post('temporary/:id/expire')
  async expireTemporary(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const target = await this.prisma.user.findFirst({ where: { id, tenantId: u.tenantId, isTemporary: true, expiredAt: null, ...teamWhere(u) }, select: { id: true } });
    if (!target) throw new NotFoundException('Acesso temporário não encontrado ou já expirado.');
    await this.shift.expire(target.id);
    await this.shift.cutSessions([target.id]);
    this.gateway.emitShiftLocked(u.tenantId, target.id);
    return { ok: true };
  }
}

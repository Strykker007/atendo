import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuthService } from '../auth/auth.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard, RequirePermission } from '../auth/permissions.guard';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { creatorCompanyIds, teamWhere } from '../auth/team-scope';
import { ShiftAccessService } from '../auth/shift-access.service';
import { isCyclic, isWithinShift, shiftDuration, type ShiftRule } from '../auth/shift-window';
import { localOf } from '../tenants/schedule-clock';
import { TZ_DEFAULT } from '../../common/time';
import { PlanLimitGuard, RequireLimit } from '../billing/plan-limit.guard';
import { UsageService } from '../billing/usage.service';
import { TenantProvisioningService } from '../tenants/tenant-provisioning.service';
import { isWithinPlannedShift, type DayException } from '../auth/shift-calendar';
import { ConversationsGateway } from '../conversations/conversations.gateway';
import { AssignScheduleDto, MakePermanentDto, OverrideDto, RenewTemporaryDto, ScheduleDto, TemporaryUserDto, UpdateScheduleDto } from './work-schedules.dto';

/**
 * Normaliza e valida a escala. 12x36 sempre é por ciclo (descanso padrão 36h) e exige o dia
 * de referência; comercial é por dias da semana. Custom escolhe: dias da semana OU ciclo.
 */
function cleanSchedule(dto: ScheduleDto) {
  const restHours = dto.type === 'FIXED_12X36' ? (dto.restHours || 36) : dto.type === 'COMMERCIAL_44H' ? 0 : (dto.restHours ?? 0);
  const rule = { ...dto, name: dto.name.trim(), restHours, workDays: [...new Set(dto.workDays ?? [])].sort((a, b) => a - b), anchorDate: dto.anchorDate || null, toleranceMinutes: dto.toleranceMinutes ?? 15, exitGraceMinutes: dto.exitGraceMinutes ?? 0 };
  if (!rule.name) throw new BadRequestException('Informe o nome da escala.');
  if (isCyclic(rule)) {
    if (!rule.anchorDate) throw new BadRequestException('Informe um dia em que o turno começa (referência do ciclo).');
    rule.workDays = [];
  } else {
    if (!rule.workDays.length) throw new BadRequestException('Marque ao menos um dia de trabalho.');
    rule.anchorDate = null;
  }
  if (rule.toleranceMinutes >= shiftDuration(rule)) throw new BadRequestException('A tolerância precisa ser menor que o turno.');
  // a saída de um turno não pode encostar na entrada do próximo
  if (isCyclic(rule) && rule.toleranceMinutes + rule.exitGraceMinutes >= rule.restHours * 60) throw new BadRequestException('As tolerâncias de entrada e saída precisam caber no descanso.');
  return rule;
}

const scheduleSelect = { id: true, name: true, type: true, startTime: true, endTime: true, workDays: true, restHours: true, anchorDate: true, toleranceMinutes: true, exitGraceMinutes: true, users: { select: { id: true, name: true } } } as const;

/** Modelos de escala do tenant e vínculo com colaboradores (docs/escalas.md). */
@Controller('work-schedules')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@RequirePermission('team.manage')
export class WorkSchedulesController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly gateway: ConversationsGateway,
    private readonly shift: ShiftAccessService,
  ) {}

  /** Mudou a regra de quem já está logado: corta agora (a renovação reavalia — docs/escalas.md#corte-imediato). */
  private async cortar(tenantId: string, userIds: string[]) {
    await this.shift.cutSessions(userIds);
    for (const id of userIds) this.gateway.emitShiftLocked(tenantId, id);
  }

  @Get()
  list(@CurrentUser() u: AuthUser) {
    return this.prisma.workSchedule.findMany({ where: { tenantId: u.tenantId }, orderBy: { name: 'asc' }, select: scheduleSelect });
  }

  @Post()
  create(@CurrentUser() u: AuthUser, @Body() dto: ScheduleDto) {
    return this.prisma.workSchedule.create({ data: { tenantId: u.tenantId, ...cleanSchedule(dto) }, select: scheduleSelect });
  }

  @Patch(':id')
  async update(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: UpdateScheduleDto) {
    const cur = await this.prisma.workSchedule.findFirst({ where: { id, tenantId: u.tenantId } });
    if (!cur) throw new NotFoundException('Escala não encontrada.');
    const merged = { name: cur.name, type: cur.type, startTime: cur.startTime, endTime: cur.endTime, workDays: cur.workDays, restHours: cur.restHours, anchorDate: cur.anchorDate, toleranceMinutes: cur.toleranceMinutes, exitGraceMinutes: cur.exitGraceMinutes, ...dto };
    const updated = await this.prisma.workSchedule.update({ where: { id }, data: cleanSchedule(merged), select: scheduleSelect });
    // horário mudou: quem está nesta escala é reavaliado na hora
    await this.cortar(u.tenantId, updated.users.map((x) => x.id));
    return updated;
  }

  /** Apagar a escala solta os colaboradores (ficam sem trava de horário). */
  @Delete(':id')
  async remove(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const { count } = await this.prisma.workSchedule.deleteMany({ where: { id, tenantId: u.tenantId } });
    if (!count) throw new NotFoundException('Escala não encontrada.');
    return { ok: true };
  }

  /**
   * Situação da equipe agora: escala, se está no turno e a liberação ativa. Base do painel de
   * aprovações. Admins aparecem sem trava (nunca são bloqueados).
   */
  @Get('team')
  async team(@CurrentUser() u: AuthUser) {
    const now = new Date();
    const [schedules, settings] = await Promise.all([
      this.prisma.workSchedule.findMany({ where: { tenantId: u.tenantId } }),
      this.prisma.tenantSettings.findUnique({ where: { tenantId: u.tenantId }, select: { timezone: true } }),
    ]);
    const local = localOf(now, settings?.timezone ?? TZ_DEFAULT);
    const onShift = new Map(schedules.map((s) => [s.id, isWithinShift(s as ShiftRule, local)]));
    const users = await this.prisma.user.findMany({
      where: { tenantId: u.tenantId, isActive: true, ...teamWhere(u) },
      orderBy: { name: 'asc' },
      select: {
        id: true, name: true, email: true, role: true, scheduleId: true, isTemporary: true, accessExpiresAt: true,
        schedule: { select: { id: true, name: true } },
        scheduleOverrides: { where: { revokedAt: null, validFrom: { lte: now }, validUntil: { gt: now } }, orderBy: { validUntil: 'desc' }, take: 1, select: { id: true, validUntil: true, reason: true } },
      },
    });
    // folga / turno extra de hoje mudam quem está no turno (docs/escalas.md#calendário)
    const desde = new Date(Date.parse(`${local.ymd}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
    const ate = new Date(Date.parse(`${local.ymd}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    const excecoes = await this.prisma.shiftException.findMany({
      where: { tenantId: u.tenantId, userId: { in: users.map((x) => x.id) }, date: { gte: desde, lte: ate } },
      select: { userId: true, date: true, kind: true, startTime: true, endTime: true },
    });
    const regra = new Map(schedules.map((s) => [s.id, s as ShiftRule]));
    return users.map(({ scheduleOverrides, ...p }) => {
      const exempt = p.role === 'tenant_admin' || !p.scheduleId;
      const exc = excecoes.filter((e) => e.userId === p.id) as DayException[];
      const noTurno = exc.length && p.scheduleId && regra.has(p.scheduleId) ? isWithinPlannedShift(regra.get(p.scheduleId)!, exc, local) : (onShift.get(p.scheduleId!) ?? true);
      return { ...p, exempt, onShift: exempt || noTurno, override: scheduleOverrides[0] ?? null };
    });
  }

  // ---------- liberações excepcionais de plantão ----------

  /** Liberações ativas e futuras (as encerradas e vencidas saem da lista). */
  @Get('overrides')
  overrides(@CurrentUser() u: AuthUser) {
    return this.prisma.scheduleOverride.findMany({
      where: { tenantId: u.tenantId, revokedAt: null, validUntil: { gt: new Date() }, user: teamWhere(u) },
      orderBy: { validUntil: 'asc' },
      select: { id: true, validFrom: true, validUntil: true, reason: true, createdAt: true, user: { select: { id: true, name: true } }, approvedBy: { select: { id: true, name: true } } },
    });
  }

  /** "Autorizar plantão excepcional": libera o colaborador fora da escala por X horas. */
  @Post('overrides')
  async createOverride(@CurrentUser() u: AuthUser, @Body() dto: OverrideDto) {
    // colaborador de outro cliente não entra: o id vem do corpo da requisição
    const target = await this.prisma.user.findFirst({ where: { id: dto.userId, tenantId: u.tenantId, ...teamWhere(u) }, select: { id: true } });
    if (!target) throw new NotFoundException('Colaborador não encontrado.');
    const now = new Date();
    // impersonação: o dono não é usuário do tenant, a liberação fica sem aprovador
    const approver = u.impersonatorId ? null : u.id;
    const created = await this.prisma.scheduleOverride.create({
      data: { tenantId: u.tenantId, userId: target.id, validFrom: now, validUntil: new Date(now.getTime() + dto.hours * 3_600_000), approvedById: approver, reason: dto.reason?.trim() || null },
      select: { id: true, validFrom: true, validUntil: true, reason: true },
    });
    // quem está na tela de fim de turno destrava na hora
    this.gateway.emitShiftUnlocked(u.tenantId, target.id);
    return created;
  }

  /** Encerra a liberação antes do fim. A sessão aberta cai na próxima renovação do token. */
  @Delete('overrides/:id')
  async revokeOverride(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const o = await this.prisma.scheduleOverride.findFirst({ where: { id, tenantId: u.tenantId, revokedAt: null, user: teamWhere(u) }, select: { id: true, userId: true } });
    if (!o) throw new NotFoundException('Liberação não encontrada.');
    await this.prisma.scheduleOverride.update({ where: { id }, data: { revokedAt: new Date() } });
    // encerrou o plantão: trava AGORA (antes, o token já emitido seguia liberado por até 15 min)
    await this.cortar(u.tenantId, [o.userId]);
    return { ok: true };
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

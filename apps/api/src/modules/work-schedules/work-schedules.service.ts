import { Injectable, OnModuleInit, BadRequestException, NotFoundException } from '@nestjs/common';
import { InjectQueue, Processor } from '@nestjs/bullmq';
import { Job, Queue } from 'bullmq';
import { TrackedWorkerHost } from '../../common/observability/tracked-worker.host';
import { AuthService } from '../auth/auth.service';
import { ShiftAccessService } from '../auth/shift-access.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { type AuthUser } from '../auth/current-user.decorator';
import { teamWhere } from '../auth/team-scope';
import { isCyclic, isWithinShift, shiftDuration, type ShiftRule } from '../auth/shift-window';
import { localOf } from '../tenants/schedule-clock';
import { TZ_DEFAULT } from '../../common/time';
import { isWithinPlannedShift, type DayException } from '../auth/shift-calendar';
import { ConversationsGateway } from '../conversations/conversations.gateway';
import { OverrideDto, ScheduleDto, UpdateScheduleDto } from './work-schedules.dto';
export const QUEUE_WORK_SCHEDULES = 'work-schedules';

/**
 * Expira contas temporárias vencidas a cada minuto e limpa sessões antigas uma vez por dia
 * (03:30 UTC). `upsertJobScheduler` é idempotente entre instâncias.
 */
@Injectable()
export class WorkSchedulesScheduler implements OnModuleInit {
  constructor(@InjectQueue(QUEUE_WORK_SCHEDULES) private readonly queue: Queue) {}
  async onModuleInit() {
    await this.queue.upsertJobScheduler('temporary-expiry', { every: 60_000 }, { name: 'temporary-expiry' });
    await this.queue.upsertJobScheduler('refresh-token-purge', { pattern: '30 3 * * *' }, { name: 'refresh-token-purge' });
  }
}

@Processor(QUEUE_WORK_SCHEDULES)
export class WorkSchedulesProcessor extends TrackedWorkerHost {
  constructor(
    private readonly shift: ShiftAccessService,
    private readonly auth: AuthService,
  ) {
    super(QUEUE_WORK_SCHEDULES);
  }
  protected async handle(job: Job) {
    if (job.name === 'refresh-token-purge') await this.auth.purgeStaleRefreshTokens();
    else await this.shift.expireDue();
  }
}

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

/** Regras das rotas de WorkSchedulesController (docs/plano-arquitetura.md, Fase 1: controller só recebe e delega). */
@Injectable()
export class WorkSchedulesService {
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

  list(u: AuthUser) {
    return this.prisma.workSchedule.findMany({ where: { tenantId: u.tenantId }, orderBy: { name: 'asc' }, select: scheduleSelect });
  }

  create(u: AuthUser, dto: ScheduleDto) {
    return this.prisma.workSchedule.create({ data: { tenantId: u.tenantId, ...cleanSchedule(dto) }, select: scheduleSelect });
  }

  async update(u: AuthUser, id: string, dto: UpdateScheduleDto) {
    const cur = await this.prisma.workSchedule.findFirst({ where: { id, tenantId: u.tenantId } });
    if (!cur) throw new NotFoundException('Escala não encontrada.');
    const merged = { name: cur.name, type: cur.type, startTime: cur.startTime, endTime: cur.endTime, workDays: cur.workDays, restHours: cur.restHours, anchorDate: cur.anchorDate, toleranceMinutes: cur.toleranceMinutes, exitGraceMinutes: cur.exitGraceMinutes, ...dto };
    const updated = await this.prisma.workSchedule.update({ where: { id }, data: cleanSchedule(merged), select: scheduleSelect });
    // horário mudou: quem está nesta escala é reavaliado na hora
    await this.cortar(u.tenantId, updated.users.map((x) => x.id));
    return updated;
  }

  /** Apagar a escala solta os colaboradores (ficam sem trava de horário). */
  async remove(u: AuthUser, id: string) {
    const { count } = await this.prisma.workSchedule.deleteMany({ where: { id, tenantId: u.tenantId } });
    if (!count) throw new NotFoundException('Escala não encontrada.');
    return { ok: true };
  }

  /**
   * Situação da equipe agora: escala, se está no turno e a liberação ativa. Base do painel de
   * aprovações. Admins aparecem sem trava (nunca são bloqueados).
   */
  async team(u: AuthUser) {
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
  overrides(u: AuthUser) {
    return this.prisma.scheduleOverride.findMany({
      where: { tenantId: u.tenantId, revokedAt: null, validUntil: { gt: new Date() }, user: teamWhere(u) },
      orderBy: { validUntil: 'asc' },
      select: { id: true, validFrom: true, validUntil: true, reason: true, createdAt: true, user: { select: { id: true, name: true } }, approvedBy: { select: { id: true, name: true } } },
    });
  }

  /** "Autorizar plantão excepcional": libera o colaborador fora da escala por X horas. */
  async createOverride(u: AuthUser, dto: OverrideDto) {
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
  async revokeOverride(u: AuthUser, id: string) {
    const o = await this.prisma.scheduleOverride.findFirst({ where: { id, tenantId: u.tenantId, revokedAt: null, user: teamWhere(u) }, select: { id: true, userId: true } });
    if (!o) throw new NotFoundException('Liberação não encontrada.');
    await this.prisma.scheduleOverride.update({ where: { id }, data: { revokedAt: new Date() } });
    // encerrou o plantão: trava AGORA (antes, o token já emitido seguia liberado por até 15 min)
    await this.cortar(u.tenantId, [o.userId]);
    return { ok: true };
  }
}

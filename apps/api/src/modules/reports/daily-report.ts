import { BadRequestException, Controller, ForbiddenException, Injectable, Logger, OnModuleInit, Post, UseGuards } from '@nestjs/common';
import { InjectQueue, Processor } from '@nestjs/bullmq';
import { Job, Queue } from 'bullmq';
import { PrismaService } from '../../common/prisma/prisma.service';
import { effectiveRankingWeights } from '@atendo/shared';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard, RequirePermission } from '../auth/permissions.guard';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { FeatureGuard, RequireFeature } from '../billing/feature.guard';
import { UsageService } from '../billing/usage.service';
import { PermissionsService } from '../auth/permissions.service';
import { MailService } from '../../common/mail/mail.service';
import { TrackedWorkerHost } from '../../common/observability/tracked-worker.host';
import { TZ_DEFAULT, partsIn, tzOffsetMs } from '../../common/time';
import { env } from '../../config/env';
import { buildDailyReportEmail } from './daily-report-email';

import { ReportsService, dailyEmailBlock } from './reports.service';

export const QUEUE_REPORTS = 'reports';


/** Ontem no fuso do cliente: [início, fim) em UTC e o rótulo "segunda-feira, 26/10/2026". */
export function yesterdayIn(tz: string, now = new Date()) {
  const p = partsIn(now, tz);
  const inicio = (y: number, m: number, d: number) => {
    const naive = Date.UTC(y, m - 1, d);
    return new Date(naive + tzOffsetMs(new Date(naive), tz));
  };
  const to = inicio(p.y, p.m, p.d);
  const ontem = new Date(Date.UTC(p.y, p.m - 1, p.d - 1));
  const from = inicio(ontem.getUTCFullYear(), ontem.getUTCMonth() + 1, ontem.getUTCDate());
  const label = ontem.toLocaleDateString('pt-BR', { timeZone: 'UTC', weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' });
  return { from, to, label };
}

/**
 * Monta e envia o relatório diário (docs/relatorio-diario.md). Usa o MESMO cálculo da tela de
 * Relatórios (visão geral + ranking) (ReportsService).
 */
@Injectable()
export class DailyReportService {
  private readonly log = new Logger(DailyReportService.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly reports: ReportsService,
    private readonly usage: UsageService,
    private readonly permissions: PermissionsService,
    private readonly mail: MailService,
  ) {}

  /** "Mandar agora para mim": o relatório de ontem só para quem pediu (e-mail do login ou da pessoa). */
  async previewTo(tenantId: string, userId: string) {
    const row = await this.prisma.user.findUnique({ where: { id: userId }, select: { email: true, primaryUser: { select: { email: true } } } });
    const email = row?.email ?? row?.primaryUser?.email;
    if (!email) throw new BadRequestException('Seu usuário não tem e-mail cadastrado.');
    if (!(await this.sendTo(tenantId, [email]))) throw new BadRequestException('Não foi possível enviar o e-mail agora. Tente de novo em alguns minutos.');
    return { email };
  }

  async sendAll(now = new Date()) {
    const marcados = await this.prisma.user.findMany({
      where: { dailyReportEmail: true, isActive: true, tenantId: { not: null }, tenant: { isActive: true } },
      select: { id: true, role: true, tenantId: true, email: true, primaryUser: { select: { email: true, isActive: true } } },
    });
    const porCliente = new Map<string, typeof marcados>();
    for (const u of marcados) porCliente.set(u.tenantId!, [...(porCliente.get(u.tenantId!) ?? []), u]);
    let enviados = 0;
    for (const [tenantId, usuarios] of porCliente) {
      try {
        enviados += await this.sendTenant(tenantId, usuarios, now);
      } catch (e) {
        // um cliente com problema não pode impedir o relatório dos outros
        this.log.error(`relatório diário do cliente ${tenantId} falhou: ${(e as Error).message}`);
      }
    }
    this.log.log(`relatório diário: ${enviados} e-mail(s) para ${porCliente.size} cliente(s)`);
    return { tenants: porCliente.size, sent: enviados };
  }

  private async sendTenant(tenantId: string, usuarios: { id: string; role: AuthUser['role']; email: string | null; primaryUser: { email: string | null; isActive: boolean } | null }[], now: Date) {
    const plano = await this.usage.limits(tenantId);
    if (!plano?.limits.features?.includes('daily_report') || ['suspended', 'canceled'].includes(plano.status)) return 0;
    // a permissão e o escopo podem ter mudado depois de marcar: confere de novo na hora de enviar
    const destinos: string[] = [];
    for (const u of usuarios) {
      if (u.primaryUser && !u.primaryUser.isActive) continue;
      const email = u.email ?? u.primaryUser?.email;
      const sc = await this.permissions.scope({ id: u.id, role: u.role });
      if (email && sc.permissions.includes('reports.view') && !sc.numberIds.length && !sc.companyIds.length) destinos.push(email);
    }
    return destinos.length ? this.sendTo(tenantId, destinos, now) : 0;
  }

  /** Monta o relatório de ontem do cliente e manda para `destinos`. Devolve quantos saíram. */
  async sendTo(tenantId: string, destinos: string[], now = new Date()) {
    const [tenant, settings] = await Promise.all([
      this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { name: true } }),
      this.prisma.tenantSettings.findUnique({ where: { tenantId }, select: { timezone: true, salesEnabled: true, wonLabel: true, lostLabel: true, rankingWeights: true } }),
    ]);
    const { from, to, label } = yesterdayIn(settings?.timezone || TZ_DEFAULT, now);
    const [overview, ranking] = await Promise.all([
      this.reports.overviewData(tenantId, from, to, {}),
      this.reports.rankingData(tenantId, from, to, undefined, effectiveRankingWeights(settings?.rankingWeights, settings?.salesEnabled ?? true)),
    ]);
    const salesEnabled = settings?.salesEnabled ?? true;
    const { subject, text, html } = buildDailyReportEmail({
      tenantName: tenant.name,
      dayLabel: label,
      kpis: overview.kpis,
      ranking: ranking.ranking,
      lostReasons: overview.lostReasons.slice(0, 3),
      salesEnabled,
      wonLabel: settings?.wonLabel || (salesEnabled ? 'Comprou' : 'Resolvido'),
      lostLabel: settings?.lostLabel || (salesEnabled ? 'Não comprou' : 'Não resolvido'),
      reportsUrl: `${env.WEB_ORIGIN}/relatorios`,
    });
    let ok = 0;
    for (const to_ of destinos) {
      // falha de envio nunca derruba o lote (docs/12)
      try { await this.mail.send({ to: to_, subject, text, html }); ok++; } catch { /* já logado no MailService */ }
    }
    return ok;
  }
}

/** Rotas do relatório diário que precisam do serviço . */
@Controller('reports')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@RequirePermission('reports.view')
export class DailyReportController {
  constructor(private readonly daily: DailyReportService) {}

  /** Manda agora, só para quem pediu, o relatório de ontem — para ver como chega antes de marcar. */
  @Post('daily-email/preview')
  @UseGuards(FeatureGuard)
  @RequireFeature('daily_report')
  async previewDailyEmail(@CurrentUser() u: AuthUser) {
    const bloqueio = dailyEmailBlock(u);
    if (bloqueio) throw new ForbiddenException(bloqueio);
    return this.daily.previewTo(u.tenantId, u.id);
  }
}

/** Todo dia às 07:00 de Brasília (10:00 UTC), com o dia anterior. Idempotente entre instâncias. */
@Injectable()
export class DailyReportScheduler implements OnModuleInit {
  constructor(@InjectQueue(QUEUE_REPORTS) private readonly queue: Queue) {}
  async onModuleInit() {
    await this.queue.upsertJobScheduler('daily-report-email', { pattern: '0 10 * * *' }, { name: 'daily-report' });
  }
}

@Processor(QUEUE_REPORTS)
export class ReportsProcessor extends TrackedWorkerHost {
  constructor(private readonly daily: DailyReportService) {
    super(QUEUE_REPORTS);
  }
  protected async handle(job: Job) {
    if (job.name === 'daily-report') await this.daily.sendAll();
  }
}

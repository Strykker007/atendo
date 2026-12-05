import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';

/**
 * Interruptor dos avisos de cobrança (docs/05-planos-e-cobranca.md#pausar-avisos-de-cobrança),
 * `platform_settings.billingNoticesPaused`. Pausado: o cliente não vê a faixa da mensalidade nem
 * "Pagamento pendente", não recebe e-mail de lembrete, atraso ou suspensão, e ninguém vira
 * `past_due`/`suspended` sozinho. A cobrança no Asaas e a baixa automática seguem normais.
 * Cache de 30 s: a leitura está no `GET /billing/usage`, que roda a cada minuto em cada aba.
 */
@Injectable()
export class BillingNoticesService {
  private readonly log = new Logger(BillingNoticesService.name);
  private cache: { at: number; paused: boolean } | null = null;

  constructor(private readonly prisma: PrismaService) {}

  async paused(): Promise<boolean> {
    if (this.cache && Date.now() - this.cache.at < 30_000) return this.cache.paused;
    const row = await this.prisma.platformSettings.findUnique({ where: { id: 'default' }, select: { billingNoticesPaused: true } });
    // sem a linha ainda: vale o padrão da coluna (pausado)
    this.cache = { at: Date.now(), paused: row?.billingNoticesPaused ?? true };
    return this.cache.paused;
  }

  async set(paused: boolean) {
    await this.prisma.platformSettings.upsert({ where: { id: 'default' }, create: { id: 'default', billingNoticesPaused: paused }, update: { billingNoticesPaused: paused } });
    this.cache = null;
    this.log.log(`avisos de cobrança ${paused ? 'pausados' : 'religados'}`);
    return paused;
  }
}

import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectQueue, Processor } from '@nestjs/bullmq';
import { Job, Queue } from 'bullmq';
import { TrackedWorkerHost } from '../../common/observability/tracked-worker.host';
import { AuthService } from '../auth/auth.service';
import { ShiftAccessService } from '../auth/shift-access.service';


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

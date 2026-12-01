import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { AuthModule } from '../auth/auth.module';
import { BillingModule } from '../billing/billing.module';

import { ReportsService } from './reports.service';
import { ReportsController } from './reports.controller';
import { DailyReportController, DailyReportScheduler, DailyReportService, QUEUE_REPORTS, ReportsProcessor } from './daily-report';

@Module({
  // sem nova tentativa: o lote já isola falhas por cliente, e repetir mandaria e-mail em dobro
  imports: [BullModule.registerQueue({ name: QUEUE_REPORTS, defaultJobOptions: { attempts: 1, removeOnComplete: 20, removeOnFail: 50 } }), AuthModule, BillingModule],
  controllers: [ReportsController, DailyReportController],
  providers: [ReportsService, DailyReportService, DailyReportScheduler, ReportsProcessor],
})
export class ReportsModule {}

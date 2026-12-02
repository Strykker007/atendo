import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { BillingModule } from '../billing/billing.module';
import { SatisfactionReportController, SatisfactionSurveysController } from './satisfaction.controller';
import { SatisfactionSurveysService } from './satisfaction-surveys.service';
import { SatisfactionReportService } from './satisfaction-report.service';

@Module({ imports: [AuthModule, BillingModule], controllers: [SatisfactionSurveysController, SatisfactionReportController], providers: [SatisfactionReportService, SatisfactionSurveysService] })
export class SatisfactionModule {}

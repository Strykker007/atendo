import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { BillingModule } from '../billing/billing.module';
import { SatisfactionReportController, SatisfactionSurveysController } from './satisfaction.controller';

@Module({ imports: [AuthModule, BillingModule], controllers: [SatisfactionSurveysController, SatisfactionReportController] })
export class SatisfactionModule {}

import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { BillingModule } from '../billing/billing.module';
import { GoalsController } from './goals.controller';
import { GoalsService } from './goals.service';

@Module({ imports: [AuthModule, BillingModule], controllers: [GoalsController], providers: [GoalsService] })
export class GoalsModule {}

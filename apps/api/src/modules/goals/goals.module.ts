import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { BillingModule } from '../billing/billing.module';
import { GoalsController } from './goals.controller';

@Module({ imports: [AuthModule, BillingModule], controllers: [GoalsController] })
export class GoalsModule {}

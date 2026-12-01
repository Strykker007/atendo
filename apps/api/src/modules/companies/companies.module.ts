import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { BillingModule } from '../billing/billing.module';
import { CompaniesService } from './companies.service';
import { AdminCompaniesController, CompaniesController } from './companies.controller';

@Module({ imports: [AuthModule, BillingModule], controllers: [CompaniesController, AdminCompaniesController], providers: [CompaniesService] })
export class CompaniesModule {}

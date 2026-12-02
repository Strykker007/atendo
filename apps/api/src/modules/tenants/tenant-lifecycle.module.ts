import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { BillingModule } from '../billing/billing.module';
import { WhatsAppCoreModule } from '../whatsapp/whatsapp-core.module';
import { TenantLifecycleService } from './tenant-lifecycle.service';
import { TenantLifecycleController } from './tenant-lifecycle.controller';

@Module({
  imports: [AuthModule, BillingModule, WhatsAppCoreModule],
  controllers: [TenantLifecycleController],
  providers: [TenantLifecycleService],
})
export class TenantLifecycleModule {}

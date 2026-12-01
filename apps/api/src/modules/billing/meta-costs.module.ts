import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { AuthModule } from '../auth/auth.module';
import { WhatsAppModule } from '../whatsapp/whatsapp.module';
import { BillingModule } from './billing.module';
import { MetaCostsProcessor, MetaCostsScheduler, MetaCostsService, QUEUE_META_COSTS } from './meta-costs.service';
import { MetaCostsController } from './meta-costs.controller';

@Module({
  imports: [
    BullModule.registerQueue({ name: QUEUE_META_COSTS, defaultJobOptions: { removeOnComplete: 20, removeOnFail: 20 } }),
    AuthModule,
    BillingModule,
    WhatsAppModule,
  ],
  controllers: [MetaCostsController],
  providers: [MetaCostsService, MetaCostsProcessor, MetaCostsScheduler],
})
export class MetaCostsModule {}

import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { CoreModule } from './common/core.module';
import { WhatsAppModule } from './modules/whatsapp/whatsapp.module';
import { BillingModule } from './modules/billing/billing.module';
import { MetaCostsModule } from './modules/billing/meta-costs.module';
import { FlowsModule } from './modules/flows/flows.module';
import { SchedulingModule } from './modules/scheduling/scheduling.module';
import { AiModule } from './modules/ai/ai.module';
import { SalesAiModule } from './modules/sales-ai/sales-ai.module';
import { ConversationsModule } from './modules/conversations/conversations.module';
import { ScheduledMessagesModule } from './modules/scheduled-messages/scheduled-messages.module';
import { AutoReassignModule } from './modules/auto-reassign/auto-reassign.module';
import { ReviewsWorkerModule } from './modules/reviews/reviews.module';
import { AttendanceQueueModule } from './modules/attendance-queue/attendance-queue.module';
import { env } from './config/env';

@Module({
  imports: [
    CoreModule,
    BullModule.forRoot({ connection: { url: env.REDIS_URL } }),
    WhatsAppModule,
    ConversationsModule,
    BillingModule,
    MetaCostsModule,
    FlowsModule,
    SchedulingModule,
    ScheduledMessagesModule,
    AutoReassignModule,
    ReviewsWorkerModule,
    AttendanceQueueModule,
    AiModule,
    SalesAiModule,
  ],
})
export class WorkerModule {}

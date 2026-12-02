import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { NumbersController } from './numbers.controller';
import { WebhooksController } from './webhooks.controller';
import { GroupsController } from './groups.controller';
import { GroupInboxRegistry } from './group-inbox';
import { InboundProcessor } from './inbound.processor';
import { ConnectionEventsService } from './connection-events';
import { SessionProbe } from './session-probe';
import { OutboundProcessor } from './outbound.processor';
import { QUEUE_GAP_RECOVERY, QUEUE_INBOUND, QUEUE_OUTBOUND } from './queues';
import { GapRecoveryProcessor } from './gap-recovery';
import { OUTBOUND_JOB_OPTS } from './send-queue';
import { NumbersHealthScheduler, NumbersHealthProcessor, QUEUE_HEALTH } from './health.scheduler';
import { OutboundSweeper } from './outbound-sweep';
import { ContactsSyncProcessor, ContactsSyncScheduler, QUEUE_CONTACTS_SYNC } from './contacts-sync';
import { HistoryMediaProcessor } from './history-sync';
import { HISTORY_MEDIA_QUEUE_OPTS, QUEUE_HISTORY_MEDIA } from '../conversations/history-sync.service';
import { ConversationsModule } from '../conversations/conversations.module';
import { BillingModule } from '../billing/billing.module';
import { AuthModule } from '../auth/auth.module';
import { FlowsModule } from '../flows/flows.module';
import { SchedulingModule } from '../scheduling/scheduling.module';
import { GroupsService } from './groups.service';
import { WhatsAppCoreModule } from './whatsapp-core.module';
import { NumbersAdminService } from './numbers-admin.service';

@Module({
  imports: [
    BullModule.registerQueue(
      { name: QUEUE_INBOUND, defaultJobOptions: { attempts: 5, backoff: { type: 'exponential', delay: 2000 } } },
      { name: QUEUE_OUTBOUND, defaultJobOptions: OUTBOUND_JOB_OPTS },
      { name: QUEUE_HEALTH, defaultJobOptions: { removeOnComplete: 20, removeOnFail: 20 } },
      { name: QUEUE_CONTACTS_SYNC, defaultJobOptions: { removeOnComplete: 20, removeOnFail: 20 } },
      { name: QUEUE_HISTORY_MEDIA, defaultJobOptions: HISTORY_MEDIA_QUEUE_OPTS },
      { name: QUEUE_GAP_RECOVERY, defaultJobOptions: { removeOnComplete: 50, removeOnFail: 50, attempts: 2, backoff: { type: 'exponential', delay: 60_000 } } },
    ),
    WhatsAppCoreModule,
    ConversationsModule,
    BillingModule,
    AuthModule,
    FlowsModule,
    SchedulingModule,
  ],
  controllers: [NumbersController, WebhooksController, GroupsController],
  providers: [NumbersAdminService, GroupsService, InboundProcessor, OutboundProcessor, NumbersHealthScheduler, NumbersHealthProcessor, ContactsSyncScheduler, ContactsSyncProcessor, HistoryMediaProcessor, GapRecoveryProcessor, ConnectionEventsService, SessionProbe, GroupInboxRegistry, OutboundSweeper],
  // o núcleo (adapters, NumbersService, SendPacer) segue exportado para quem ainda importa este módulo
  exports: [WhatsAppCoreModule, BullModule],
})
export class WhatsAppModule {}

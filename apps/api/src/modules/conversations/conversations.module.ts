import { Module, forwardRef } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { MessagePresenter } from './message-presenter';
import { MessageActionsService } from './message-actions.service';
import { ConversationNotesService } from './conversation-notes.service';
import { ConversationTagsService } from './conversation-tags.service';
import { ConversationQueryService } from './conversation-query.service';
import { ConversationLifecycleService } from './conversation-lifecycle.service';
import { ConversationAssignmentService } from './conversation-assignment.service';
import { ConversationStartService } from './conversation-start.service';
import { InboundSupportService } from './inbound-support.service';
import { InboundContactsService } from './inbound-contacts.service';
import { InboundHistoryService } from './inbound-history.service';
import { InboundEventsService } from './inbound-events.service';
import { ConversationsService } from './conversations.service';
import { InboundService } from './inbound.service';
import { ConversationsController } from './conversations.controller';
import { ConversationsGateway } from './conversations.gateway';
import { AuthModule } from '../auth/auth.module';
import { BillingModule } from '../billing/billing.module';
import { QUEUE_GAP_RECOVERY, QUEUE_OUTBOUND } from '../whatsapp/queues';
import { WhatsAppModule } from '../whatsapp/whatsapp.module';
import { ConversationScopeGuard } from './conversation-scope.guard';
import { CloseReasonsModule } from '../close-reasons/close-reasons.module';
import { AuditModule } from '../audit/audit.module';
import { SurveyRunnerService } from '../satisfaction/survey-runner.service';
import { ConversationHooks } from './conversation-hooks';
import { HISTORY_MEDIA_QUEUE_OPTS, HistorySyncService, QUEUE_HISTORY_MEDIA } from './history-sync.service';

@Module({
  imports: [BullModule.registerQueue({ name: QUEUE_OUTBOUND }, { name: QUEUE_GAP_RECOVERY }, { name: QUEUE_HISTORY_MEDIA, defaultJobOptions: HISTORY_MEDIA_QUEUE_OPTS }), AuthModule, BillingModule, CloseReasonsModule, AuditModule, forwardRef(() => WhatsAppModule)],
  controllers: [ConversationsController],
  providers: [HistorySyncService, ConversationHooks, ConversationsService, MessagePresenter, MessageActionsService, ConversationNotesService, ConversationTagsService, ConversationQueryService, ConversationLifecycleService, ConversationAssignmentService, ConversationStartService, InboundSupportService, InboundContactsService, InboundHistoryService, InboundEventsService, InboundService, ConversationsGateway, ConversationScopeGuard, SurveyRunnerService],
  exports: [HistorySyncService, ConversationHooks, ConversationsService, MessagePresenter, MessageActionsService, ConversationNotesService, ConversationTagsService, ConversationQueryService, ConversationLifecycleService, ConversationAssignmentService, ConversationStartService, InboundSupportService, InboundContactsService, InboundHistoryService, InboundEventsService, InboundService, ConversationsGateway, SurveyRunnerService],
})
export class ConversationsModule {}

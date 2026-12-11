import { Module } from '@nestjs/common';
import { BullModule, Processor } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { FlowEngineService } from './flow-engine.service';
import { QUEUE_FLOWS, type AiRetryJob, type AutoContentJob, type BotUnpauseJob, type FlowJob, type FlowResumeJob, type ReplyTimeoutJob } from './flow-jobs';
import { FlowsController, FlowStopController } from './flows.controller';
import { AuthModule } from '../auth/auth.module';
import { BillingModule } from '../billing/billing.module';
import { ConversationsModule } from '../conversations/conversations.module';
import { SchedulingModule } from '../scheduling/scheduling.module';
import { AiModule } from '../ai/ai.module';
import { TenantsModule } from '../tenants/tenants.module';
import { TicketsModule } from '../tickets/tickets.module';
import { TrackedWorkerHost } from '../../common/observability/tracked-worker.host';
import { FlowOutputService } from './flow-output.service';
import { FlowStepsService } from './flow-steps.service';
import { AutoReplyService } from './flow-auto-reply.service';
import { FlowStopService } from './flow-stop.service';
import { FlowsService } from './flows.service';
import { WhatsAppCoreModule } from '../whatsapp/whatsapp-core.module';
import { FlowBotController, FlowHooksRegistrar } from './flow-bot.controller';

/** Retoma runs em "Aguardar" quando o tempo vence; tempo limite de resposta (Salvar/Menu); encerra a pausa do robô no horário; intervalo das mensagens automáticas; nova tentativa do agente de IA no limite do plano grátis. */
@Processor(QUEUE_FLOWS)
class FlowsProcessor extends TrackedWorkerHost<FlowJob> {
  constructor(private readonly engine: FlowEngineService, private readonly autoReplies: AutoReplyService) {
    super(QUEUE_FLOWS);
  }
  protected async handle(job: Job<FlowJob>) {
    if (job.name === 'resume') await this.engine.resume((job.data as FlowResumeJob).runId, (job.data as FlowResumeJob).until);
    if (job.name === 'unpause') await this.engine.autoResumeBot(job.data as BotUnpauseJob);
    if (job.name === 'reply-timeout') await this.engine.replyTimeout(job.data as ReplyTimeoutJob);
    if (job.name === 'auto-content') await this.autoReplies.autoContent(job.data as AutoContentJob);
    if (job.name === 'ai-retry') await this.engine.aiRetry(job.data as AiRetryJob);
  }
}

import { AiSellerController, AiSellerService } from './ai-seller';
@Module({
  imports: [BullModule.registerQueue({ name: QUEUE_FLOWS }), AuthModule, BillingModule, ConversationsModule, SchedulingModule, AiModule, TenantsModule, TicketsModule, WhatsAppCoreModule],
  controllers: [FlowBotController, FlowsController, FlowStopController, AiSellerController],
  providers: [FlowHooksRegistrar, AiSellerService, FlowsService, FlowStopService, FlowEngineService, FlowOutputService, FlowStepsService, AutoReplyService, FlowsProcessor],
  exports: [FlowEngineService],
})
export class FlowsModule {}

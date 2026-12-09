import { Injectable, Module, OnModuleInit } from '@nestjs/common';
import { BullModule, Processor } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { TrackedWorkerHost } from '../../common/observability/tracked-worker.host';
import { AuthModule } from '../auth/auth.module';
import { BillingModule } from '../billing/billing.module';
import { AiModule } from '../ai/ai.module';
import { ConversationsModule } from '../conversations/conversations.module';
import { ConversationHooks } from '../conversations/conversation-hooks';
import { ConversationScopeGuard } from '../conversations/conversation-scope.guard';
import { QUEUE_SALES_AI, SalesAiService } from './sales-ai.service';
import { SalesAiController, SalesAiConversationController } from './sales-ai.controller';

@Processor(QUEUE_SALES_AI, { concurrency: 4 })
class SalesAiProcessor extends TrackedWorkerHost {
  constructor(private readonly sales: SalesAiService) {
    super(QUEUE_SALES_AI);
  }
  protected async handle(job: Job<{ conversationId: string; tenantId?: string }>) {
    if (job.name === 'signal') {
      // classificação perdida não faz falta: a próxima mensagem refaz. Não repete o job
      await this.sales.signal(job.data.conversationId).catch((err) => this.log.warn(`classificação ${job.data.conversationId}: ${err instanceof Error ? err.message : err}`));
      if (job.data.tenantId) this.sales.signalDone(job.data.tenantId, job.data.conversationId);
    }
    if (job.name === 'seller') {
      await this.sales.seller(job.data.conversationId).catch((err) => this.log.warn(`vendedor ${job.data.conversationId}: ${err instanceof Error ? err.message : err}`));
      if (job.data.tenantId) this.sales.signalDone(job.data.tenantId, job.data.conversationId);
    }
    if (job.name === 'check') await this.sales.check(job.data.conversationId);
  }
}

/** Inscreve a IA de vendas nos ganchos do módulo de conversas (mensagem do cliente, do vendedor e "comprou"). */
@Injectable()
class SalesAiHooksRegistrar implements OnModuleInit {
  constructor(private readonly hooks: ConversationHooks, private readonly sales: SalesAiService) {}
  onModuleInit() {
    this.hooks.onInbound((tenantId, conversationId) => this.sales.queueSignal(tenantId, conversationId));
    // o vendedor respondeu: régua e grosseria sem IA (a análise completa roda na resposta do cliente)
    this.hooks.onOutbound((tenantId, conversationId) => this.sales.queueSeller(tenantId, conversationId));
    this.hooks.onWon((tenantId, conversationId) => this.sales.queueCheck(tenantId, conversationId));
  }
}

/** IA de vendas no Atendo (docs/ia-vendas.md). */
@Module({
  imports: [BullModule.registerQueue({ name: QUEUE_SALES_AI }), AuthModule, BillingModule, AiModule, ConversationsModule],
  controllers: [SalesAiController, SalesAiConversationController],
  providers: [SalesAiService, SalesAiProcessor, SalesAiHooksRegistrar, ConversationScopeGuard],
})
export class SalesAiModule {}

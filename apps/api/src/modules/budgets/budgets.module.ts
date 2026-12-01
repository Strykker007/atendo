import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { AuthModule } from '../auth/auth.module';
import { ConversationsModule } from '../conversations/conversations.module';
import { PaymentsModule } from '../payments/payments.module';
import { BudgetsProcessor, BudgetsScheduler, BudgetsService, QUEUE_BUDGETS } from './budgets.service';
import { BudgetsController, BudgetsListController, PixWebhookController, PublicBudgetsController } from './budgets.controller';

@Module({
  imports: [
    BullModule.registerQueue({ name: QUEUE_BUDGETS, defaultJobOptions: { removeOnComplete: 50, removeOnFail: 50 } }),
    AuthModule,
    ConversationsModule,
    PaymentsModule,
  ],
  controllers: [BudgetsController, BudgetsListController, PublicBudgetsController, PixWebhookController],
  providers: [BudgetsService, BudgetsScheduler, BudgetsProcessor],
})
export class BudgetsModule {}

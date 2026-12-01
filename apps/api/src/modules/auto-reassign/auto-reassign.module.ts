import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { ConversationsModule } from '../conversations/conversations.module';
import { AutoReassignProcessor, AutoReassignScheduler, AutoReassignService, QUEUE_AUTO_REASSIGN } from './auto-reassign.service';

@Module({
  imports: [BullModule.registerQueue({ name: QUEUE_AUTO_REASSIGN, defaultJobOptions: { removeOnComplete: 20, removeOnFail: 50 } }), ConversationsModule],
  providers: [AutoReassignService, AutoReassignScheduler, AutoReassignProcessor],
})
export class AutoReassignModule {}

import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { AuthModule } from '../auth/auth.module';
import { ConversationsModule } from '../conversations/conversations.module';
import { AgentPauseService, AttendanceQueueProcessor, AttendanceQueueScheduler, AttendanceQueueService, QUEUE_ATTENDANCE } from './attendance-queue.service';
import { AttendanceQueueController } from './attendance-queue.controller';

@Module({
  imports: [BullModule.registerQueue({ name: QUEUE_ATTENDANCE, defaultJobOptions: { removeOnComplete: 20, removeOnFail: 50 } }), AuthModule, ConversationsModule],
  controllers: [AttendanceQueueController],
  providers: [AttendanceQueueService, AgentPauseService, AttendanceQueueScheduler, AttendanceQueueProcessor],
  exports: [AttendanceQueueService, AgentPauseService],
})
export class AttendanceQueueModule {}

import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { AuthModule } from '../auth/auth.module';
import { BillingModule } from '../billing/billing.module';
import { TenantsModule } from '../tenants/tenants.module';
import { ConversationsModule } from '../conversations/conversations.module';
import { AccessRequestsController, PublicAccessRequestsController } from './access-requests.controller';
import { ShiftController } from './shift.controller';
import { ScheduleCalendarController } from './calendar.controller';
import { QUEUE_WORK_SCHEDULES, WorkSchedulesProcessor, WorkSchedulesScheduler, WorkSchedulesService } from './work-schedules.service';
import { UsersScheduleController, WorkSchedulesController } from './work-schedules.controller';
import { ShiftService } from './shift.service';
import { ScheduleCalendarService } from './schedule-calendar.service';
import { PublicAccessRequestsService } from './public-access-requests.service';
import { AccessRequestsService } from './access-requests.service';

@Module({
  imports: [
    BullModule.registerQueue({ name: QUEUE_WORK_SCHEDULES, defaultJobOptions: { removeOnComplete: 50, removeOnFail: 50 } }),
    AuthModule,
    BillingModule,
    TenantsModule,
    ConversationsModule,
  ],
  controllers: [ScheduleCalendarController, WorkSchedulesController, UsersScheduleController, AccessRequestsController, PublicAccessRequestsController, ShiftController],
  providers: [WorkSchedulesService, AccessRequestsService, PublicAccessRequestsService, ScheduleCalendarService, ShiftService, WorkSchedulesScheduler, WorkSchedulesProcessor],
})
export class WorkSchedulesModule {}

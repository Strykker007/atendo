import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { BillingModule } from '../billing/billing.module';
import { QuickRepliesController } from './quick-replies.controller';
import { QuickRepliesService } from './quick-replies.service';

@Module({ imports: [AuthModule, BillingModule], controllers: [QuickRepliesController], providers: [QuickRepliesService] })
export class QuickRepliesModule {}

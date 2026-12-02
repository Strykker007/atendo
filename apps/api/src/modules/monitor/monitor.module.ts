import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ConversationsModule } from '../conversations/conversations.module';
import { MonitorController } from './monitor.controller';
import { MonitorService } from './monitor.service';

@Module({ imports: [AuthModule, ConversationsModule], controllers: [MonitorController], providers: [MonitorService] })
export class MonitorModule {}

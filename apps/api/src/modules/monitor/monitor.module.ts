import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ConversationsModule } from '../conversations/conversations.module';
import { MonitorController } from './monitor.controller';

@Module({ imports: [AuthModule, ConversationsModule], controllers: [MonitorController] })
export class MonitorModule {}

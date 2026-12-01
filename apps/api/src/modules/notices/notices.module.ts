import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ConversationsModule } from '../conversations/conversations.module';
import { NoticesController } from './notices.controller';

@Module({
  imports: [AuthModule, ConversationsModule],
  controllers: [NoticesController],
})
export class NoticesModule {}

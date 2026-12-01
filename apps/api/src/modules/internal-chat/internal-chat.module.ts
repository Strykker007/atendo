import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ConversationsModule } from '../conversations/conversations.module';
import { StaffChatController } from './staff-chat.controller';
import { InternalChatController, SupportController } from './internal-chat.controller';

@Module({
  imports: [AuthModule, ConversationsModule],
  controllers: [InternalChatController, SupportController, StaffChatController],
})
export class InternalChatModule {}

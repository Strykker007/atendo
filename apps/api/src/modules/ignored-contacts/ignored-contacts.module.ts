import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ConversationsModule } from '../conversations/conversations.module';
import { IgnoredContactsController } from './ignored-contacts.controller';

@Module({
  imports: [AuthModule, ConversationsModule],
  controllers: [IgnoredContactsController],
})
export class IgnoredContactsModule {}

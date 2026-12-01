import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ConversationsModule } from '../conversations/conversations.module';
import { IgnoredContactsController } from './ignored-contacts.controller';
import { IgnoredContactsService } from './ignored-contacts.service';

@Module({
  imports: [AuthModule, ConversationsModule],
  controllers: [IgnoredContactsController], providers: [IgnoredContactsService],
})
export class IgnoredContactsModule {}

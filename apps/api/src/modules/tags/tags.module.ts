import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ConversationsModule } from '../conversations/conversations.module';
import { TagsController } from './tags.controller';

@Module({ imports: [AuthModule, ConversationsModule], controllers: [TagsController] })
export class TagsModule {}

import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ConversationsModule } from '../conversations/conversations.module';
import { TagsController } from './tags.controller';
import { TagsService } from './tags.service';

@Module({ imports: [AuthModule, ConversationsModule], controllers: [TagsController], providers: [TagsService] })
export class TagsModule {}

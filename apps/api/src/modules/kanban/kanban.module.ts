import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ConversationsModule } from '../conversations/conversations.module';
import { KanbanService } from './kanban.service';
import { KanbanController } from './kanban.controller';

/** Mover card não mora aqui: é `PATCH /conversations/:id/primary-tag`, que já passa pelo `ConversationScopeGuard`. */
@Module({ imports: [AuthModule, ConversationsModule], controllers: [KanbanController], providers: [KanbanService] })
export class KanbanModule {}

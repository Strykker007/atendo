import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ConversationsModule } from '../conversations/conversations.module';
import { ReviewsProcessor, ReviewsScheduler, ReviewsService, queue } from './reviews.service';
import { ReviewsController } from './reviews.controller';

/** API: rotas. O relógio roda no worker (`ReviewsWorkerModule`). */
@Module({ imports: [AuthModule, ConversationsModule], controllers: [ReviewsController], providers: [ReviewsService] })
export class ReviewsModule {}

@Module({ imports: [queue, ConversationsModule], providers: [ReviewsService, ReviewsScheduler, ReviewsProcessor] })
export class ReviewsWorkerModule {}

import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ConversationsModule } from '../conversations/conversations.module';
import { SecureMediaService } from './secure-media.service';
import { PublicSecureMediaController, SecureMediaController } from './secure-media.controller';

@Module({
  imports: [AuthModule, ConversationsModule],
  controllers: [SecureMediaController, PublicSecureMediaController],
  providers: [SecureMediaService],
})
export class SecureMediaModule {}

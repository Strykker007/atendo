import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PixKeysController } from './pix-keys.controller';

@Module({ imports: [AuthModule], controllers: [PixKeysController] })
export class PixKeysModule {}

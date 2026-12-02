import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PixKeysController } from './pix-keys.controller';
import { PixKeysService } from './pix-keys.service';

@Module({ imports: [AuthModule], controllers: [PixKeysController], providers: [PixKeysService] })
export class PixKeysModule {}

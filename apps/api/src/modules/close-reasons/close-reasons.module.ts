import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CloseReasonsService } from './close-reasons.service';
import { CloseReasonsController } from './close-reasons.controller';

@Module({ imports: [AuthModule], controllers: [CloseReasonsController], providers: [CloseReasonsService], exports: [CloseReasonsService] })
export class CloseReasonsModule {}

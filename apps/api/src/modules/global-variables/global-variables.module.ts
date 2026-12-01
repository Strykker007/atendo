import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { GlobalVariablesController } from './global-variables.controller';

@Module({ imports: [AuthModule], controllers: [GlobalVariablesController] })
export class GlobalVariablesModule {}

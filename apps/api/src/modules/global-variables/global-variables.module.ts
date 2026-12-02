import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { GlobalVariablesController } from './global-variables.controller';
import { GlobalVariablesService } from './global-variables.service';

@Module({ imports: [AuthModule], controllers: [GlobalVariablesController], providers: [GlobalVariablesService] })
export class GlobalVariablesModule {}

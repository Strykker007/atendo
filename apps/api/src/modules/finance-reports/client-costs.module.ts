import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PartnersModule } from '../partners/partners.module';
import { ClientCostsService } from './client-costs.service';
import { ClientCostsController } from './client-costs.controller';

/** Custo e margem por cliente (dono do sistema). */
@Module({
  imports: [AuthModule, PartnersModule],
  controllers: [ClientCostsController],
  providers: [ClientCostsService],
})
export class ClientCostsModule {}

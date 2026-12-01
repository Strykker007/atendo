import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { BillingModule } from '../billing/billing.module';
import { PaymentGatewayService } from './payments.service';
import { PaymentGatewayController } from './payments.controller';

@Module({
  imports: [AuthModule, BillingModule],
  controllers: [PaymentGatewayController],
  providers: [PaymentGatewayService],
  exports: [PaymentGatewayService],
})
export class PaymentsModule {}

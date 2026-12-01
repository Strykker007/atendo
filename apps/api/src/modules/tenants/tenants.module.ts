import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ProfilesController } from './profiles.controller';
import { BillingModule } from '../billing/billing.module';
import { TenantSettingsService } from './tenant-settings.service';
import { TenantSettingsController } from './tenant-settings.controller';
import { SchedulesService } from './schedules.service';
import { TenantProvisioningService } from './tenant-provisioning.service';
import { TenantCreationService } from './tenant-creation.service';
import { TenantTemplatesController } from './tenant-templates.controller';
import { SystemOwnersController } from './system-owners.controller';
import { TemplateRolloutService } from './template-rollout.service';
import { TenantsController } from './tenants.controller';
import { TenantsService } from './tenants.service';
import { ProfilesService } from './profiles.service';
import { TenantTemplatesService } from './tenant-templates.service';
import { SystemOwnersService } from './system-owners.service';

@Module({
  imports: [AuthModule, BillingModule],
  controllers: [TenantsController, TenantSettingsController, ProfilesController, TenantTemplatesController, SystemOwnersController],
  providers: [SystemOwnersService, TenantTemplatesService, ProfilesService, TenantsService, TenantSettingsService, SchedulesService, TenantProvisioningService, TemplateRolloutService, TenantCreationService],
  exports: [TenantSettingsService, SchedulesService, TenantProvisioningService, TenantCreationService],
})
export class TenantsModule {}

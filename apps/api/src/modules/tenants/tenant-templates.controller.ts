import { Body, Controller, Delete, Get, Param, Patch, Post, Put, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles, RolesGuard } from '../auth/roles.guard';
import { NoTenantOk } from '../auth/tenant.guard';
import { CaptureDto, CreateDto, RolloutDto, UpdateDto } from './tenant-templates.dto';
import { TenantTemplatesService } from './tenant-templates.service';

/**
 * Modelos de perfil (Farmácia, Clínica…) — só o dono do sistema. O conteúdo entra e sai como
 * arquivo `.json` (ver `tenant-template.ts`); clientes criados com o modelo recebem tudo na
 * criação. Mudar o modelo depois não mexe em quem já foi criado — para isso
 * existe o "Aplicar aos clientes" (`POST :id/rollout`).
 */
@Controller('tenant-templates')
@UseGuards(JwtAuthGuard, RolesGuard)
export class TenantTemplatesController {
  constructor(private readonly svc: TenantTemplatesService) {}

  @Get()
  @NoTenantOk()
  @Roles('super_admin')
  list() {
    return this.svc.list();
  }

  @Get(':id')
  @NoTenantOk()
  @Roles('super_admin')
  get(@Param('id') id: string) {
    return this.svc.get(id);
  }

  @Post()
  @NoTenantOk()
  @Roles('super_admin')
  create(@Body() dto: CreateDto) {
    return this.svc.create(dto);
  }

  @Get(':id/export')
  @NoTenantOk()
  @Roles('super_admin')
  export(@Param('id') id: string) {
    return this.svc.export(id);
  }

  @Post('import')
  @NoTenantOk()
  @Roles('super_admin')
  import(@Body() body: unknown) {
    return this.svc.import(body);
  }

  @Put(':id')
  @NoTenantOk()
  @Roles('super_admin')
  replace(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.replace(id, body);
  }

  @Post('capture')
  @NoTenantOk()
  @Roles('super_admin')
  capture(@Body() dto: CaptureDto) {
    return this.svc.capture(dto);
  }

  @Post(':id/rollout')
  @NoTenantOk()
  @Roles('super_admin')
  applyToTenants(@Param('id') id: string, @Body() dto: RolloutDto) {
    return this.svc.applyToTenants(id, dto);
  }

  @Patch(':id')
  @NoTenantOk()
  @Roles('super_admin')
  update(@Param('id') id: string, @Body() dto: UpdateDto) {
    return this.svc.update(id, dto);
  }

  @Delete(':id')
  @NoTenantOk()
  @Roles('super_admin')
  remove(@Param('id') id: string) {
    return this.svc.remove(id);
  }
}

import { Body, Controller, Get, Param, Put, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { PermissionsGuard, RequirePermission } from '../auth/permissions.guard';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { AttributesDto } from './contact-attributes.dto';
import { ContactAttributesService } from './contact-attributes.service';

/**
 * Campos livres da ficha, por contato: cada cliente tem os dados que fazem sentido para ele
 * (CPF de um, placa do carro de outro). Ver docs/campos-personalizados.md.
 */
@Controller('contact-attributes')
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
export class ContactAttributesController {
  constructor(private readonly svc: ContactAttributesService) {}

  @Get('labels')
  labels(@CurrentUser() u: AuthUser) {
    return this.svc.labels(u);
  }

  @Get(':contactId')
  list(@CurrentUser() u: AuthUser, @Param('contactId') contactId: string) {
    return this.svc.list(u, contactId);
  }

  @Put(':contactId')
  @RequirePermission('contacts.edit')
  replace(@CurrentUser() u: AuthUser, @Param('contactId') contactId: string, @Body() dto: AttributesDto) {
    return this.svc.replace(u, contactId, dto);
  }
}

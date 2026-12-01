import { Body, Controller, Get, Header, Post, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { TenantGuard } from '../auth/tenant.guard';
import { RolesGuard } from '../auth/roles.guard';
import { PermissionsGuard, RequirePermission } from '../auth/permissions.guard';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { isolatedNumbers } from '../auth/team-scope';
import { ImportDto } from './contacts.dto';
import { ContactsIoService } from './contacts.service';

/** Importar/exportar a base de contatos em planilha — docs/07-api.md › /contacts. */
@Controller('contacts')
@UseGuards(JwtAuthGuard, TenantGuard, RolesGuard, PermissionsGuard)
@RequirePermission('contacts.import_export')
export class ContactsIoController {
  constructor(private readonly io: ContactsIoService) {}

  @Get('export')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  async export(@CurrentUser() u: AuthUser, @Res({ passthrough: true }) res: Response) {
    const dia = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
    res.setHeader('Content-Disposition', `attachment; filename="contatos-${dia}.csv"`);
    return this.io.exportCsv(u.tenantId, isolatedNumbers(u));
  }

  @Post('import')
  import(@CurrentUser() u: AuthUser, @Body() dto: ImportDto) {
    return this.io.import(u.tenantId, dto, isolatedNumbers(u));
  }
}

import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { PermissionsGuard, RequirePermission } from '../auth/permissions.guard';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { FeatureGuard, RequireFeature } from '../billing/feature.guard';
import { AuthorizeGroupDto, InboxGroupDto, ListGroupsQuery, SyncGroupsDto } from './groups.dto';
import { GroupsService } from './groups.service';

/**
 * Grupos restritos (docs/grupos.md): o admin escolhe, um a um, quais grupos do número podem
 * receber transmissão. Opt-in estrito — grupo novo entra sempre desmarcado.
 */
@Controller('groups')
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
export class GroupsController {
  constructor(private readonly svc: GroupsService) {}

  @Get()
  @RequirePermission('numbers.manage', 'campaigns.manage')
  list(@CurrentUser() user: AuthUser, @Query() q: ListGroupsQuery) {
    return this.svc.list(user, q);
  }

  @Post('sync')
  @RequirePermission('numbers.manage')
  sync(@CurrentUser() user: AuthUser, @Body() dto: SyncGroupsDto) {
    return this.svc.sync(user, dto);
  }

  @Patch(':id')
  @RequirePermission('numbers.manage')
  authorize(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: AuthorizeGroupDto) {
    return this.svc.authorize(user, id, dto);
  }

  @Patch(':id/inbox')
  @UseGuards(FeatureGuard)
  @RequireFeature('groups_inbox')
  @RequirePermission('numbers.manage')
  inbox(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: InboxGroupDto) {
    return this.svc.inbox(user, id, dto);
  }
}

import { Body, Controller, Delete, Get, Param, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { PermissionsGuard, RequirePermission } from '../auth/permissions.guard';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { BulkCreateDto, BulkIdsDto, BulkUpdateDto, ConflictsDto, OrderDto, TagDto } from './tags.dto';
import { TagsService } from './tags.service';

/** Tags são criadas dinamicamente em configurações e viram filtros/relatórios. */
@Controller('tags')
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
export class TagsController {
  constructor(private readonly svc: TagsService) {}

  @Get()
  list(@CurrentUser() u: AuthUser, @Query('kind') kind?: string) {
    return this.svc.list(u, kind);
  }

  @Put(':id/conflicts')
  @RequirePermission('tags.manage')
  setConflicts(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: ConflictsDto) {
    return this.svc.setConflicts(u, id, dto);
  }

  @Post()
  @RequirePermission('tags.manage')
  create(@CurrentUser() u: AuthUser, @Body() dto: TagDto) {
    return this.svc.create(u, dto);
  }

  @Post('bulk')
  @RequirePermission('tags.manage')
  bulkCreate(@CurrentUser() u: AuthUser, @Body() dto: BulkCreateDto) {
    return this.svc.bulkCreate(u, dto);
  }

  @Patch('bulk')
  @RequirePermission('tags.manage')
  bulkUpdate(@CurrentUser() u: AuthUser, @Body() dto: BulkUpdateDto) {
    return this.svc.bulkUpdate(u, dto);
  }

  @Patch('order')
  @RequirePermission('tags.manage')
  order(@CurrentUser() u: AuthUser, @Body() dto: OrderDto) {
    return this.svc.order(u, dto);
  }

  @Post('bulk-delete')
  @RequirePermission('tags.manage')
  bulkDelete(@CurrentUser() u: AuthUser, @Body() dto: BulkIdsDto) {
    return this.svc.bulkDelete(u, dto);
  }

  @Patch(':id')
  @RequirePermission('tags.manage')
  update(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: Partial<TagDto>) {
    return this.svc.update(u, id, dto);
  }

  @Delete(':id')
  @RequirePermission('tags.manage')
  remove(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.remove(u, id);
  }
}

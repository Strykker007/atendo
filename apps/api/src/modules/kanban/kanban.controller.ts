import { Body, Controller, Get, Patch, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard, RequirePermission } from '../auth/permissions.guard';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { BoardQuery, ReorderDto } from './kanban.dto';
import { KanbanService } from './kanban.service';

@Controller('kanban')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class KanbanController {
  constructor(private readonly kanban: KanbanService) {}

  @Get()
  board(@CurrentUser() u: AuthUser, @Query() q: BoardQuery) {
    return this.kanban.board(u, q);
  }

  @Patch('columns')
  @RequirePermission('tags.manage')
  reorder(@CurrentUser() u: AuthUser, @Body() dto: ReorderDto) {
    return this.kanban.reorder(u.tenantId, dto.tagIds);
  }
}

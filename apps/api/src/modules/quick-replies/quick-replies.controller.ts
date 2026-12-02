import { Body, Controller, Delete, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard, RequirePermission } from '../auth/permissions.guard';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { FolderDto, IdsDto, ReorderDto, ReplyDto, ReplyUseDto } from './quick-replies.dto';
import { QuickRepliesService } from './quick-replies.service';

/** Painel direito: pastas -> mensagens pré-configuradas. */
@Controller('quick-replies')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class QuickRepliesController {
  constructor(private readonly svc: QuickRepliesService) {}

  @Get()
  tree(@CurrentUser() u: AuthUser) {
    return this.svc.tree(u);
  }

  @Post('folders')
  @RequirePermission('quick_replies.manage')
  createFolder(@CurrentUser() u: AuthUser, @Body() dto: FolderDto) {
    return this.svc.createFolder(u, dto);
  }

  @Patch('folders/reorder')
  @RequirePermission('quick_replies.manage')
  reorderFolders(@CurrentUser() u: AuthUser, @Body() dto: ReorderDto) {
    return this.svc.reorderFolders(u, dto);
  }

  @Patch('folders/:id')
  @RequirePermission('quick_replies.manage')
  updateFolder(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: Partial<FolderDto>) {
    return this.svc.updateFolder(u, id, dto);
  }

  @Delete('folders/:id')
  @RequirePermission('quick_replies.manage')
  deleteFolder(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.deleteFolder(u, id);
  }

  @Post()
  @RequirePermission('quick_replies.manage')
  create(@CurrentUser() u: AuthUser, @Body() dto: ReplyDto) {
    return this.svc.create(u, dto);
  }

  @Patch('reorder')
  @RequirePermission('quick_replies.manage')
  reorder(@CurrentUser() u: AuthUser, @Body() dto: ReorderDto) {
    return this.svc.reorder(u, dto);
  }

  @Post('duplicate')
  @RequirePermission('quick_replies.manage')
  duplicate(@CurrentUser() u: AuthUser, @Body() dto: IdsDto) {
    return this.svc.duplicate(u, dto);
  }

  @Get(':id/export')
  @RequirePermission('quick_replies.manage')
  exportOne(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.exportOne(u, id);
  }

  @Post('export')
  @RequirePermission('quick_replies.manage')
  exportBatch(@CurrentUser() u: AuthUser, @Body() dto: IdsDto) {
    return this.svc.exportBatch(u, dto);
  }

  @Post('import')
  @RequirePermission('quick_replies.manage')
  import(@CurrentUser() u: AuthUser, @Body() body: unknown) {
    return this.svc.import(u, body);
  }

  @Patch(':id')
  @RequirePermission('quick_replies.manage')
  update(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: Partial<ReplyDto>) {
    return this.svc.update(u, id, dto);
  }

  /** Envios anteriores de um modelo com campos (docs/respostas-rapidas.md#envios-anteriores). */
  @Get(':id/uses')
  uses(@CurrentUser() u: AuthUser, @Param('id') id: string, @Query('q') q?: string) {
    return this.svc.uses(u, id, q);
  }

  /** Registra o envio de um modelo (quem envia não precisa de `quick_replies.manage`). */
  @Post(':id/uses')
  recordUse(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: ReplyUseDto) {
    return this.svc.recordUse(u, id, dto);
  }

  @Delete(':id')
  @RequirePermission('quick_replies.manage')
  remove(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.remove(u, id);
  }
}

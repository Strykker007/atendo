import { Body, Controller, Get, Headers, HttpCode, Param, Patch, Post, Query, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import { BUDGET_RECEIPT_MAX_MB } from '@atendo/shared';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { TenantGuard } from '../auth/tenant.guard';
import { PermissionsGuard, RequirePermission } from '../auth/permissions.guard';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { ConversationScopeGuard } from '../conversations/conversation-scope.guard';
import { ApproveBudgetDto, CreateBudgetDto, ListBudgetsDto, UpdateBudgetDto } from './budgets.dto';
import { BudgetsService } from './budgets.service';

/** `:id` = conversa — o ConversationScopeGuard barra número/departamento de fora. */
@Controller('conversations/:id/budgets')
@UseGuards(JwtAuthGuard, TenantGuard, PermissionsGuard, ConversationScopeGuard)
export class BudgetsController {
  constructor(private readonly budgets: BudgetsService) {}

  @Get()
  list(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.budgets.list(u.tenantId, id);
  }

  @Post()
  create(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: CreateBudgetDto) {
    return this.budgets.create(u, id, dto);
  }

  @Patch(':budgetId')
  update(@CurrentUser() u: AuthUser, @Param('id') id: string, @Param('budgetId') budgetId: string, @Body() dto: UpdateBudgetDto) {
    return this.budgets.update(u, id, budgetId, dto);
  }

  /** Cliente aprovou o orçamento por texto: libera o link deste orçamento (e gera o Pix automático, se for Pix). */
  @Post(':budgetId/approve')
  approve(@CurrentUser() u: AuthUser, @Param('id') id: string, @Param('budgetId') budgetId: string, @Body() dto: ApproveBudgetDto) {
    return this.budgets.approve(u, id, budgetId, dto.link ?? true);
  }

  /** Estorno é dinheiro voltando: gestão (`settings.manage`). */
  @Post(':budgetId/refund')
  @RequirePermission('settings.manage')
  refund(@CurrentUser() u: AuthUser, @Param('id') id: string, @Param('budgetId') budgetId: string) {
    return this.budgets.refund(u, id, budgetId);
  }
}

/** Relatórios → Pagamentos: lista do período com totais (cada um vê os seus; `view_all` vê a equipe). */
@Controller('budgets')
@UseGuards(JwtAuthGuard, TenantGuard, PermissionsGuard)
export class BudgetsListController {
  constructor(private readonly budgets: BudgetsService) {}

  @Get()
  @RequirePermission('reports.view')
  list(@CurrentUser() u: AuthUser, @Query() q: ListBudgetsDto) {
    return this.budgets.listAll(u, q);
  }
}

/** Página pública /o/:hash. Sem login; limite por IP mais apertado que o padrão. */
@Controller('budgets/public/:hash')
export class PublicBudgetsController {
  constructor(private readonly budgets: BudgetsService) {}

  @Get()
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  view(@Param('hash') hash: string) {
    return this.budgets.publicView(hash);
  }

  @Post('receipt')
  @Throttle({ default: { ttl: 60_000, limit: 5 } })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: BUDGET_RECEIPT_MAX_MB * 1024 * 1024, files: 1 } }))
  receipt(@Param('hash') hash: string, @UploadedFile() file?: Express.Multer.File) {
    return this.budgets.uploadReceipt(hash, file);
  }
}

/** Webhook do Asaas de cada empresa — cadastrado sozinho ao conectar (payments.module.ts). Sempre 200: o Asaas pausa a fila depois de falhas seguidas. */
@Controller('webhooks/pix/asaas')
export class PixWebhookController {
  constructor(private readonly budgets: BudgetsService) {}

  @Post(':gatewayId')
  @HttpCode(200)
  @SkipThrottle()
  handle(@Param('gatewayId') gatewayId: string, @Headers('asaas-access-token') token: string | undefined, @Body() body: Record<string, unknown>) {
    return this.budgets.asaasWebhook(gatewayId, token, body);
  }
}

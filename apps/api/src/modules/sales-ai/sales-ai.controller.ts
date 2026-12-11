import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsOptional, IsString, MaxLength, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { TenantGuard } from '../auth/tenant.guard';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { FeatureGuard, RequireFeature } from '../billing/feature.guard';
import { PermissionsGuard, RequirePermission } from '../auth/permissions.guard';
import { ConversationScopeGuard } from '../conversations/conversation-scope.guard';
import { SalesAiService } from './sales-ai.service';

class HelpTurnDto {
  @IsString() @MaxLength(300) question: string;
  @IsString() @MaxLength(600) advice: string;
}

class HelpDto {
  @IsOptional() @IsString() @MaxLength(300) question?: string;
  /** trocas anteriores com a IA nesta conversa (as últimas 4 contam) */
  @IsOptional() @IsArray() @ArrayMaxSize(8) @ValidateNested({ each: true }) @Type(() => HelpTurnDto) history?: HelpTurnDto[];
}

class OnDto {
  @IsBoolean() on: boolean;
}

class OffDto {
  @IsBoolean() off: boolean;
}

class ReviewDto {
  @IsIn(['confirmed', 'rejected']) decision: 'confirmed' | 'rejected';
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

/** IA de vendas (docs/ia-vendas.md). Quem vê o quê fica no service: o vendedor dono e quem está acima dele. */
@Controller('sales-ai')
@UseGuards(JwtAuthGuard, TenantGuard, FeatureGuard)
@RequireFeature('sales_ai')
export class SalesAiController {
  constructor(private readonly sales: SalesAiService) {}

  /** classificação das conversas abertas que a pessoa pode ver (selo da lista) */
  @Get('signals')
  signals(@CurrentUser() u: AuthUser) {
    return this.sales.signals(u);
  }

  /** consumo de IA do mês: interações para todos; custo e teto só para quem acompanha a equipe */
  @Get('usage')
  usage(@CurrentUser() u: AuthUser) {
    return this.sales.usageOf(u);
  }

  /** Ligada na empresa? (docs/ia-vendas.md#ligar-e-desligar) */
  @Get('settings')
  settings(@CurrentUser() u: AuthUser) {
    return this.sales.settings(u.tenantId);
  }

  /** Cada análise gasta interação de IA: liga/desliga quem cuida da cobrança, como a transcrição automática. */
  @Put('settings')
  @UseGuards(PermissionsGuard)
  @RequirePermission('billing.manage')
  saveSettings(@CurrentUser() u: AuthUser, @Body() dto: OnDto) {
    return this.sales.setOn(u.tenantId, dto.on);
  }

  @Get('checks')
  checks(@CurrentUser() u: AuthUser, @Query('status') status?: string) {
    return this.sales.checks(u, { status: status === 'reviewed' || status === 'all' ? status : 'pending' });
  }

  @Get('summary')
  summary(@CurrentUser() u: AuthUser, @Query('days') days?: string) {
    return this.sales.summary(u, Number(days) || 30);
  }

  @Post('checks/:checkId/review')
  review(@CurrentUser() u: AuthUser, @Param('checkId', ParseUUIDPipe) id: string, @Body() dto: ReviewDto) {
    return this.sales.review(u, id, dto);
  }
}

/** Rota da conversa: o guard de escopo (números/departamentos) responde 404 a quem não enxerga a conversa. */
@Controller('sales-ai/conversations')
@UseGuards(JwtAuthGuard, TenantGuard, FeatureGuard, ConversationScopeGuard)
@RequireFeature('sales_ai')
export class SalesAiConversationController {
  constructor(private readonly sales: SalesAiService) {}

  @Get(':id')
  conversation(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.sales.conversation(u, id);
  }

  /** "Não é venda": a IA para de analisar este contato (ou volta a analisar). Quem atende decide. */
  @Put(':id/contact-off')
  contactOff(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: OffDto) {
    return this.sales.setContactOff(u, id, dto.off);
  }

  /** "Pedir ajuda à IA": o que fazer agora e a mensagem pronta para revisar (nada é enviado) */
  @Post(':id/help')
  help(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: HelpDto) {
    return this.sales.help(u, id, dto.question, dto.history);
  }
}

import { Body, Controller, Get, Post, Put, UseGuards } from '@nestjs/common';
import { IsBoolean, IsUUID } from 'class-validator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { TenantGuard } from '../auth/tenant.guard';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { FeatureGuard, RequireFeature } from '../billing/feature.guard';
import { PermissionsGuard, RequirePermission } from '../auth/permissions.guard';
import { AiService } from './ai.service';
import { transcribeOn } from './providers/transcribe';

class AutoTranscribeDto {
  @IsBoolean() autoTranscribe: boolean;
}

class TranscribeDto {
  @IsUUID() conversationId: string;
  @IsUUID() messageId: string;
}

/**
 * Transcrição de áudio (docs/transcricao-de-audio.md): feature própria do plano (`ai_transcribe`),
 * vendida separada do copiloto. Cobra como interação de IA pelo mesmo controle (`platformGate`).
 */
@Controller('ai/transcribe')
@UseGuards(JwtAuthGuard, TenantGuard, FeatureGuard)
@RequireFeature('ai_transcribe')
export class AiTranscribeController {
  constructor(private readonly ai: AiService) {}

  /** Chave de transcrição configurada neste ambiente — sem ela o front esconde o botão. */
  @Get('status')
  status() {
    return { available: transcribeOn() };
  }

  /** Consumo de IA do mês (o mesmo de `GET /ai/usage`), para plano com transcrição e sem copiloto. */
  @Get('usage')
  usage(@CurrentUser() u: AuthUser) {
    return this.ai.summaryOfUsage(u.tenantId);
  }

  /** Transcrição automática dos áudios que a IA lê (docs/transcricao-de-audio.md#transcrição-automática-para-a-ia). */
  @Get('settings')
  settings(@CurrentUser() u: AuthUser) {
    return this.ai.autoTranscribeSetting(u.tenantId);
  }

  /** Liga/desliga: cada áudio transcrito gasta 1 interação de IA, por isso é de quem cuida da cobrança. */
  @Put('settings')
  @UseGuards(PermissionsGuard)
  @RequirePermission('billing.manage')
  saveSettings(@CurrentUser() u: AuthUser, @Body() dto: AutoTranscribeDto) {
    return this.ai.setAutoTranscribe(u.tenantId, dto.autoTranscribe);
  }

  /** Transcrever um áudio. Já transcrito: devolve o texto sem cobrar. */
  @Post()
  transcribe(@CurrentUser() u: AuthUser, @Body() dto: TranscribeDto) {
    return this.ai.transcribe(u.tenantId, dto.conversationId, dto.messageId, u.id);
  }
}

class ReadImagesDto {
  @IsBoolean() readImages: boolean;
}

/**
 * Leitura de fotos pela IA (docs/agente-ia.md#fotos-do-cliente): feature própria (`ai_vision`).
 * Ligada, a foto do cliente vira descrição antes de a IA ler a conversa; 1 interação por foto.
 */
@Controller('ai/vision')
@UseGuards(JwtAuthGuard, TenantGuard, FeatureGuard)
@RequireFeature('ai_vision')
export class AiVisionController {
  constructor(private readonly ai: AiService) {}

  @Get('settings')
  settings(@CurrentUser() u: AuthUser) {
    return this.ai.readImagesSetting(u.tenantId);
  }

  @Put('settings')
  @UseGuards(PermissionsGuard)
  @RequirePermission('billing.manage')
  saveSettings(@CurrentUser() u: AuthUser, @Body() dto: ReadImagesDto) {
    return this.ai.setReadImages(u.tenantId, dto.readImages);
  }
}

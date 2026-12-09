import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { IsUUID } from 'class-validator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { TenantGuard } from '../auth/tenant.guard';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { FeatureGuard, RequireFeature } from '../billing/feature.guard';
import { AiService } from './ai.service';
import { transcribeOn } from './providers/transcribe';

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

  /** Transcrever um áudio. Já transcrito: devolve o texto sem cobrar. */
  @Post()
  transcribe(@CurrentUser() u: AuthUser, @Body() dto: TranscribeDto) {
    return this.ai.transcribe(u.tenantId, dto.conversationId, dto.messageId, u.id);
  }
}

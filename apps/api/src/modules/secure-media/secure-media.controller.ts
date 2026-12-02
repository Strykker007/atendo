import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { TenantGuard } from '../auth/tenant.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { ConversationScopeGuard } from '../conversations/conversation-scope.guard';
import { CreateSecureMediaDto } from './secure-media.dto';
import { SecureMediaService } from './secure-media.service';

/** `:id` = conversa — o ConversationScopeGuard barra número/departamento de fora. */
@Controller('conversations/:id/secure-media')
@UseGuards(JwtAuthGuard, TenantGuard, PermissionsGuard, ConversationScopeGuard)
export class SecureMediaController {
  constructor(private readonly media: SecureMediaService) {}

  @Get()
  list(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.media.list(u.tenantId, id);
  }

  @Post()
  create(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: CreateSecureMediaDto) {
    return this.media.create(u, id, dto);
  }

  @Post(':mediaId/revoke')
  revoke(@CurrentUser() u: AuthUser, @Param('id') id: string, @Param('mediaId') mediaId: string) {
    return this.media.revoke(u, id, mediaId);
  }
}

/** Página pública /f/:hash. Sem login; limite por IP mais apertado que o padrão. */
@Controller('secure-media/public/:hash')
export class PublicSecureMediaController {
  constructor(private readonly media: SecureMediaService) {}

  @Get()
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  view(@Param('hash') hash: string) {
    return this.media.publicView(hash);
  }
}

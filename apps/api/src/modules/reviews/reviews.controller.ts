import { Body, Controller, Delete, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { type ReviewSettings } from '@atendo/shared';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard, RequirePermission } from '../auth/permissions.guard';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { AckDto, CreateReviewDto, ListQuery, SettingsDto } from './reviews.dto';
import { ReviewsService } from './reviews.service';

@Controller('reviews')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class ReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @Get('settings')
  settings(@CurrentUser() u: AuthUser) {
    return this.reviews.settings(u.tenantId);
  }
  @Patch('settings')
  @RequirePermission('settings.manage')
  saveSettings(@CurrentUser() u: AuthUser, @Body() dto: SettingsDto) {
    return this.reviews.saveSettings(u.tenantId, dto as unknown as ReviewSettings);
  }

  @Get('attention')
  attention(@CurrentUser() u: AuthUser) {
    return this.reviews.attention(u);
  }
  @Get('mine')
  mine(@CurrentUser() u: AuthUser) {
    return this.reviews.mine(u);
  }
  @Get()
  @RequirePermission('reviews.manage')
  team(@CurrentUser() u: AuthUser, @Query() q: ListQuery) {
    return this.reviews.team(u, q);
  }
  /** `?ids=a,b,c` (ids de encerramento da auditoria) → { [id]: quantos feedbacks } */
  @Get('by-attendance')
  @RequirePermission('reviews.manage')
  byAttendance(@CurrentUser() u: AuthUser, @Query('ids') ids = '') {
    return this.reviews.byCloseEvents(u, ids.split(',').filter((x) => /^[0-9a-f-]{36}$/i.test(x)).slice(0, 100));
  }
  @Post()
  @RequirePermission('reviews.manage')
  create(@CurrentUser() u: AuthUser, @Body() dto: CreateReviewDto) {
    return this.reviews.create(u, dto);
  }
  @Get(':id')
  get(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.reviews.get(u, id);
  }
  @Get(':id/messages')
  messages(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.reviews.messages(u, id);
  }
  @Post(':id/seen')
  seen(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.reviews.seen(u, id);
  }
  @Post(':id/ack')
  ack(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: AckDto) {
    return this.reviews.ack(u, id, dto.reply);
  }
  @Delete(':id')
  @RequirePermission('reviews.manage')
  remove(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.reviews.remove(u, id);
  }
}

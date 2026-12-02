import { Body, Controller, Delete, Get, Param, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { PermissionsGuard, RequirePermission } from '../auth/permissions.guard';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { PlanLimitGuard, RequireLimit } from '../billing/plan-limit.guard';
import { CallMutesDto, ConnectDto, CreateNumberDto, MetaRequestCodeDto, MetaSignupDto, MetaVerifyCodeDto, NumberReceiversDto, SwitchProviderDto, UpdateNumberDto, AttendanceModeAllDto } from './numbers.dto';
import { NumbersAdminService } from './numbers-admin.service';

@Controller('numbers')
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
export class NumbersController {
  constructor(private readonly svc: NumbersAdminService) {}

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.svc.list(user);
  }

  @Get('call-mutes')
  callMutes(@CurrentUser() user: AuthUser) {
    return this.svc.callMutes(user);
  }

  @Put('call-mutes')
  setCallMutes(@CurrentUser() user: AuthUser, @Body() dto: CallMutesDto) {
    return this.svc.setCallMutes(user, dto);
  }

  @Post()
  @RequirePermission('numbers.manage')
  @UseGuards(PlanLimitGuard)
  @RequireLimit('maxNumbers')
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateNumberDto) {
    return this.svc.create(user, dto);
  }

  @Get('meta-signup/config')
  @RequirePermission('numbers.manage')
  metaSignupConfig() {
    return this.svc.metaSignupConfig();
  }

  @Post('meta-signup')
  @RequirePermission('numbers.manage')
  @UseGuards(PlanLimitGuard)
  @RequireLimit('maxNumbers')
  metaSignup(@CurrentUser() user: AuthUser, @Body() dto: MetaSignupDto) {
    return this.svc.metaSignup(user, dto);
  }

  @Put(':id/provider')
  @RequirePermission('numbers.manage')
  switchProvider(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: SwitchProviderDto) {
    return this.svc.switchProvider(user, id, dto);
  }

  @Patch(':id')
  @RequirePermission('numbers.manage')
  update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: UpdateNumberDto) {
    return this.svc.update(user, id, dto);
  }

  /** Mesmo modo de atendimento em todos os números (docs/contatos-isentos.md#modo-do-número). */
  @Put('attendance-mode')
  @RequirePermission('numbers.manage')
  attendanceModeAll(@CurrentUser() user: AuthUser, @Body() dto: AttendanceModeAllDto) {
    return this.svc.attendanceModeAll(user, dto);
  }

  @Put(':id/receivers')
  setReceivers(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: NumberReceiversDto) {
    return this.svc.setReceivers(user, id, dto);
  }

  @Get(':id/sending')
  sending(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.svc.sending(user, id);
  }

  @Get(':id/templates')
  templates(@CurrentUser() user: AuthUser, @Param('id') id: string, @Query('refresh') refresh?: string) {
    return this.svc.templates(user, id, refresh);
  }

  @Get(':id/meta-business')
  @RequirePermission('numbers.manage')
  metaBusiness(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.svc.metaBusiness(user, id);
  }

  @Get(':id/meta-registration')
  @RequirePermission('numbers.manage')
  metaRegistration(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.svc.metaRegistration(user, id);
  }

  @Post(':id/meta-registration/request-code')
  @RequirePermission('numbers.manage')
  metaRequestCode(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: MetaRequestCodeDto) {
    return this.svc.metaRequestCode(user, id, dto);
  }

  @Post(':id/meta-registration/verify-code')
  @RequirePermission('numbers.manage')
  metaVerifyCode(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: MetaVerifyCodeDto) {
    return this.svc.metaVerifyCode(user, id, dto);
  }

  @Post(':id/meta-registration/register')
  @RequirePermission('numbers.manage')
  metaRegister(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.svc.metaRegister(user, id);
  }

  @Get(':id/phonebook')
  phonebook(@CurrentUser() user: AuthUser, @Param('id') id: string, @Query('q') q?: string, @Query('cursor') cursor?: string) {
    return this.svc.phonebook(user, id, q, cursor);
  }

  @Post(':id/contacts/sync')
  @RequirePermission('numbers.manage')
  syncContacts(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.svc.syncContacts(user, id);
  }

  @Delete(':id')
  @RequirePermission('numbers.manage')
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.svc.remove(user, id);
  }

  @Post(':id/disconnect')
  @RequirePermission('numbers.manage')
  disconnect(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.svc.disconnect(user, id);
  }

  @Post(':id/restart')
  @RequirePermission('numbers.manage')
  restart(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.svc.restart(user, id);
  }

  @Post(':id/connect')
  @RequirePermission('numbers.manage')
  connect(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: ConnectDto) {
    return this.svc.connect(user, id, dto);
  }
}


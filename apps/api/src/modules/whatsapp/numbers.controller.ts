import { BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, HttpException, HttpStatus, Logger, NotFoundException, Param, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ProviderRegistry } from './providers/provider.registry';
import { ArrayMaxSize, IsArray, IsUUID, IsBoolean, IsEnum, IsInt, IsNumber, IsObject, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { NumberAttendanceMode, Prisma, SendDelayProfile, WhatsAppProvider as ProviderKind } from '@prisma/client';
import { SEND_LIMIT_LABEL, SEND_LIMIT_RANGES, type SendLimits } from '@atendo/shared';
import { defaultSendDelay, sendDelayAllowed } from './sending-policy';
import { warmupPhase } from './number-warmup';
import { PrismaService } from '../../common/prisma/prisma.service';
import { CryptoService } from '../../common/crypto/crypto.service';
import { NumbersService } from './numbers.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard, Roles } from '../auth/roles.guard';
import { PermissionsGuard, RequirePermission } from '../auth/permissions.guard';
import { CurrentUser, type AuthUser, isOwnerSession } from '../auth/current-user.decorator';
import { PlanLimitGuard, RequireLimit } from '../billing/plan-limit.guard';
import { SendPacer } from './send-pacer';
import { PermissionsService } from '../auth/permissions.service';
import { canManageNumber, canUseNumber, numberFilter } from '../auth/number-scope';
import { canReceiveTransfer } from '../conversations/transfer-scope';
import { ContactsSyncScheduler } from './contacts-sync';
import { textSearch } from '../../common/text-search';
import { phoneVariants } from '../conversations/phone-variants';
import { evolutionClientConfig, type EvolutionNumberConfig } from './providers/evolution.provider';
import { MetaProvider } from './providers/meta.provider';
import { env } from '../../config/env';
import { ConversationsGateway } from '../conversations/conversations.gateway';
import { reapplyMode } from '../ignored-contacts/ignored-contacts';

class CreateNumberDto {
  @Matches(/^\+?[1-9]\d{7,14}$/) phone: string;
  @IsString() label: string;
  /** cor do canal no painel (#rrggbb) */
  @IsOptional() @Matches(/^#[0-9a-fA-F]{6}$/) color?: string;
  @IsEnum(ProviderKind) provider: ProviderKind;
  @IsObject() config: Record<string, unknown>;
}
/** Fim da janela da Meta (cadastro incorporado): código de 30 s + ids que a janela devolveu. */
class MetaSignupDto {
  @IsString() @MaxLength(1024) code: string;
  @Matches(/^\d{5,25}$/) wabaId: string;
  /** coexistência: a janela pode devolver só a WABA */
  @IsOptional() @Matches(/^\d{5,25}$/) phoneNumberId?: string;
  @IsString() @MaxLength(60) label: string;
  /** manter o número no aplicativo WhatsApp Business do celular (coexistência) */
  @IsOptional() @IsBoolean() coexist?: boolean;
  @IsOptional() @Matches(/^#[0-9a-fA-F]{6}$/) color?: string;
  /** portfólio escolhido na janela (`business_id` do evento FINISH); sem ele, o dono da WABA */
  @IsOptional() @Matches(/^\d{5,25}$/) businessId?: string;
}
class MetaRequestCodeDto {
  @IsEnum(['SMS', 'VOICE']) method: 'SMS' | 'VOICE';
}
class MetaVerifyCodeDto {
  @Matches(/^\d{6}$/, { message: 'O código tem 6 números.' }) code: string;
}
class SwitchProviderDto {
  @IsEnum(ProviderKind) provider: ProviderKind;
  @IsObject() config: Record<string, unknown>;
}
class NumberReceiversDto {
  @IsArray() @ArrayMaxSize(500) @IsUUID('4', { each: true }) userIds!: string[];
}

/** Modo de atendimento em todos os números da conta (docs/contatos-isentos.md#modo-do-número). */
class AttendanceModeAllDto {
  @IsEnum(NumberAttendanceMode) attendanceMode!: NumberAttendanceMode;
}

class UpdateNumberDto {
  @IsOptional() @IsString() @MaxLength(60) label?: string;
  /** corrigir o telefone digitado errado (só QR Code: o da API oficial vem da Meta). Ao conectar, o WhatsApp informa o real e ele é gravado de novo */
  @IsOptional() @Matches(/^\+?[1-9]\d{7,14}$/, { message: 'Telefone inválido: use DDI + DDD + número, só dígitos' }) phone?: string;
  /** modo de atendimento (docs/contatos-isentos.md#modo-do-número). Só o admin da conta */
  @IsOptional() @IsEnum(NumberAttendanceMode) attendanceMode?: NumberAttendanceMode;
  @IsOptional() @Matches(/^#[0-9a-fA-F]{6}$/) color?: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
  /** reservado: só quem tem o número marcado em Equipe enxerga (docs/18-perfis-de-acesso.md#número-reservado). Só o admin da conta */
  @IsOptional() @IsBoolean() reserved?: boolean;
  /** departamento em que as conversas do número nascem (docs/departamentos.md#departamento-do-número); null tira. Só o admin da conta */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() defaultDepartmentId?: string | null;
  /** proteção contra bloqueio: ritmo de envio e teto diário */
  @IsOptional() @IsEnum(SendDelayProfile) sendDelay?: SendDelayProfile;
  @IsOptional() @IsInt() @Min(0) @Max(100_000) sendDailyLimit?: number;
  /** teto de transmissão por 24h (QR Code) — dono do sistema */
  @IsOptional() @IsInt() @Min(0) @Max(5_000) campaignDailyLimit?: number;
  /** `true` encerra o aquecimento (chip antigo que só é novo no Atendo). Não dá para religar. */
  @IsOptional() @IsBoolean() endWarmup?: boolean;
  /** limites da fila de envio (`Partial<SendLimits>`); campo ausente/null = padrão do provider. null limpa tudo */
  @IsOptional() @IsObject() sendLimits?: Partial<SendLimits> | null;
  /**
   * Custo mensal desta linha (servidor, chip, taxa do provider). É o que faz a margem por
   * cliente deixar de ser chute. Só o dono do sistema altera — para o cliente, o custo da
   * operação não é informação dele, e deixá-lo editável permitiria "zerar" o próprio custo.
   */
  @IsOptional() @IsNumber() @Min(0) @Max(99_999) infraCostMonth?: number;
}

class ConnectDto {
  /** reconectar mesmo durante a pausa após queda forçada (o usuário confirmou o risco) */
  @IsOptional() @IsBoolean() force?: boolean;
}

class CallMutesDto {
  @IsArray() @ArrayMaxSize(200) @IsUUID('all', { each: true }) numberIds: string[];
}

@Controller('numbers')
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
export class NumbersController {
  private readonly log = new Logger(NumbersController.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly numbers: NumbersService,
    private readonly pacer: SendPacer,
    private readonly contactsSync: ContactsSyncScheduler,
    private readonly permissions: PermissionsService,
    private readonly registry: ProviderRegistry,
    private readonly meta: MetaProvider,
    private readonly gateway: ConversationsGateway,
  ) {}

  @Get()
  async list(@CurrentUser() user: AuthUser) {
    const rows = await this.prisma.whatsAppNumber.findMany({
      // quem só atende alguns números (ex.: portaria) nem vê os outros — nem no filtro "Todos os números"
      where: { tenantId: user.tenantId, deletedAt: null, ...(numberFilter(user) && { id: numberFilter(user) }) },
      select: { id: true, phone: true, label: true, color: true, provider: true, status: true, isActive: true, createdAt: true, waRemovedAt: true, waRemovedCount: true, reconnectBlockedUntil: true, sessionStartedAt: true, receiveStalledAt: true, syncStartedAt: true, sendDelay: true, sendDailyLimit: true, campaignDailyLimit: true, sendLimits: true, warmupStartedAt: true, infraCostMonth: true, scheduleId: true, companyId: true, reserved: true, attendanceMode: true, defaultDepartmentId: true, receivers: { select: { userId: true } } },
      orderBy: { createdAt: 'asc' },
    });
    // fase do aquecimento calculada aqui: a regra fica num lugar só (number-warmup.ts).
    // `manageable`: a tela mostra QR/reconectar/excluir só onde a API vai aceitar
    const podeGerenciar = !!user.permissions?.includes('numbers.manage') || user.role === 'super_admin';
    return rows.map(({ receivers, ...n }) => ({ ...n, receiverIds: receivers.map((r) => r.userId), warmup: warmupPhase(n), manageable: podeGerenciar && canManageNumber(user, n.id) }));
  }

  /**
   * Ligações silenciadas para MIM (docs/ligacoes.md#silenciar-por-número): números da empresa
   * cujas ligações não abrem o aviso nem tocam o alarme para esta pessoa. Preferência pessoal —
   * não precisa de permissão e não muda nada para o resto da equipe.
   */
  @Get('call-mutes')
  async callMutes(@CurrentUser() user: AuthUser) {
    const u = await this.prisma.user.findUnique({ where: { id: user.id }, select: { mutedCallNumberIds: true } });
    return { numberIds: u?.mutedCallNumberIds ?? [] };
  }

  @Put('call-mutes')
  async setCallMutes(@CurrentUser() user: AuthUser, @Body() dto: CallMutesDto) {
    // só números deste cliente (os ids vêm do corpo); número excluído sai sozinho da lista
    const validos = await this.prisma.whatsAppNumber.findMany({ where: { tenantId: user.tenantId, deletedAt: null, id: { in: [...new Set(dto.numberIds)] } }, select: { id: true } });
    const u = await this.prisma.user.update({ where: { id: user.id }, data: { mutedCallNumberIds: validos.map((n) => n.id) }, select: { mutedCallNumberIds: true } });
    return { numberIds: u.mutedCallNumberIds };
  }

  /** Número da conta que esta pessoa pode gerenciar (ver `canManageNumber`); senão 403. */
  private async manageable(user: AuthUser, id: string) {
    const n = await this.prisma.whatsAppNumber.findFirstOrThrow({ where: { id, tenantId: user.tenantId, deletedAt: null } });
    if (!canManageNumber(user, n.id)) throw new ForbiddenException('Você só gerencia a conexão dos números que atende. Peça ao administrador da conta.');
    return n;
  }

  @Post()
  @RequirePermission('numbers.manage')
  @UseGuards(PlanLimitGuard)
  @RequireLimit('maxNumbers')
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateNumberDto) {
    return this.createNumber(user, dto);
  }

  /** O que o front precisa para abrir a janela da Meta; `enabled: false` = só o cadastro manual. */
  @Get('meta-signup/config')
  @RequirePermission('numbers.manage')
  metaSignupConfig() {
    const enabled = !!(env.META_APP_ID && env.META_ES_CONFIG_ID && env.META_APP_SECRET);
    return { enabled, appId: enabled ? env.META_APP_ID : null, configId: enabled ? env.META_ES_CONFIG_ID : null, graphVersion: env.META_GRAPH_VERSION };
  }

  /**
   * Cadastro incorporado (docs/meta-cadastro-incorporado.md): o cliente escolheu/criou a conta e o
   * número na janela da Meta; aqui o código vira token, o número é registrado e entra no painel
   * pelo mesmo caminho do cadastro manual (inscrição do app na WABA no `connect`).
   */
  @Post('meta-signup')
  @RequirePermission('numbers.manage')
  @UseGuards(PlanLimitGuard)
  @RequireLimit('maxNumbers')
  async metaSignup(@CurrentUser() user: AuthUser, @Body() dto: MetaSignupDto) {
    const r = await this.meta.embeddedSignup(dto.code, dto.wabaId, dto.phoneNumberId, !!dto.coexist, dto.businessId);
    if (!r.phone) throw new BadRequestException('A Meta não informou o telefone deste número. Tente de novo.');
    const n = await this.createNumber(user, { phone: r.phone, label: dto.label, color: dto.color, provider: 'meta', config: r.config as unknown as Record<string, unknown> });
    if (r.registerError) this.log.warn(`cadastro incorporado ${r.phone}: registro na Cloud API recusado (${r.registerError})`);
    // coexistência: o app já está inscrito na WABA (connect) — agora pede contatos e histórico
    const syncErrors = dto.coexist ? await this.meta.startCoexistenceSync(await this.numbers.context(n.id)) : [];
    if (syncErrors.length) this.log.warn(`coexistência ${r.phone}: ${syncErrors.join('; ')}`);
    return { ...n, verifiedName: r.verifiedName, registerError: r.registerError ?? null, syncErrors, business: r.business };
  }

  /**
   * Troca do telefone pela edição (docs/04-providers-whatsapp.md#editar-nome-e-telefone). Só QR Code — na API
   * oficial o telefone é o da Meta. Confere com e sem o nono dígito contra os outros números da
   * conta, inclusive excluídos: o `@@unique([tenantId, phone])` vale para eles também, e o
   * excluído com esse telefone é o que volta com o histórico ao recadastrar.
   */
  private async checkPhoneChange(tenantId: string, id: string, digitado: string) {
    const phone = digitado.replace(/^\+/, '');
    const n = await this.prisma.whatsAppNumber.findFirst({ where: { id, tenantId, deletedAt: null }, select: { provider: true, phone: true } });
    if (!n) throw new NotFoundException('Número não encontrado');
    if (n.phone === phone) return undefined;
    if (n.provider === 'meta') throw new BadRequestException('Na API oficial o telefone vem da Meta e não pode ser editado.');
    const outro = await this.prisma.whatsAppNumber.findFirst({ where: { tenantId, id: { not: id }, phone: { in: phoneVariants(phone) } }, select: { label: true, deletedAt: true } });
    if (outro) throw new ConflictException(outro.deletedAt ? `Este telefone é de um número excluído (${outro.label}). Para usá-lo, cadastre-o de novo em "Novo número": ele volta com o histórico.` : `Este telefone já está no número "${outro.label}".`);
    return phone;
  }

  private async createNumber(user: AuthUser, dto: CreateNumberDto) {
    const evo = dto.provider === 'evolution' ? evolutionClientConfig(dto.config, user.tenantId) : undefined;
    const externalId = String((evo ? evo.instanceName : (dto.config.phoneNumberId ?? dto.config.instanceName)) ?? `atendo-${user.tenantId.slice(0, 8)}-${dto.phone}`);
    const config = evo ? { instanceName: externalId } : dto.config;
    const phone = dto.phone.replace(/^\+/, '');
    const data = {
      label: dto.label,
      ...(dto.color && { color: dto.color }),
      provider: dto.provider,
      sendDelay: defaultSendDelay(dto.provider),
      externalId,
      providerConfig: this.crypto.encryptJson(config),
    };
    // mesmo telefone já cadastrado nesta conta: excluído volta com o histórico; ativo é duplicata.
    // Compara com e sem o nono dígito: depois de conectar, o telefone gravado é o que o WhatsApp
    // informa (muitas vezes SEM o 9), e quem recadastra digita COM — igualdade exata não casava
    const mesmos = await this.prisma.whatsAppNumber.findMany({
      where: { tenantId: user.tenantId, phone: { in: phoneVariants(phone) } },
      select: { id: true, deletedAt: true, createdAt: true, _count: { select: { conversations: true } } },
    });
    if (mesmos.some((m) => !m.deletedAt)) throw new ConflictException('Este número já está cadastrado.');
    // mais de um arquivado (excluiu e recadastrou antes desta checagem existir): volta o que tem o histórico
    const existing = mesmos.sort((a, b) => b._count.conversations - a._count.conversations || +a.createdAt - +b.createdAt)[0];
    const n = existing
      ? await this.prisma.whatsAppNumber.update({ where: { id: existing.id }, data: { ...data, deletedAt: null, isActive: true, status: 'disconnected' } })
      : await this.prisma.whatsAppNumber.create({ data: { tenantId: user.tenantId, phone, ...data } });
    // quem só opera alguns números e cadastra um novo passa a operá-lo — senão perderia o
    // acesso ao QR do número que acabou de criar
    // (pelo que está marcado: quem "opera todos" já vê o número novo, que nasce não reservado)
    if (user.linkedNumberIds?.length && user.role !== 'tenant_admin') {
      await this.prisma.userNumber.createMany({ data: [{ userId: user.id, numberId: n.id }], skipDuplicates: true });
    }
    // número novo entra na lista dos "abertos" de quem não tem marcação (número reservado)
    this.permissions.invalidate();
    try {
      return await this.numbers.switchProvider(n.id, dto.provider, config as any);
    } catch (err) {
      // conexão recusada (token sem acesso, ID trocado…): o cadastro não pode ficar para trás.
      // Ficava "desconectado" e a próxima tentativa, já com os dados certos, dava "Este número já
      // está cadastrado". Volta a como estava: novo = arquivado; restaurado = arquivado de novo.
      await this.prisma.whatsAppNumber.update({ where: { id: n.id }, data: { deletedAt: existing?.deletedAt ?? new Date(), isActive: false } })
        .catch((e) => this.log.error(`cadastro de ${phone} falhou e não foi desfeito: ${e instanceof Error ? e.message : e}`));
      throw err;
    }
  }

  /** A troca Meta Cloud API <-> Conexão Web (QR Code). */
  @Put(':id/provider')
  @RequirePermission('numbers.manage')
  async switchProvider(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: SwitchProviderDto) {
    const n = await this.manageable(user, id);
    if (dto.provider !== 'evolution') return this.numbers.switchProvider(id, dto.provider, dto.config as any);
    // continua na Evolution: o shard (servidor da instância) é do servidor, não do body
    const current = n.provider === 'evolution' ? ((await this.numbers.context(id)).config as unknown as EvolutionNumberConfig) : undefined;
    const config: EvolutionNumberConfig = {
      instanceName: evolutionClientConfig(dto.config, user.tenantId).instanceName ?? current?.instanceName ?? `atendo-${user.tenantId.slice(0, 8)}-${n.phone}`,
      ...(current?.baseUrl ? { baseUrl: current.baseUrl, apiKey: current.apiKey } : {}),
    };
    return this.numbers.switchProvider(id, dto.provider, config);
  }

  @Patch(':id')
  @RequirePermission('numbers.manage')
  async update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: UpdateNumberDto) {
    await this.manageable(user, id);
    const { infraCostMonth, sendLimits, endWarmup, sendDelay, sendDailyLimit, campaignDailyLimit, phone: phoneDigitado, ...resto } = dto;
    const telefone = phoneDigitado !== undefined ? await this.checkPhoneChange(user.tenantId, id, phoneDigitado) : undefined;
    // reservar decide quem enxerga o número: é do admin da conta, não de quem só configura conexão
    if (dto.reserved !== undefined && user.role !== 'tenant_admin' && !user.impersonatorId) throw new ForbiddenException('Só o administrador da conta reserva números.');
    if (dto.attendanceMode !== undefined && user.role !== 'tenant_admin' && !user.impersonatorId) throw new ForbiddenException('Só o administrador da conta muda o modo de atendimento.');
    const modoAntes = dto.attendanceMode !== undefined
      ? (await this.prisma.whatsAppNumber.findFirst({ where: { id, tenantId: user.tenantId }, select: { attendanceMode: true } }))?.attendanceMode
      : undefined;
    if (dto.defaultDepartmentId !== undefined) {
      if (user.role !== 'tenant_admin' && !user.impersonatorId) throw new ForbiddenException('Só o administrador da conta define o departamento do número.');
      // departamento de outro cliente não entra: o id vem do corpo da requisição
      if (dto.defaultDepartmentId && !(await this.prisma.department.count({ where: { id: dto.defaultDepartmentId, tenantId: user.tenantId } }))) throw new NotFoundException('Departamento não encontrado');
    }
    // Custo da linha e ritmo de envio (intervalo, limites da fila, teto diário, aquecimento) são
    // do dono do sistema. Chegam no corpo mas são descartados para o cliente: devolver 403
    // vazaria que o campo existe. O ritmo é o que protege o número de bloqueio — o cliente
    // acelerando para "andar mais rápido" queimava a própria linha.
    // `impersonatorId` entra porque o dono edita isto **entrando como o cliente** — o token de
    // impersonação carrega papel de admin do cliente, então checar só o papel trancaria o
    // próprio dono para fora do único lugar onde os campos aparecem.
    // parceiro dentro do cliente (docs/37-vogopartners.md) também tem `impersonatorId`, mas não é dono
    const ehDono = isOwnerSession(user);
    if (ehDono && sendDelay !== undefined) {
      const n = await this.prisma.whatsAppNumber.findFirst({ where: { id, tenantId: user.tenantId }, select: { provider: true } });
      if (n && !sendDelayAllowed(sendDelay, n.provider)) throw new BadRequestException(sendDelay === 'fast' ? 'O intervalo Rápido (1–2s) não está mais disponível: o mínimo no QR Code é 3 segundos.' : 'Imediato só existe na API oficial (Meta).');
    }
    const doDono = ehDono
      ? {
          ...(infraCostMonth !== undefined && { infraCostMonth }),
          ...(sendDelay !== undefined && { sendDelay }),
          ...(sendDailyLimit !== undefined && { sendDailyLimit }),
          ...(campaignDailyLimit !== undefined && { campaignDailyLimit }),
          ...(sendLimits !== undefined && { sendLimits: sendLimits === null ? Prisma.DbNull : (cleanSendLimits(sendLimits) as Prisma.InputJsonValue) }),
          ...(endWarmup && { warmupStartedAt: null }),
        }
      : {};
    const saved = await this.prisma.whatsAppNumber.update({
      where: { id, tenantId: user.tenantId, deletedAt: null },
      data: { ...resto, ...doDono, ...(telefone && { phone: telefone }) },
      select: { id: true, phone: true, label: true, color: true, isActive: true, reserved: true, attendanceMode: true, defaultDepartmentId: true, sendDelay: true, sendDailyLimit: true, campaignDailyLimit: true, sendLimits: true, infraCostMonth: true, warmupStartedAt: true },
    });
    // quem enxerga o número mudou: vale na próxima requisição, não daqui a 15 s
    // reservado e departamento do número mudam quem enxerga o número (docs/departamentos.md#hierarquia)
    if (dto.reserved !== undefined || dto.defaultDepartmentId !== undefined) this.permissions.invalidate();
    // as conversas que já existem SEM departamento passam a ser do departamento do número (as que
    // foram transferidas para outro setor ficam onde estão) — senão o filtro por departamento vinha vazio
    if (dto.defaultDepartmentId) {
      await this.prisma.conversation.updateMany({ where: { tenantId: user.tenantId, numberId: id, departmentId: null }, data: { departmentId: dto.defaultDepartmentId } });
    }
    if (dto.attendanceMode !== undefined && dto.attendanceMode !== modoAntes) await this.reaplicarModo(user.tenantId, [id]);
    return saved;
  }

  /**
   * Mesmo modo de atendimento em todos os números da conta, de uma vez
   * (docs/contatos-isentos.md#modo-do-número). Só o admin da conta.
   */
  @Put('attendance-mode')
  @RequirePermission('numbers.manage')
  async attendanceModeAll(@CurrentUser() user: AuthUser, @Body() dto: AttendanceModeAllDto) {
    if (user.role !== 'tenant_admin' && !user.impersonatorId) throw new ForbiddenException('Só o administrador da conta muda o modo de atendimento.');
    const alvo = await this.prisma.whatsAppNumber.findMany({ where: { tenantId: user.tenantId, deletedAt: null, attendanceMode: { not: dto.attendanceMode } }, select: { id: true } });
    if (!alvo.length) return { updated: 0 };
    const ids = alvo.map((n) => n.id);
    await this.prisma.whatsAppNumber.updateMany({ where: { id: { in: ids }, tenantId: user.tenantId }, data: { attendanceMode: dto.attendanceMode } });
    await this.reaplicarModo(user.tenantId, ids);
    return { updated: ids.length };
  }

  /**
   * Reaplica o modo às conversas ABERTAS dos números (Aguardando/Atendendo). As encerradas seguem o
   * modo novo quando o contato voltar a falar: abrir dezenas de milhares de encerradas de uma vez
   * pesaria no banco e não muda nada na tela (a lista sem abas mostra todas).
   */
  private async reaplicarModo(tenantId: string, numberIds: string[]) {
    const alteradas = await reapplyMode(this.prisma, tenantId, { numberId: { in: numberIds }, status: { not: 'closed' } });
    for (const c of alteradas) this.gateway.emitConversation(tenantId, c);
  }

  /**
   * Quem recebe atendimento automático deste número (docs/distribuicao-por-numero.md). Lista vazia =
   * todos que enxergam o número (como antes). Só o admin da conta: é a hierarquia da operação.
   * Só entra quem enxerga o número — senão a pessoa estaria na lista e nunca receberia.
   */
  @Put(':id/receivers')
  async setReceivers(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: NumberReceiversDto) {
    if (user.role !== 'tenant_admin' && !user.impersonatorId) throw new ForbiddenException('Só o administrador da conta define quem recebe os atendimentos.');
    const n = await this.prisma.whatsAppNumber.findFirst({ where: { id, tenantId: user.tenantId, deletedAt: null }, select: { id: true } });
    if (!n) throw new NotFoundException('Número não encontrado');
    const pessoas = await this.prisma.user.findMany({ where: { id: { in: [...new Set(dto.userIds)] }, tenantId: user.tenantId, role: { not: 'super_admin' } }, select: { id: true, name: true, role: true } });
    const companyNumbers = await this.permissions.companyNumbers(user.tenantId);
    const fora: string[] = [];
    for (const p of pessoas) {
      const sc = await this.permissions.scope({ id: p.id, role: p.role });
      if (!canReceiveTransfer({ role: p.role, ...sc }, { numberId: n.id, departmentId: null }, companyNumbers)) fora.push(p.name);
    }
    if (fora.length) throw new BadRequestException(`${fora.join(', ')} não ${fora.length > 1 ? 'enxergam' : 'enxerga'} este número. Marque o número na Equipe antes.`);
    await this.prisma.$transaction([
      this.prisma.numberReceiver.deleteMany({ where: { numberId: n.id } }),
      this.prisma.numberReceiver.createMany({ data: pessoas.map((p) => ({ numberId: n.id, userId: p.id })), skipDuplicates: true }),
    ]);
    return { receiverIds: pessoas.map((p) => p.id) };
  }

  /** Quanto este número já enviou hoje e qual o teto (considerando o aquecimento). */
  @Get(':id/sending')
  async sending(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const n = await this.prisma.whatsAppNumber.findFirstOrThrow({
      where: { id, tenantId: user.tenantId, deletedAt: null },
      select: { id: true, provider: true, sendDelay: true, sendDailyLimit: true, warmupStartedAt: true },
    });
    const status = await this.pacer.dailyStatus(n);
    return { ...status, sendDelay: n.sendDelay, warmupStartedAt: n.warmupStartedAt };
  }

  /**
   * Templates aprovados (HSM) do número. Só Meta tem; Evolution devolve lista vazia.
   * `?refresh=1` busca de novo na Meta (template recém-aprovado). Quem atende precisa ver —
   * é o que permite iniciar conversa —, então vale para quem opera o número, sem permissão extra.
   */
  @Get(':id/templates')
  async templates(@CurrentUser() user: AuthUser, @Param('id') id: string, @Query('refresh') refresh?: string) {
    const n = await this.prisma.whatsAppNumber.findFirstOrThrow({ where: { id, tenantId: user.tenantId, deletedAt: null }, select: { id: true } });
    if (!canUseNumber(user, n.id)) throw new ForbiddenException('Você não opera este número.');
    return this.numbers.templates(n.id, refresh === '1' || refresh === 'true');
  }

  /**
   * Portfólio da Meta dono do número (nome e verificação), lido na hora com o token do número
   * (permissão `business_management`). Fora da Meta: `business: null`. Falha da Meta volta em
   * `error` em vez de 4xx: o cartão do número só deixa de mostrar o portfólio.
   */
  @Get(':id/meta-business')
  @RequirePermission('numbers.manage')
  async metaBusiness(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const n = await this.prisma.whatsAppNumber.findFirstOrThrow({ where: { id, tenantId: user.tenantId, deletedAt: null }, select: { id: true, provider: true } });
    if (n.provider !== 'meta') return { business: null };
    try {
      return { business: await this.meta.businessInfo(await this.numbers.context(n.id)) };
    } catch (err) {
      return { business: null, error: err instanceof Error ? err.message : String(err) };
    }
  }

  /**
   * Registro na Cloud API (docs/meta-cadastro-incorporado.md#registro-pendente): situação do número
   * na Meta e os passos para terminar sem remover e cadastrar de novo — pedir o código, confirmar e
   * registrar. Falha da Meta na leitura volta em `error` (o cartão só não mostra o aviso).
   */
  @Get(':id/meta-registration')
  @RequirePermission('numbers.manage')
  async metaRegistration(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const n = await this.metaNumber(user, id);
    try {
      return { registration: await this.meta.registration(await this.numbers.context(n.id)) };
    } catch (err) {
      return { registration: null, error: err instanceof Error ? err.message : String(err) };
    }
  }

  @Post(':id/meta-registration/request-code')
  @RequirePermission('numbers.manage')
  async metaRequestCode(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: MetaRequestCodeDto) {
    const n = await this.metaNumber(user, id);
    await this.meta.requestCode(await this.numbers.context(n.id), dto.method);
    return { ok: true };
  }

  @Post(':id/meta-registration/verify-code')
  @RequirePermission('numbers.manage')
  async metaVerifyCode(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: MetaVerifyCodeDto) {
    const n = await this.metaNumber(user, id);
    await this.meta.verifyCode(await this.numbers.context(n.id), dto.code);
    return { ok: true };
  }

  /** Registra, grava o PIN (criptografado) e refaz a inscrição do app na WABA (`connect`). */
  @Post(':id/meta-registration/register')
  @RequirePermission('numbers.manage')
  async metaRegister(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const n = await this.metaNumber(user, id);
    const ctx = await this.numbers.context(n.id);
    const pin = await this.meta.register(ctx);
    const config = { ...ctx.config, pin };
    await this.prisma.whatsAppNumber.update({ where: { id: n.id }, data: { providerConfig: this.crypto.encryptJson(config) } });
    await this.meta.connect({ ...ctx, config });
    this.log.log(`número ${n.id}: registrado na Cloud API pelo painel`);
    return { registration: await this.meta.registration({ ...ctx, config }) };
  }

  /** Número oficial do tenant, que o usuário pode gerenciar. */
  private async metaNumber(user: AuthUser, id: string) {
    const n = await this.manageable(user, id);
    if (n.provider !== 'meta') throw new BadRequestException('Só números da API oficial têm registro na Meta.');
    return n;
  }

  /**
   * Agenda do celular deste número (sincronizada da Evolution), em ordem alfabética, 50 por
   * página. `q` filtra por nome ou telefone (sem acento, palavras em qualquer ordem). Cada linha diz se a pessoa já é contato
   * (`contactId`) — o "Nova conversa" usa o contato existente em vez de criar outro.
   */
  @Get(':id/phonebook')
  async phonebook(@CurrentUser() user: AuthUser, @Param('id') id: string, @Query('q') q?: string, @Query('cursor') cursor?: string) {
    const n = await this.prisma.whatsAppNumber.findFirstOrThrow({ where: { id, tenantId: user.tenantId, deletedAt: null }, select: { id: true } });
    if (!canUseNumber(user, n.id)) throw new ForbiddenException('Você não opera este número.');
    // sem acento, por palavras em qualquer ordem, telefone com ou sem máscara (common/text-search.ts)
    const where: Prisma.PhonebookEntryWhereInput = { numberId: n.id, ...textSearch(q) };
    const PAGE = 50;
    const [rows, total] = await Promise.all([
      this.prisma.phonebookEntry.findMany({
        where,
        select: { id: true, phone: true, name: true },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        take: PAGE + 1,
        ...(cursor && { cursor: { id: cursor }, skip: 1 }),
      }),
      // total só na primeira página: é o "788 contatos" do cabeçalho
      cursor ? Promise.resolve(undefined) : this.prisma.phonebookEntry.count({ where }),
    ]);
    const page = rows.slice(0, PAGE);
    const contatos = await this.prisma.contact.findMany({ where: { tenantId: user.tenantId, phone: { in: page.map((r) => r.phone) } }, select: { id: true, phone: true } });
    const porTelefone = new Map(contatos.map((c) => [c.phone, c.id]));
    return {
      items: page.map((r) => ({ id: r.id, phone: r.phone, name: r.name, contactId: porTelefone.get(r.phone) ?? null })),
      nextCursor: rows.length > PAGE ? page[page.length - 1].id : null,
      total,
    };
  }

  /**
   * Reler agora a agenda de contatos do aparelho (Evolution). Roda no worker — a agenda pode ter
   * milhares de nomes; a resposta só confirma que entrou na fila. Uma vez por dia por número (429
   * antes disso); também roda sozinho uma vez por dia.
   */
  @Post(':id/contacts/sync')
  @RequirePermission('numbers.manage')
  async syncContacts(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const n = await this.manageable(user, id);
    if (n.provider !== 'evolution') throw new BadRequestException('A Meta Cloud API não dá acesso à agenda do celular.');
    if (n.status !== 'connected') throw new BadRequestException('Conecte o número para sincronizar a agenda.');
    await this.contactsSync.enqueue(n.id);
    return { queued: true };
  }

  /** Tira o número do provider e arquiva (conversas ficam; recadastrar o mesmo telefone as traz de volta). */
  @Delete(':id')
  @RequirePermission('numbers.manage')
  async remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    await this.manageable(user, id);
    await this.numbers.remove(id);
    this.permissions.invalidate();
    return { ok: true };
  }

  /** Desconecta a sessão sem excluir o número (Evolution: logout; reconectar gera QR novo). */
  @Post(':id/disconnect')
  @RequirePermission('numbers.manage')
  async disconnect(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    await this.manageable(user, id);
    await this.numbers.disconnect(id);
    return { ok: true };
  }

  /**
   * Reinicia a conexão sem pedir QR (Evolution). Primeiro passo quando o número envia mas não
   * recebe; se não voltar a receber, o health check mantém o aviso e o caminho é ler o QR.
   */
  @Post(':id/restart')
  @RequirePermission('numbers.manage')
  async restart(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const n = await this.manageable(user, id);
    const provider = this.registry.get(n.provider);
    if (!provider.restart) throw new BadRequestException('Este tipo de conexão não tem reinício.');
    if (n.status !== 'connected') throw new BadRequestException('O número não está conectado — use Conectar (QR).');
    // mesma vaga do restart automático (OutboundProcessor): dois restarts juntos criam dois sockets
    // para a mesma sessão, e o WhatsApp derruba um deles (440) — docs/28
    if (!(await this.numbers.claimRestart(n.id))) {
      throw new HttpException('Esta conexão já foi reiniciada há pouco (pelo painel ou automaticamente). Aguarde 2 minutos antes de reiniciar de novo.', HttpStatus.TOO_MANY_REQUESTS);
    }
    await provider.restart(await this.numbers.context(n.id));
    this.log.log(`Número ${n.label} (${n.phone}) reiniciado por ${user.id}`);
    return { ok: true };
  }

  /**
   * Reconecta (gera QR novo na Evolution, revalida token na Meta). Durante a pausa depois de o
   * WhatsApp derrubar o número (number-removal.ts), responde 409 `reconnect_paused` — a tela
   * explica o risco e só segue com `force: true`.
   */
  @Post(':id/connect')
  @RequirePermission('numbers.manage')
  async connect(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: ConnectDto) {
    const n = await this.manageable(user, id);
    if (n.reconnectBlockedUntil && n.reconnectBlockedUntil > new Date() && !dto?.force) {
      throw new ConflictException({
        code: 'reconnect_paused',
        until: n.reconnectBlockedUntil,
        removedCount: n.waRemovedCount,
        message: 'O WhatsApp desconectou este número há pouco. Sugerimos esperar um pouco antes de reconectar.',
      });
    }
    if (n.reconnectBlockedUntil && n.reconnectBlockedUntil > new Date()) this.log.warn(`Número ${n.label} (${n.phone}) reconectado durante a pausa, confirmado por ${user.id}`);
    const ctx = await this.numbers.context(n.id);
    return this.numbers.switchProvider(n.id, n.provider, ctx.config as any);
  }
}

/** Só as chaves conhecidas, dentro da faixa — o resto 400. Guardar lixo faria o worker cair no padrão sem ninguém saber. */
function cleanSendLimits(input: Partial<SendLimits>): Partial<SendLimits> {
  const out: Partial<SendLimits> = {};
  for (const [k, v] of Object.entries(input ?? {})) {
    if (v === null || v === undefined) continue;
    const range = SEND_LIMIT_RANGES[k as keyof SendLimits];
    if (!range) throw new BadRequestException(`Limite desconhecido: ${k}`);
    if (typeof v !== 'number' || !Number.isInteger(v) || v < range[0] || v > range[1]) {
      throw new BadRequestException(`${SEND_LIMIT_LABEL[k as keyof SendLimits]}: use um número inteiro entre ${range[0]} e ${range[1]}.`);
    }
    out[k as keyof SendLimits] = v;
  }
  return out;
}

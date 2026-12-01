import { BadRequestException, ForbiddenException, NotFoundException, UnprocessableEntityException, Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ArrayMaxSize, ArrayNotEmpty, IsArray, IsBoolean, IsInt, IsEnum, IsIn, IsNotEmpty, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateIf, ValidateNested } from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { ConversationOrigin, ConversationOutcome, ConversationStatus } from '@prisma/client';
import { ConversationsService, FORWARD_MAX_TARGETS } from './conversations.service';
import { ConversationQueryService, MESSAGES_PAGE } from './conversation-query.service';
import { DELETE_NOTICE, MessageActionsService } from './message-actions.service';
import { ConversationNotesService } from './conversation-notes.service';
import { ConversationTagsService } from './conversation-tags.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { FlowEngineService } from '../flows/flow-engine.service';
import { FeatureGuard, RequireFeature } from '../billing/feature.guard';
import { NumbersService } from '../whatsapp/numbers.service';
import { HistorySyncService } from '../whatsapp/history-sync';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { TemplateChoiceDto } from '../whatsapp/template.dto';
import { PermissionsGuard, RequirePermission } from '../auth/permissions.guard';
import { ConversationScopeGuard } from './conversation-scope.guard';
import { BOT_PAUSE_MINUTES } from './bot-pause';
import { pixMessage } from '../pix-keys/pix-keys.service';
import { OUTCOME_LABELS_DEFAULT } from '../tenants/tenant-settings.service';
import { env } from '../../config/env';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { SurveyRunnerService } from '../satisfaction/survey-runner.service';
import type { SetPrimaryTagInput } from '@atendo/shared';
import { ConversationLifecycleService } from './conversation-lifecycle.service';
import { ConversationAssignmentService } from './conversation-assignment.service';
import { ConversationStartService } from './conversation-start.service';

class ListDto {
  @IsOptional() @IsEnum(ConversationStatus) status?: ConversationStatus;
  /** aba "Livres": conversas de contatos isentos de ticket (ignora `status`) */
  @IsOptional() @Transform(({ value }) => value === true || value === '1' || value === 'true') @IsBoolean() free?: boolean;
  /** filtro "Gera ticket": só contatos que abrem atendimento (tira os isentos e as livres) */
  @IsOptional() @Transform(({ value }) => value === true || value === '1' || value === 'true') @IsBoolean() ticket?: boolean;
  /** um número ou vários separados por vírgula (filtro com mais de um número marcado) */
  @IsOptional() @Matches(/^[0-9a-f-]{36}(,[0-9a-f-]{36}){0,49}$/i, { message: 'numberId inválido' }) numberId?: string;
  /** id do departamento ou `none` (só as sem departamento) */
  @IsOptional() @ValidateIf((_, v) => v !== 'none') @IsUUID() departmentId?: string;
  @IsOptional() @Transform(({ value }) => (Array.isArray(value) ? value : String(value).split(',').filter(Boolean))) @IsArray() tagIds?: string[];
  @IsOptional() @IsString() @MaxLength(100) search?: string;
  /** com `search`: procura em todas as abas (ignora `status`/`free`), respeitando o que a pessoa pode ver */
  @IsOptional() @Transform(({ value }) => value === true || value === '1' || value === 'true') @IsBoolean() everywhere?: boolean;
  @IsOptional() @IsEnum(ConversationOrigin) origin?: ConversationOrigin;
  /** admin: filtrar por atendente; `none` = só as sem atendente */
  @IsOptional() @ValidateIf((_, v) => v !== 'none') @IsUUID() assigneeId?: string;
  /** `waiting` = quem espera resposta há mais tempo primeiro */
  @IsOptional() @IsIn(['recent', 'waiting']) sort?: 'recent' | 'waiting';
  @IsOptional() @IsUUID() cursor?: string;
  /** motivo do ÚLTIMO encerramento da conversa (todas as abas) */
  @IsOptional() @IsUUID() closeReasonId?: string;
  /** resultado do último encerramento */
  @IsOptional() @IsIn(['won', 'lost']) lastOutcome?: 'won' | 'lost';
}
class ChannelDto {
  @IsUUID() numberId: string;
}

class TransferDto {
  @IsUUID() agentId: string;
}
class DepartmentDto {
  /** null = tirar de departamento */
  @ValidateIf((_, v) => v !== null) @IsUUID() departmentId: string | null;
}
class SendDto {
  @IsIn(['text', 'image', 'audio', 'video', 'document', 'sticker']) type: 'text' | 'image' | 'audio' | 'video' | 'document' | 'sticker';
  @IsOptional() @IsString() @MaxLength(4096) text?: string;
  @IsOptional() media?: { url: string; mimeType?: string; fileName?: string; caption?: string };
  /** chave devolvida por POST /uploads */
  @IsOptional() @IsString() mediaKey?: string;
  @IsOptional() @IsString() quotedExternalId?: string;
  /** template aprovado (Meta) — o jeito de falar com quem está fora da janela de 24h */
  @IsOptional() @ValidateNested() @Type(() => TemplateChoiceDto) template?: TemplateChoiceDto;
  /** número que a tela mostrava ao enviar — se a conversa estiver em outro, 409 sem enviar.
   *  Só confere: quem escolhe o número é a conversa, nunca o payload. */
  @IsOptional() @IsUUID() expectedNumberId?: string;
  /** gerada pela tela por envio: repetir a requisição com a mesma chave devolve a mesma mensagem */
  @IsOptional() @IsString() @MaxLength(100) idempotencyKey?: string;
  /** caracteres que o atendente não digitou (resposta rápida, colado, só mídia): "digitando…" simulado */
  @IsOptional() @IsInt() @Min(0) @Max(4096) simulateTypingChars?: number;
  /** chave Pix cadastrada: a API monta o cartão com "Copiar chave Pix" (ignora `text`/mídia) */
  @IsOptional() @IsUUID() pixKeyId?: string;
}
class StartDto {
  @IsUUID() numberId: string;
  /** contato existente OU telefone (DDI + DDD + número) */
  @ValidateIf((o) => !o.phone) @IsUUID() contactId?: string;
  @ValidateIf((o) => !o.contactId) @IsString() @MaxLength(20) phone?: string;
  /** nome do contato novo (só quando vem `phone` e ele ainda não existe) */
  @IsOptional() @IsString() @MaxLength(80) name?: string;
  /** texto livre (Evolution, ou Meta dentro da janela de 24h) */
  @IsOptional() @IsString() @MaxLength(4096) text?: string;
  /** template aprovado — obrigatório na Meta fora da janela */
  @IsOptional() @ValidateNested() @Type(() => TemplateChoiceDto) template?: TemplateChoiceDto;
  @IsOptional() @IsString() @MaxLength(100) idempotencyKey?: string;
}
class EditMessageDto {
  @IsString() @IsNotEmpty() @MaxLength(4096) text: string;
}
class ReactDto {
  /** um emoji (pode ter vários code points, ex.: 👍🏽); vazio = retirar a reação */
  @IsString() @MaxLength(16) emoji: string;
}
class ForwardDto {
  /** conversas de destino; o WhatsApp limita a 5 por encaminhamento */
  @IsArray() @ArrayNotEmpty() @ArrayMaxSize(FORWARD_MAX_TARGETS) @IsUUID('4', { each: true }) targetConversationIds: string[];
}
class NoteDto {
  /** pode vir vazio quando a nota é só a imagem (print do atendimento) */
  @IsOptional() @IsString() @MaxLength(4096) text?: string;
  /** imagem já enviada por `POST /uploads` (docs/notas-internas.md#imagem) */
  @IsOptional() @IsString() @MaxLength(300) mediaKey?: string;
  @IsOptional() @IsString() @Matches(/^image\//, { message: 'Na nota interna só vai imagem.' }) mediaMime?: string;
  @IsOptional() @IsString() @MaxLength(200) mediaName?: string;
}
class SaleItemDto {
  /** opcional: dá para registrar só o valor */
  @IsOptional() @IsString() @MaxLength(200) description?: string;
  @IsNumber() @Min(0) @Max(9_999_999) value: number;
}
class StatusDto {
  @IsEnum(ConversationStatus) status: ConversationStatus;
  /** desfecho do atendimento, só no encerramento */
  @IsOptional() @IsEnum(ConversationOutcome) outcome?: ConversationOutcome;
  /** valor da venda — em "Comprou" obrigatório (> 0, aqui ou somando `items`) se `requireSaleValue`: ver `assertOutcome` */
  @IsOptional() @IsNumber() @Min(0) @Max(9_999_999)
  value?: number;
  /** venda: o que foi comprado e observações do fechamento */
  @IsOptional() @IsString() @MaxLength(500) products?: string;
  /** venda em lista: o total passa a ser a soma dos itens (o `value` enviado é ignorado) */
  @IsOptional() @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => SaleItemDto) items?: SaleItemDto[];
  @IsOptional() @IsString() @MaxLength(1000) notes?: string;
  /** tags do encerramento (o antigo "motivo"): opcionais, entram na conversa e ficam congeladas no evento */
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsUUID('4', { each: true }) tagIds?: string[];
  /** motivo do encerramento (lista da empresa) — obrigatório quando há motivo ativo para o resultado */
  @IsOptional() @IsUUID() closeReasonId?: string;
  /** atendimento interno: fora dos relatórios, sem resultado — exige `conversations.close_internal` (`assertCanCloseInternal`) */
  @IsOptional() @IsBoolean() internal?: boolean;
  /**
   * Fluxo disparado ao encerrar (pesquisa de satisfação, pós-venda…). Ausente = padrão do
   * desfecho (ou o geral); `null` = o atendente escolheu "Nenhum" e nada dispara.
   */
  @IsOptional() @IsUUID() flowId?: string | null;
  /**
   * Pesquisa de satisfação enviada ao encerrar (docs/pesquisa-de-satisfacao.md). Ausente = a
   * padrão da empresa, se houver; `null` = não enviar. Com pesquisa, o fluxo de encerramento não roda.
   */
  @IsOptional() @IsUUID() surveyId?: string | null;
}
/**
 * Encerramento pelo atendente sempre diz se comprou ou não: "Sem resultado" virava a resposta
 * preguiçosa e esvaziava a taxa de conversão. "Comprou" sem valor deixaria a venda sem somar —
 * por isso o valor é exigido, a menos que a empresa desligue (`requireSaleValue`, Configurações
 * → Atendimento → Encerramento). Tags são opcionais. A tela já obriga; aqui é para nenhum outro
 * caminho passar sem.
 */
function assertOutcome(o: { outcome?: ConversationOutcome; value?: number; items?: { value: number }[] }, requireSaleValue = true, labels: { won: string; lost: string } = OUTCOME_LABELS_DEFAULT, jaPago = 0) {
  if (o.outcome !== 'won' && o.outcome !== 'lost') throw new BadRequestException(`Escolha o resultado: “${labels.won}” ou “${labels.lost}”.`);
  if (o.outcome === 'won' && requireSaleValue) {
    // orçamento pago no atendimento já é o valor da venda: o atendente só informa o que vendeu a mais
    const total = (o.items?.length ? o.items.reduce((a, i) => a + (i.value || 0), 0) : o.value ?? 0) + jaPago;
    if (!(total > 0)) throw new BadRequestException(`Informe o valor da compra para encerrar como “${labels.won}”.`);
  }
}

/**
 * Atendimento interno sai do TMR, do volume e da conversão: liberado para qualquer um, viraria o
 * jeito de o atendente apagar o atendimento demorado ou perdido. Só com a permissão — e cada uso
 * vai para `audit_logs` (docs/06-modelo-de-dados.md#encerramento-interno).
 */
function assertCanCloseInternal(u: AuthUser) {
  if (u.role !== 'super_admin' && !u.permissions?.includes('conversations.close_internal')) {
    throw new ForbiddenException('Seu perfil não pode encerrar como atendimento interno.');
  }
}

class BulkCloseDto {
  /**
   * Teto de 200 por chamada: é mais do que a tela mostra de uma vez e evita que um pedido
   * sozinho segure a conexão fechando mil conversas.
   */
  @IsArray() @ArrayNotEmpty() @ArrayMaxSize(200) @IsUUID('4', { each: true }) ids: string[];
  @IsOptional() @IsEnum(ConversationOutcome) outcome?: ConversationOutcome;
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsUUID('4', { each: true }) tagIds?: string[];
  @IsOptional() @IsUUID() closeReasonId?: string;
  @IsOptional() @IsBoolean() internal?: boolean;
}
class ContactDto {
  @IsOptional() @IsString() @MaxLength(80) name?: string;
  @IsOptional() @IsString() @MaxLength(160) email?: string;
  @IsOptional() @IsString() @MaxLength(300) address?: string;
  /** CPF/CNPJ (com ou sem máscara); vazio limpa */
  @IsOptional() @IsString() @MaxLength(20) document?: string;
  @IsOptional() @IsString() @MaxLength(1000) note1?: string;
  @IsOptional() @IsString() @MaxLength(1000) note2?: string;
  /** volta a receber mensagens automáticas (o contato pediu ao atendente) — só `true` */
  @IsOptional() @IsIn([true]) resubscribe?: true;
}
class TagsDto {
  @IsArray() @IsUUID('4', { each: true }) tagIds: string[];
}
class BotPauseDto {
  /** minutos (30, 60, 240); ausente/nulo = até retomar manualmente */
  @IsOptional() @IsIn([...BOT_PAUSE_MINUTES]) minutes?: number | null;
}
class PrimaryTagDto implements SetPrimaryTagInput {
  /** null = tirar da etapa (coluna "Sem etapa" do Kanban) */
  @ValidateIf((_, v) => v !== null) @IsUUID() tagId: string | null;
}

class UnreadDto {
  /** marca como não lido a partir desta mensagem; ausente = a conversa toda */
  @IsOptional() @IsUUID() messageId?: string;
}

class TypingDto {
  @IsOptional() @IsIn(['composing', 'paused']) state?: 'composing' | 'paused';
}

@Controller('conversations')
@UseGuards(JwtAuthGuard, PermissionsGuard, ConversationScopeGuard)
export class ConversationsController {
  constructor(private readonly conversations: ConversationsService, private readonly assignment: ConversationAssignmentService, private readonly starter: ConversationStartService, private readonly lifecycle: ConversationLifecycleService, private readonly flows: FlowEngineService, private readonly prisma: PrismaService, private readonly numbers: NumbersService, private readonly surveys: SurveyRunnerService, private readonly history: HistorySyncService, private readonly messageActions: MessageActionsService, private readonly notes: ConversationNotesService, private readonly conversationTags: ConversationTagsService, private readonly queries: ConversationQueryService) {}

  /** nome dos resultados na empresa (Configurações → Encerramento), para as mensagens de erro */
  private async outcomeLabels(tenantId: string) {
    const s = await this.prisma.tenantSettings.findUnique({ where: { tenantId }, select: { wonLabel: true, lostLabel: true } });
    return s ? { won: s.wonLabel, lost: s.lostLabel } : OUTCOME_LABELS_DEFAULT;
  }

  @Get()
  list(@CurrentUser() u: AuthUser, @Query() q: ListDto) {
    return this.queries.list(u.tenantId, u, q);
  }

  /**
   * Encerrar vários de uma vez.
   *
   * O `ConversationScopeGuard` não cobre esta rota — ele olha `:id` e aqui a lista vem no
   * corpo. Quem recorta é o service, e isso está dito lá.
   */
  @Post('bulk/close')
  async bulkClose(@CurrentUser() u: AuthUser, @Body() dto: BulkCloseDto) {
    // valor é por atendimento: "Comprou" em massa repetiria o mesmo valor e inflaria o faturamento
    if (dto.internal) assertCanCloseInternal(u);
    else {
      const labels = await this.outcomeLabels(u.tenantId);
      // sem venda (empresa de atendimento) não há valor a repetir: "Resolvido" em massa vale
      const vendas = (await this.prisma.tenantSettings.findUnique({ where: { tenantId: u.tenantId }, select: { salesEnabled: true } }))?.salesEnabled ?? true;
      if (dto.outcome === 'won' && vendas) throw new BadRequestException(`“${labels.won}” é encerrado um a um, com o valor de cada venda.`);
      assertOutcome(dto, true, labels);
    }
    return this.lifecycle.closeMany(u.tenantId, u, dto.ids, { outcome: dto.outcome ?? 'none', tagIds: dto.tagIds, closeReasonId: dto.closeReasonId, internal: dto.internal });
  }

  /** Busca do "Nova conversa": contatos da base + agenda do aparelho (Evolution). */
  /** Tela Contatos: base no escopo de quem pede, com a conversa mais recente de cada um. */
  @Get('contacts')
  listContacts(@CurrentUser() u: AuthUser, @Query('q') q = '', @Query('cursor') cursor?: string) {
    return this.queries.listContacts(u.tenantId, u, { search: String(q).slice(0, 100), cursor: cursor || undefined });
  }

  @Get('start/contacts')
  startCandidates(@CurrentUser() u: AuthUser, @Query('q') q = '') {
    return this.queries.startCandidates(u.tenantId, u, String(q).slice(0, 100));
  }

  /**
   * Iniciar conversa (disparo ativo): o atendente fala primeiro com um contato existente ou um
   * telefone novo. Fora da rota `:id`, então o escopo de número é checado no service.
   */
  @Post('start')
  async start(@CurrentUser() u: AuthUser, @Body() dto: StartDto) {
    let template;
    if (dto.template) {
      // o número tem de ser do tenant ANTES de perguntar à Meta pelos templates dele
      await this.prisma.whatsAppNumber.findFirstOrThrow({ where: { id: dto.numberId, tenantId: u.tenantId, deletedAt: null }, select: { id: true } });
      template = { ...dto.template, definition: await this.numbers.template(dto.numberId, dto.template.name, dto.template.language) };
    }
    return this.starter.start(u.tenantId, u, { numberId: dto.numberId, contactId: dto.contactId, phone: dto.phone, name: dto.name, text: dto.text, template, idempotencyKey: dto.idempotencyKey }, (numberId, phone) => this.numbers.hasWhatsApp(numberId, phone));
  }

  /** Nota interna (cadeado) — só equipe vê. */
  @Post(':id/notes')
  note(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: NoteDto) {
    // mediaKey só pode apontar para o storage do próprio tenant (mesma regra do envio)
    if (dto.mediaKey && !dto.mediaKey.startsWith(`media/${u.tenantId}/`)) throw new BadRequestException('mediaKey inválida');
    if (dto.mediaKey && !dto.mediaMime) throw new BadRequestException('Informe o tipo da imagem.');
    return this.notes.note(u.tenantId, u, id, dto.text ?? '', dto.mediaKey ? { key: dto.mediaKey, mime: dto.mediaMime!, name: dto.mediaName } : undefined);
  }

  /** Troca o número de envio (API oficial ou QR Code) — docs/troca-de-numero.md */
  @Post(':id/channel')
  @RequirePermission('conversations.switch_number')
  switchChannel(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: ChannelDto) {
    return this.conversations.switchChannel(u.tenantId, u, id, dto.numberId);
  }

  @Post(':id/claim')
  async claim(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    // está com outra pessoa e quem pede tem `conversations.take_over`: assume direto
    const assumida = await this.assignment.takeOver(u.tenantId, id, u);
    if (assumida) return assumida;
    // fila travada: atendente não puxa (docs/fila-de-atendimento.md#quem-pode-puxar)
    await this.conversations.assertQueueAllows(u.tenantId, u);
    // feedback pendente que trava (docs/feedback-de-atendimento.md#trava): dá ciência antes de pegar outro
    await this.assignment.assertNoBlockingReviews(u.tenantId, u.id, id);
    return this.assignment.claim(u.tenantId, id, u);
  }

  /** Quem abriu a conversa leu as notas internas endereçadas a ele (docs/notas-internas.md#leitura). */
  @Post(':id/notes/read')
  readNotes(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.notes.readNotes(u.tenantId, u.id, id);
  }

  /** Quem pode receber a transferência desta conversa (mesmo número/filial ou acesso a ele). */
  @Get(':id/transfer-targets')
  transferTargets(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.assignment.transferTargets(u.tenantId, id);
  }

  @Post(':id/transfer')
  transfer(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: TransferDto) {
    return this.assignment.transfer(u.tenantId, id, dto.agentId, u);
  }

  /** Transferir para outro departamento: vai para a fila (Aguardando) dele. */
  @Patch(':id/department')
  department(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: DepartmentDto) {
    return this.assignment.setDepartment(u.tenantId, id, dto.departmentId ?? null, u);
  }

  @Post(':id/release')
  release(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.assignment.release(u.tenantId, id, u);
  }

  /**
   * Vagas de contato frio do número QR nas últimas 24 h (docs/envio.md#envio-frio) —
   * a tela mostra "restam N" antes do atendente esbarrar no limite. `null` no número oficial.
   */
  @Get('cold-quota')
  coldQuota(@CurrentUser() u: AuthUser, @Query('numberId') numberId = '') {
    if (!/^[0-9a-f-]{36}$/i.test(numberId)) throw new BadRequestException('numberId inválido');
    return this.conversations.coldQuota(u.tenantId, numberId);
  }

  @Get('counts')
  counts(@CurrentUser() u: AuthUser, @Query('numberId') numberId?: string, @Query('departmentId') departmentId?: string, @Query('ticket') ticket?: string) {
    // fora do DTO: valida aqui o mesmo formato do filtro da lista
    const dept = departmentId === 'none' || (departmentId && /^[0-9a-f-]{36}$/i.test(departmentId)) ? departmentId : undefined;
    const numeros = numberId && /^[0-9a-f-]{36}(,[0-9a-f-]{36}){0,49}$/i.test(numberId) ? numberId : undefined;
    return this.queries.counts(u.tenantId, u, numeros, dept, ticket === '1');
  }

  /** Figurinhas recentes da empresa para o seletor do campo de mensagem. */
  @Get('stickers')
  stickers(@CurrentUser() u: AuthUser) {
    return this.messageActions.recentStickers(u.tenantId, u);
  }

  @Get(':id')
  one(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.conversations.one(u.tenantId, id);
  }

  @Get(':id/messages')
  async messages(@CurrentUser() u: AuthUser, @Param('id') id: string, @Query('cursor') cursor?: string, @Query('after') after?: string, @Query('until') until?: string) {
    // `until` (e `after`): um atendimento só — auditoria a partir do relatório
    if (until) {
      const fim = new Date(until);
      const ini = after ? new Date(after) : null;
      if (Number.isNaN(fim.getTime()) || (ini && Number.isNaN(ini.getTime()))) throw new BadRequestException('Período inválido');
      return this.queries.messagesInWindow(u.tenantId, id, ini, fim);
    }
    const page = await this.queries.messages(u.tenantId, id, cursor);
    // chegou ao começo do que temos: completa a página com o histórico guardado no provider
    // (docs/historico-de-mensagens.md). Rolar mais para cima continua de onde parou.
    if (page.length >= MESSAGES_PAGE) return page;
    const imported = await this.history.syncOlder(u.tenantId, id, MESSAGES_PAGE - page.length);
    return imported ? this.queries.messages(u.tenantId, id, cursor) : page;
  }

  /** Histórico do atendimento: quem assumiu, transferiu, encerrou e quando. */
  @Get(':id/events')
  events(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.queries.events(u.tenantId, id);
  }

  @Post(':id/messages')
  async send(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: SendDto) {
    // mediaKey só pode apontar para o storage do próprio tenant
    if (dto.mediaKey && !dto.mediaKey.startsWith(`media/${u.tenantId}/`)) throw new BadRequestException('mediaKey inválida');
    if (dto.template) {
      // janela expirada no composer: o template é conferido na Meta no número DA CONVERSA
      // número de ENVIO: depois de trocar, o template é o do número novo (docs/troca-de-numero.md)
      const conv = await this.prisma.conversation.findFirstOrThrow({ where: { id, tenantId: u.tenantId }, select: { contactId: true } });
      const canal = await this.conversations.channelNumberOf(u.tenantId, id);
      if (canal.provider !== 'meta') throw new BadRequestException('Template só existe na API oficial (Meta).');
      const definition = await this.numbers.template(canal.id, dto.template.name, dto.template.language);
      const { systemMedia: _m, ...msg } = await this.conversations.templateMessage(u.tenantId, conv.contactId, definition, dto.template, { agentName: u.name });
      return this.conversations.send(u.tenantId, u, id, { ...msg, expectedNumberId: dto.expectedNumberId, idempotencyKey: dto.idempotencyKey });
    }
    if (dto.pixKeyId) {
      const k = await this.prisma.pixKey.findFirst({ where: { id: dto.pixKeyId, tenantId: u.tenantId } });
      if (!k) throw new NotFoundException('Chave Pix não encontrada');
      // cartão no painel só quando ele sai de fato como cartão — senão o atendente via um botão
      // "Copiar chave Pix" que o contato não tem
      const { content, ...pix } = pixMessage(k);
      return this.conversations.send(u.tenantId, u, id, { type: 'text', ...pix, ...(env.EVOLUTION_PIX_BUTTON && { content }), simulateTypingChars: pix.text.length, expectedNumberId: dto.expectedNumberId, idempotencyKey: dto.idempotencyKey });
    }
    const { pixKeyId: _pix, ...rest } = dto;
    return this.conversations.send(u.tenantId, u, id, { ...rest, template: undefined });
  }

  @Post(':id/messages/:messageId/resend')
  resend(@CurrentUser() u: AuthUser, @Param('messageId') messageId: string) {
    return this.conversations.resend(u.tenantId, messageId);
  }

  /**
   * Reação do atendente a uma mensagem (emoji vazio = retirar). Só grava depois que o provider
   * aceitou: reação que aparece no painel e não chegou no celular do contato engana quem atende.
   */
  @Post(':id/messages/:messageId/react')
  async react(@CurrentUser() u: AuthUser, @Param('id') id: string, @Param('messageId') messageId: string, @Body() dto: ReactDto) {
    const alvo = await this.messageActions.reactionTarget(u.tenantId, u, id, messageId);
    await this.numbers.react(alvo.numberId, { to: alvo.to, targetExternalId: alvo.targetExternalId, targetFromMe: alvo.targetFromMe, emoji: dto.emoji });
    return this.messageActions.setReaction(u.tenantId, alvo.messageId, { fromMe: true, emoji: dto.emoji, at: new Date() });
  }

  /**
   * Apagar mensagem (docs/apagar-mensagens.md). Enviada por nós e dentro do prazo: pede ao
   * provider "apagar para todos"; se ele não tiver a operação (Meta) ou recusar, apaga só no
   * painel e devolve `notice` para a tela avisar. A mensagem nunca some: vira "apagada por X".
   */
  @Delete(':id/messages/:messageId')
  async deleteMessage(@CurrentUser() u: AuthUser, @Param('id') id: string, @Param('messageId') messageId: string) {
    const plan = await this.messageActions.deletionPlan(u.tenantId, u, id, messageId);
    let forEveryone = false;
    let notice = plan.notice;
    if (plan.revoke) {
      try {
        forEveryone = await this.numbers.revoke(plan.revoke.numberId, { to: plan.revoke.to, externalId: plan.revoke.externalId });
        if (!forEveryone) notice = DELETE_NOTICE.unsupported;
      } catch (err) {
        notice = DELETE_NOTICE.refused(err instanceof Error ? err.message : String(err));
      }
    }
    return this.messageActions.markDeleted(u.tenantId, u, plan, { forEveryone, notice });
  }

  /**
   * Editar mensagem de texto enviada pelo número, de qualquer origem (docs/editar-mensagens.md). Enviada: edita no WhatsApp do
   * contato primeiro (Evolution, até 15 min) e só grava se o provider aceitar — texto novo no
   * painel que não chegou ao contato engana quem atende. Na fila: só troca o texto.
   */
  @Patch(':id/messages/:messageId')
  @RequirePermission('conversations.edit_message')
  async editMessage(@CurrentUser() u: AuthUser, @Param('id') id: string, @Param('messageId') messageId: string, @Body() dto: EditMessageDto) {
    const plan = await this.messageActions.editPlan(u.tenantId, u, id, messageId, dto.text);
    if (plan.provider) {
      try {
        const ok = await this.numbers.editMessage(plan.provider.numberId, { ...plan.provider, text: dto.text.trim() });
        if (!ok) throw new UnprocessableEntityException('Este número não permite editar mensagens enviadas.');
      } catch (err) {
        if (err instanceof UnprocessableEntityException) throw err;
        throw new UnprocessableEntityException(`O WhatsApp recusou a edição: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return this.messageActions.markEdited(u.tenantId, u, plan, dto.text);
  }

  /** Conteúdo original de uma mensagem apagada — só para quem audita. */
  @Get(':id/messages/:messageId/original')
  @RequirePermission('conversations.view_deleted')
  deletedOriginal(@CurrentUser() u: AuthUser, @Param('id') id: string, @Param('messageId') messageId: string) {
    return this.messageActions.deletedOriginal(u.tenantId, id, messageId);
  }

  /**
   * Link novo do arquivo da mensagem, pedido no clique. O link que veio com a lista vence em ~1 h;
   * com a conversa aberta por mais tempo, abrir/baixar dava "Link expirado ou inválido".
   * `download=1` = força o download com o nome original (`Content-Disposition`).
   */
  @Get(':id/messages/:messageId/media')
  mediaLink(@CurrentUser() u: AuthUser, @Param('id') id: string, @Param('messageId') messageId: string, @Query('download') download?: string) {
    return this.messageActions.mediaLink(u.tenantId, id, messageId, download === '1' || download === 'true');
  }

  /** Excluir a conversa inteira (só no painel; o contato fica e uma nova nasce se ele escrever). */
  @Delete(':id')
  @RequirePermission('conversations.delete_conversation')
  deleteConversation(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.messageActions.deleteConversation(u.tenantId, u, id);
  }

  /** Limpar o histórico da conversa (só no painel; a conversa continua existindo). */
  @Delete(':id/messages')
  @RequirePermission('conversations.delete_chat')
  clearHistory(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.messageActions.clearHistory(u.tenantId, u, id);
  }

  /**
   * Encaminha a mensagem para outras conversas. Cada destino é um envio normal (quota, janela
   * da Meta, posse); o que falhar num destino volta em `failed` sem derrubar os outros.
   */
  @Post(':id/messages/:messageId/forward')
  forward(@CurrentUser() u: AuthUser, @Param('id') id: string, @Param('messageId') messageId: string, @Body() dto: ForwardDto) {
    return this.conversations.forward(u.tenantId, u, id, messageId, dto.targetConversationIds);
  }

  @Patch(':id/status')
  async status(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: StatusDto) {
    // contato isento (docs/contatos-isentos.md): encerra sem resultado, sem pesquisa e fora dos
    // relatórios — como o interno, mas sem exigir a permissão (a marca já foi decidida antes)
    const isento = dto.status === 'closed' && !dto.internal && !!(await this.prisma.conversation.findFirst({ where: { id, tenantId: u.tenantId }, select: { ticketExempt: true } }))?.ticketExempt;
    if (isento) Object.assign(dto, { outcome: 'none', value: undefined, items: undefined, products: undefined, notes: undefined, surveyId: null });
    const interno = dto.status === 'closed' && !!dto.internal;
    if (interno) assertCanCloseInternal(u);
    else if (dto.status === 'closed' && !isento) {
      const s = await this.prisma.tenantSettings.findUnique({ where: { tenantId: u.tenantId }, select: { requireSaleValue: true, salesEnabled: true, wonLabel: true, lostLabel: true } });
      // sem venda (empresa de atendimento): o resultado continua obrigatório, mas valor, itens e
      // observação de venda não existem — descartados aqui para nenhum caminho gravar venda
      if (s && !s.salesEnabled) Object.assign(dto, { value: undefined, items: undefined, products: undefined, notes: undefined });
      const pago = dto.outcome === 'won' && s?.salesEnabled !== false ? (await this.lifecycle.pagosAbertos(id)).total : 0;
      assertOutcome(dto, (s?.requireSaleValue ?? true) && s?.salesEnabled !== false, s ? { won: s.wonLabel, lost: s.lostLabel } : undefined, pago);
    }
    // pesquisa: conferida ANTES de encerrar (id inválido não pode fechar sem ela). Interno não tem
    const pesquisa = dto.status === 'closed' && !interno && !isento ? await this.surveys.resolve(u.tenantId, dto.surveyId) : null;
    // consultor do atendimento: o dono antes de encerrar (gerente encerrando pelo time não leva a nota)
    const dono = pesquisa ? await this.prisma.conversation.findFirst({ where: { id, tenantId: u.tenantId }, select: { assigneeId: true } }) : null;
    const conv = await this.lifecycle.setStatus(u.tenantId, id, dto.status, u.id, dto.status === 'closed' ? { outcome: dto.outcome ?? 'none', value: dto.value, tagIds: dto.tagIds, products: dto.products, items: dto.items, notes: dto.notes, closeReasonId: dto.closeReasonId, internal: interno } : undefined);
    // Fluxo de encerramento roda depois de fechar (a conversa reabre sozinha se ele falar).
    // Sem escolha no modal, vale o fluxo padrão configurado — é o caso comum: pesquisa de
    // satisfação que precisa sair em TODO encerramento, e depender de alguém lembrar de
    // escolher na hora é o mesmo que não existir.
    // O padrão do desfecho (Comprou/Não comprou) ganha do geral. `null` explícito
    // é "Nenhum" escolhido no modal — não cai no padrão.
    if (dto.status === 'closed') {
      let fluxo = dto.flowId;
      // interno não tem resultado nem pesquisa padrão: só dispara o fluxo escolhido explicitamente
      if (fluxo === undefined && (interno || isento)) fluxo = null;
      if (fluxo === undefined) {
        const s = await this.prisma.tenantSettings.findUnique({ where: { tenantId: u.tenantId }, select: { onCloseFlowId: true, wonFlowId: true, lostFlowId: true } });
        const porDesfecho = dto.outcome === 'won' ? s?.wonFlowId : s?.lostFlowId;
        fluxo = porDesfecho ?? s?.onCloseFlowId ?? null;
      }
      // a pesquisa substitui o fluxo: o fluxo reabre a conversa para falar, e duas automações
      // perguntando ao mesmo tempo confundem o cliente (docs/pesquisa-de-satisfacao.md)
      // aviso de encerramento ao cliente (se ligado): antes da pesquisa, que é a última palavra.
      // Interno não avisa — é conversa da equipe, não atendimento
      if (!interno) await this.conversations.sendCloseNotice(u.tenantId, id, u.id);
      if (pesquisa) await this.surveys.sendOnClose(u.tenantId, id, pesquisa, dono?.assigneeId ?? u.id).catch(() => undefined);
      else if (fluxo) await this.flows.startOnClose(u.tenantId, id, fluxo).catch(() => undefined);
    }
    return conv;
  }

  /** Pausar o robô (fluxos) só nesta conversa. Interrompe o fluxo em andamento. */
  @Post(':id/bot/pause')
  @UseGuards(FeatureGuard)
  @RequireFeature('flows')
  pauseBot(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: BotPauseDto) {
    return this.flows.pauseBot(u.tenantId, id, u, dto.minutes ?? null);
  }

  @Post(':id/bot/resume')
  @UseGuards(FeatureGuard)
  @RequireFeature('flows')
  resumeBot(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.flows.resumeBot(u.tenantId, id, u);
  }

  @Patch(':id/tags')
  tags(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: TagsDto) {
    return this.conversationTags.setTags(u.tenantId, id, dto.tagIds);
  }

  /** Tag principal = coluna no Kanban. Arrastar o card e promover pílula caem aqui. */
  @Patch(':id/primary-tag')
  primaryTag(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: PrimaryTagDto) {
    return this.conversationTags.setPrimaryTag(u.tenantId, id, dto.tagId);
  }

  /** Ficha do contato: nome, e-mail, endereço e observações. */
  @Patch('contacts/:contactId')
  @RequirePermission('contacts.edit')
  updateContact(@CurrentUser() u: AuthUser, @Param('contactId') contactId: string, @Body() dto: ContactDto) {
    return this.conversations.updateContact(u.tenantId, contactId, dto);
  }

  @Patch('contacts/:contactId/tags')
  contactTags(@CurrentUser() u: AuthUser, @Param('contactId') contactId: string, @Body() dto: TagsDto) {
    return this.conversationTags.setContactTags(u.tenantId, contactId, dto.tagIds);
  }

  /**
   * Atendente digitando: `composing` (renovado pelo painel a cada ~2 s enquanto digita) mostra
   * "digitando…" ao contato; `paused` (parou, enviou, saiu) apaga. Só número QR, conversa
   * aberta e número conectado. Responde na hora.
   */
  @Post(':id/typing')
  @HttpCode(204)
  async typing(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: TypingDto) {
    const conv = await this.prisma.conversation.findFirst({
      where: { id, tenantId: u.tenantId, status: { not: 'closed' }, number: { provider: 'evolution', status: 'connected' } },
      select: { numberId: true, contact: { select: { phone: true } } },
    });
    if (conv) this.numbers.setTyping(conv.numberId, conv.contact.phone, dto.state ?? 'composing');
  }

  @Post(':id/read')
  async read(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const conv = await this.queries.markRead(u.tenantId, id);
    // abrir a conversa = estar olhando: assina o "digitando…" do contato, sem esperar o provider
    void this.prisma.contact.findUnique({ where: { id: conv.contactId }, select: { phone: true } })
      .then((c) => c && this.numbers.subscribePresence(conv.numberId, c.phone))
      .catch(() => undefined);
    return conv;
  }

  /** Marcar como não lida (a conversa toda ou a partir de uma mensagem). Só no painel. */
  @Patch(':id/unread')
  markUnread(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: UnreadDto) {
    return this.queries.markUnread(u.tenantId, id, dto.messageId);
  }
}

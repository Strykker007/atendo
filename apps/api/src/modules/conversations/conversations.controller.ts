import { BadRequestException, UnprocessableEntityException, Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ConversationsService } from './conversations.service';
import { ConversationQueryService, MESSAGES_PAGE } from './conversation-query.service';
import { DELETE_NOTICE, MessageActionsService } from './message-actions.service';
import { ConversationNotesService } from './conversation-notes.service';
import { ConversationTagsService } from './conversation-tags.service';
import { NumbersService } from '../whatsapp/numbers.service';
import { HistorySyncService } from './history-sync.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard, RequirePermission } from '../auth/permissions.guard';
import { ConversationScopeGuard } from './conversation-scope.guard';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { ConversationAssignmentService } from './conversation-assignment.service';
import { BulkCloseDto, ChannelDto, ContactDto, DepartmentDto, EditMessageDto, ForwardDto, ListDto, NoteDto, PrimaryTagDto, ReactDto, SendDto, StartDto, StatusDto, TagsDto, TransferDto, TypingDto, UnreadDto } from './conversations.dto';
import { ConversationCommandsService } from './conversation-commands.service';
import { GroupMembersService } from './group-members.service';

@Controller('conversations')
@UseGuards(JwtAuthGuard, PermissionsGuard, ConversationScopeGuard)
export class ConversationsController {
  constructor(
    private readonly conversations: ConversationsService,
    private readonly assignment: ConversationAssignmentService,
    private readonly numbers: NumbersService,
    private readonly history: HistorySyncService,
    private readonly messageActions: MessageActionsService,
    private readonly notes: ConversationNotesService,
    private readonly conversationTags: ConversationTagsService,
    private readonly queries: ConversationQueryService,
    private readonly svc: ConversationCommandsService,
    private readonly groupMembersSvc: GroupMembersService,
  ) {}

  @Get()
  list(@CurrentUser() u: AuthUser, @Query() q: ListDto) {
    return this.queries.list(u.tenantId, u, q);
  }

  @Post('bulk/close')
  bulkClose(@CurrentUser() u: AuthUser, @Body() dto: BulkCloseDto) {
    return this.svc.bulkClose(u, dto);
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

  @Post('start')
  start(@CurrentUser() u: AuthUser, @Body() dto: StartDto) {
    return this.svc.start(u, dto);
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

  /** Participantes do grupo para o @ do campo (docs/grupos.md#mencionar-pelo-painel); [] fora de grupo. */
  @Get(':id/group-members')
  groupMembers(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.groupMembersSvc.list(u.tenantId, id);
  }

  /** Histórico do atendimento: quem assumiu, transferiu, encerrou e quando. */
  @Get(':id/events')
  events(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.queries.events(u.tenantId, id);
  }

  @Post(':id/messages')
  send(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: SendDto) {
    return this.svc.send(u, id, dto);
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
  status(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: StatusDto) {
    return this.svc.status(u, id, dto);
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

  @Post(':id/typing')
  @HttpCode(204)
  typing(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: TypingDto) {
    return this.svc.typing(u, id, dto);
  }

  @Post(':id/read')
  read(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.read(u, id);
  }

  /** Marcar como não lida (a conversa toda ou a partir de uma mensagem). Só no painel. */
  @Patch(':id/unread')
  markUnread(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: UnreadDto) {
    return this.queries.markUnread(u.tenantId, id, dto.messageId);
  }
}

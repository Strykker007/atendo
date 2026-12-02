import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import type { MessageTemplate } from '@atendo/shared';
import { PrismaService } from '../../common/prisma/prisma.service';
import { UsageService } from '../billing/usage.service';
import { canUseNumber } from '../auth/number-scope';
import { phoneVariants } from './phone-variants';
import { canSeeDepartment } from '../auth/department-scope';
import { channelConversation, channelIdOf, lastInboundOn } from './channel';
import { may, type Viewer } from './conversation-viewer';
import { ConversationLifecycleService } from './conversation-lifecycle.service';
import { ConversationAssignmentService } from './conversation-assignment.service';
import { ConversationsService, inMetaWindow, type PhoneCheck, type TemplateOutbound, type TemplateValuesInput } from './conversations.service';

/**
 * Nova conversa pelo painel (disparo ativo): valida o contato e o número, abre ou reaproveita a
 * conversa, assume e envia a primeira mensagem ou template. Orquestra o núcleo de envio, a
 * atribuição e o ciclo de vida (docs/plano-arquitetura.md, Fase 2).
 */
@Injectable()
export class ConversationStartService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly usage: UsageService,
    private readonly conversations: ConversationsService,
    private readonly assignment: ConversationAssignmentService,
    private readonly lifecycle: ConversationLifecycleService,
  ) {}

  /**
   * Iniciar conversa pelo painel (disparo ativo): o atendente fala primeiro.
   *
   * Uma conversa por pessoa e número (ver `reopen.ts`): se já existe, é ela que recebe a
   * mensagem — encerrada volta como atendimento novo de quem iniciou. O envio em si é o `send`
   * normal (posse, quota, janela da Meta, ledger, fila com o ritmo do número); as checagens que
   * podem falhar rodam ANTES de criar/reabrir, para um envio recusado não deixar conversa
   * reaberta à toa.
   *
   * Meta: fora da janela de 24h (e contato novo) só sai template. `template.definition` vem do
   * controller já conferido na Meta; os valores podem ter `{{contact.first_name}}` etc.
   */
  async start(
    tenantId: string,
    author: Viewer,
    input: {
      numberId: string;
      contactId?: string;
      phone?: string;
      name?: string;
      text?: string;
      template?: TemplateValuesInput & { definition: MessageTemplate };
      idempotencyKey?: string;
    },
    checkPhone?: PhoneCheck,
  ) {
    if (!canUseNumber(author, input.numberId)) throw new ForbiddenException('Você não opera este número.');
    const number = await this.prisma.whatsAppNumber.findFirst({ where: { id: input.numberId, tenantId, isActive: true } });
    if (!number) throw new NotFoundException('Número não encontrado');
    // sem texto e sem template: só abre a conversa (nada é enviado) — docs/07-api.md › start
    const soAbrir = !input.template && !input.text?.trim();
    if (!soAbrir && number.status !== 'connected') throw new UnprocessableEntityException(`O número "${number.label}" está desconectado. Conecte-o em Números para enviar.`);
    if (input.template && number.provider !== 'meta') throw new BadRequestException('Template só existe na API oficial (Meta).');

    // contato: o escolhido na lista, ou pelo telefone digitado (reaproveita quem já existe)
    let contact = input.contactId ? await this.prisma.contact.findFirst({ where: { id: input.contactId, tenantId } }) : null;
    if (input.contactId && !contact) throw new NotFoundException('Contato não encontrado');
    if (!contact) {
      const phone = (input.phone ?? '').replace(/\D/g, '');
      if (phone.length < 10 || phone.length > 15) throw new BadRequestException('Telefone inválido. Use DDI + DDD + número (ex.: 5562999998888).');
      contact = (await this.prisma.contact.findFirst({ where: { tenantId, phone: { in: phoneVariants(phone) } } }))
        ?? (await this.prisma.contact.upsert({
          where: { tenantId_phone: { tenantId, phone } },
          create: { tenantId, phone, name: input.name?.trim() || null, ...(input.name?.trim() && { nameSource: 'manual' as const }) },
          update: {},
        }));
    }

    // o número escolhido já é (ou foi) canal de uma conversa do contato: é ela (docs/troca-de-numero.md)
    let conv = (await channelConversation(this.prisma, number, contact.id, { tenantId }))
      ?? (await this.prisma.conversation.findFirst({ where: { tenantId, contactId: contact.id, numberId: number.id }, orderBy: { lastMessageAt: 'desc' } }));
    // conversa existente num departamento que esta pessoa não vê: não pode virar porta dos fundos
    if (conv && !canSeeDepartment(author, conv.departmentId)) {
      throw new ConflictException({ code: 'other_department', message: 'Este contato já é atendido por um departamento que você não acessa neste número.' });
    }
    // isento: o dono não trava (o `send` passa a conversa para quem escreveu)
    // com `conversations.take_over` passa: o `send` assume a conversa
    if (conv && conv.status !== 'closed' && conv.assigneeId && conv.assigneeId !== author.id && !conv.ticketExempt && !may(author, 'conversations.take_over')) {
      const owner = await this.prisma.user.findUnique({ where: { id: conv.assigneeId }, select: { name: true } });
      throw new ConflictException({ code: 'already_assigned', conversationId: conv.id, message: `${owner?.name ?? 'Outro atendente'} já está atendendo este contato neste número.` });
    }
    if (soAbrir) {
      // conversa nova nasce com quem abriu (assumida), fora da fila: vazia na fila, outro pegaria.
      // Existente fica como está — encerrada continua encerrada até alguém reabrir ou escrever.
      if (!conv) {
        conv = await this.prisma.conversation.create({ data: { tenantId, numberId: number.id, contactId: contact.id, lastMessageAt: new Date(), departmentId: await this.conversations.departamentoPadrao(tenantId, number.defaultDepartmentId), ...(await this.conversations.novaConversaPorModo(tenantId, contact.phone, number.id)) } });
        await this.assignment.claim(tenantId, conv.id, author);
        return { conversationId: conv.id, status: 'in_progress' as const, message: null };
      }
      return { conversationId: conv.id, status: conv.status, message: null };
    }
    // janela do número ESCOLHIDO (a conversa pode estar enviando por outro)
    const janela = conv ? await lastInboundOn(this.prisma, conv, number.id) : null;
    if (number.provider === 'meta' && !input.template) {
      if (!inMetaWindow(janela)) throw new BadRequestException('Na API oficial só dá para falar primeiro com template aprovado (o contato não escreveu nas últimas 24h).');
    }
    // telefone sem WhatsApp: diz isso (e não "contato frio"), antes de criar/reabrir
    await this.conversations.assertHasWhatsApp(contact.id, number.id, contact.phone, checkPhone);
    // envio frio antes de criar/reabrir: recusado não pode deixar conversa reaberta à toa
    await this.conversations.assertColdAllowed({ tenantId, contactId: contact.id, numberId: number.id, lastInboundAt: janela, number }, author);
    const quota = await this.usage.canSend(tenantId, input.template ? 'templates' : 'messages', number.id);
    if (!quota.ok) throw new ForbiddenException(quota.reason);

    // template: variáveis do painel ({{contact.first_name}}…) resolvidas antes de ir para a Meta
    const agentName = input.template ? (await this.prisma.user.findUnique({ where: { id: author.id }, select: { name: true } }))?.name : undefined;
    const message: TemplateOutbound = input.template
      ? await this.conversations.templateMessage(tenantId, contact.id, input.template.definition, input.template, { agentName })
      : { type: 'text', text: input.text };

    if (!conv) {
      // nasce na fila sem dono: o `send` faz "responder = assumir" e põe em atendimento
      conv = await this.prisma.conversation.create({ data: { tenantId, numberId: number.id, contactId: contact.id, lastMessageAt: new Date(), departmentId: await this.conversations.departamentoPadrao(tenantId, number.defaultDepartmentId), ...(await this.conversations.novaConversaPorModo(tenantId, contact.phone, number.id)) } });
    } else if (conv.status === 'closed') {
      conv = await this.lifecycle.setStatus(tenantId, conv.id, 'in_progress', author.id);
    }
    // conversa achada pelo canal, enviando por outro número agora: passa a enviar pelo escolhido
    if (channelIdOf(conv) !== number.id) await this.conversations.aplicarCanal(conv.id, number.id, author.id);
    const { systemMedia: _m, ...msg } = message;
    const sent = await this.conversations.send(tenantId, author, conv.id, { ...msg, idempotencyKey: input.idempotencyKey });
    return { conversationId: conv.id, status: 'in_progress' as const, message: sent };
  }
}

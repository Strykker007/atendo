import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Conversation, WhatsAppNumber } from '@prisma/client';
import { messagePreview } from '@atendo/shared';
import type { InboundMessage } from '@atendo/shared';
import { PrismaService } from '../../common/prisma/prisma.service';
import { clip } from '../../common/clip';

/** jid de grupo do WhatsApp */
export const isGroupJid = (jid: string) => jid.endsWith('@g.us');

/**
 * Resposta a status com foto/vídeo: o tipo já entra na criação, sem a URL — é o que a tela lê
 * como "carregando" até o worker guardar a mídia (`attachQuotedMedia`) ou desistir (`quotedMediaFailed`).
 */
export const mimeDoStatusCitado = (msg: InboundMessage) =>
  msg.quotedFromStatus && msg.quotedMedia ? msg.quotedMedia.mimeType ?? (msg.quotedMedia.kind === 'video' ? 'video/mp4' : 'image/jpeg') : undefined;

/**
 * Peças comuns da entrada de mensagens: conteúdo/prévia da mensagem, citação, origem (anúncio),
 * departamento do número e marca de isenção. Saiu do InboundService (docs/plano-arquitetura.md, Fase 2).
 */
@Injectable()
export class InboundSupportService {
  constructor(
    private readonly prisma: PrismaService,
  ) {}

  /** Campos de conteúdo comuns às duas entradas (recebida e digitada no celular). */
  conteudo(msg: InboundMessage) {
    return {
      text: msg.text,
      mediaMime: msg.media?.mimeType,
      mediaName: msg.media?.fileName,
      content: msg.content ? (msg.content as unknown as Prisma.InputJsonValue) : undefined,
      forwarded: msg.forwarded ?? false,
      forwardingScore: msg.forwardingScore,
    };
  }

  previa(msg: InboundMessage) {
    return clip(messagePreview({ type: msg.type, text: msg.text, content: msg.content, mediaName: msg.media?.fileName }), 120);
  }

  /**
   * A citada pode não estar no banco (status/story, mensagem anterior à integração): aí fica só
   * o `quotedId`. Filtra pelo número: o mesmo `externalId` existe nos dois lados quando um
   * número nosso fala com outro, e a citada é a desta conversa.
   */
  async resolveQuoted(numberId: string, quotedExternalId?: string): Promise<string | null> {
    if (!quotedExternalId) return null;
    const q = await this.prisma.message.findFirst({ where: { numberId, externalId: quotedExternalId }, select: { id: true } });
    return q?.id ?? null;
  }

  originOf(r?: InboundMessage['referral']) {
    if (!r) return 'organic' as const;
    if (r.sourceType === 'ad') return 'ad' as const;
    if (r.sourceType === 'post') return 'post' as const;
    return 'link' as const;
  }

  /**
   * Lead de anúncio ganha a tag "Anúncio" automaticamente (criada por tenant se não existir),
   * e uma tag com o título do anúncio quando houver — assim "leads por campanha" sai direto do filtro/relatório.
   */
  async autoTagAd(conversationId: string, tenantId: string, headline?: string) {
    const names = ['Anúncio', ...(headline ? [`Anúncio: ${headline.slice(0, 32)}`] : [])];
    for (const name of names) {
      // nasce de transição (é do atendimento); se o cliente a tornou permanente, vai para o contato
      const tag = await this.prisma.tag.upsert({ where: { tenantId_name: { tenantId, name } }, create: { tenantId, name, color: '#f97316' }, update: {} });
      if (tag.kind === 'permanent') {
        const conv = await this.prisma.conversation.findUnique({ where: { id: conversationId }, select: { contactId: true } });
        if (conv) await this.prisma.contactTag.upsert({ where: { contactId_tagId: { contactId: conv.contactId, tagId: tag.id } }, create: { contactId: conv.contactId, tagId: tag.id }, update: {} });
        continue;
      }
      await this.prisma.conversationTag.upsert({ where: { conversationId_tagId: { conversationId, tagId: tag.id } }, create: { conversationId, tagId: tag.id }, update: {} });
    }
  }

  /**
   * A lista de isentos mudou desde a última mensagem (a tela já marca as conversas existentes,
   * isto cobre corrida e lista editada direto no banco). Contato isento só troca a marca: status,
   * dono e espera continuam (docs/contatos-isentos.md). Grupo (chat livre) sai da fila e de quem
   * atendia; deixando de ser livre, a conversa aberta sem dono volta para a fila.
   */
  /**
   * Departamento do número (docs/departamentos.md#departamento-do-número): conversa sem departamento
   * que entra por um número com departamento padrão ganha esse departamento. Quem já tem um (foi
   * transferida para outro setor) fica como está. Departamento desativado não entra.
   */
  async departamentoDoNumero(conv: Conversation, number: Pick<WhatsAppNumber, 'defaultDepartmentId'>) {
    if (conv.departmentId || !number.defaultDepartmentId) return conv;
    const ativo = await this.prisma.department.count({ where: { id: number.defaultDepartmentId, tenantId: conv.tenantId, isActive: true } });
    if (!ativo) return conv;
    return this.prisma.conversation.update({ where: { id: conv.id }, data: { departmentId: number.defaultDepartmentId } });
  }

  aplicarIsencao(conv: Conversation, isento: boolean, livre: boolean, freeReported = false) {
    return this.prisma.conversation.update({
      where: { id: conv.id },
      data: livre
        ? { ticketExempt: true, freeReported, assigneeId: null, awaitingSince: null }
        : { ticketExempt: isento, freeReported: false, ...(conv.status === 'in_progress' && !conv.assigneeId && { status: 'waiting' as const }) },
    });
  }
}

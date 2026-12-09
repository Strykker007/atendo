import { Injectable } from '@nestjs/common';
import type { Prisma, Message, MessageDirection, MessageType } from '@prisma/client';
import { DELETED_MESSAGE_LABEL, messagePreview, type MessageContent, type QuotedRef } from '@atendo/shared';
import { StorageService } from '../../common/storage/storage.service';

/** O que `present()` precisa para montar `quoted`. Use em todo create/update/find que vai para o navegador. */
export const MESSAGE_INCLUDE = {
  author: { select: { name: true } },
  quotedMessage: {
    select: { id: true, direction: true, type: true, text: true, mediaName: true, content: true, deletedAt: true, senderName: true, author: { select: { name: true } } },
  },
  // quem precisa ler a nota interna e se já leu (vazio em mensagem comum)
  noteReceipts: { select: { userId: true, userName: true, readAt: true }, orderBy: { createdAt: 'asc' } },
} satisfies Prisma.MessageInclude;

export type MessageRow = Message & {
  author?: { name: string } | null;
  noteReceipts?: { userId: string; userName: string; readAt: Date | null }[];
  quotedMessage?: { id: string; direction: MessageDirection; type: MessageType; text: string | null; mediaName: string | null; content: Prisma.JsonValue; deletedAt?: Date | null; senderName?: string | null; author: { name: string } | null } | null;
};

/**
 * Mensagem já pronta para o navegador: é o que sai por HTTP e por socket.
 *
 * `queueSeq` (BigInt) e `raw` ficam de fora de propósito — ver `present()`. O tipo existe
 * para o gateway exigir **isto**, e não a linha do Prisma: enquanto a assinatura aceitava
 * `Message`, qualquer coluna nova entrava no payload sem ninguém decidir.
 */
export type PresentedMessage = Omit<MessageRow, 'queueSeq' | 'raw'> & { quoted: QuotedRef | null; sentFrom: SentFrom | null };

/**
 * De onde saiu uma mensagem enviada sem atendente (`authorId` null): do celular/WhatsApp Web do
 * cliente (o provider manda `source` no eco) ou da automação (robô, fluxo, mensagem automática).
 * Sem isto o relatório chamava de "Automático" o que a portaria respondeu pelo celular.
 */
export type SentFrom = 'phone' | 'web' | 'device' | 'auto';
function sentFromOf(m: Pick<MessageRow, 'direction' | 'internal' | 'authorId' | 'raw'>): SentFrom | null {
  if (m.direction !== 'out' || m.internal || m.authorId) return null;
  const source = (m.raw as { source?: unknown } | null)?.source;
  if (typeof source !== 'string') return 'auto';
  return source === 'web' ? 'web' : source === 'android' || source === 'ios' ? 'phone' : 'device';
}

/**
 * Converte a linha do banco no que vai para o navegador (HTTP e socket): URL assinada da mídia,
 * citação, origem do envio, e nada de `raw`/`queueSeq`. Saiu do ConversationsService
 * (docs/plano-arquitetura.md, Fase 2): só depende do storage e é usado por vários módulos.
 */
@Injectable()
export class MessagePresenter {
  constructor(private readonly storage: StorageService) {}

  /**
   * Message.mediaUrl guarda a CHAVE no storage (privada). Antes de sair para o navegador
   * (HTTP ou socket) vira uma URL assinada e temporária.
   */
  present(m: MessageRow): PresentedMessage {
    // `queueSeq` é BigInt e **nada** que fala com o navegador sabe serializar: `JSON.stringify`
    // lança (a listagem virava 500) e o msgpack do adapter Redis também (o emit em tempo real
    // morria dentro do `ingestInbound`). `raw` é o payload cru do provider — não tem por que
    // sair daqui. Os dois ficam de fora explicitamente para o spread não os trazer de volta.
    const { queueSeq: _queueSeq, raw: _raw, ...rest } = m;
    const sentFrom = sentFromOf(m);
    if (m.deletedAt) {
      // Apagada: o original continua no banco (auditoria) e NÃO sai daqui — nem por socket,
      // que vai para a sala do tenant inteiro. Quem tem `conversations.view_deleted` lê por
      // `deletedOriginal()`. Reação e citação também saem: as duas carregam pedaço do conteúdo.
      return { ...rest, text: null, transcript: null, transcriptWords: null, mediaUrl: null, mediaMime: null, mediaName: null, content: null, reactions: null, error: null, quotedId: null, quotedMessageId: null, quotedPreview: null, quotedMediaUrl: null, quotedMediaMime: null, quotedMessage: null, quoted: null, sentFrom };
    }
    const mediaUrl = m.mediaUrl && !m.mediaUrl.startsWith('http') ? this.storage.signedUrl(m.mediaUrl) : m.mediaUrl;
    return { ...rest, mediaUrl, quoted: this.quotedRef(m), sentFrom };
  }

  /**
   * Citação para a bolha. Com a citada no banco, usa os dados dela (e permite scroll-to);
   * sem ela (status/story, mensagem anterior à integração), cai no `quotedPreview` salvo.
   */
  private quotedRef(m: MessageRow): QuotedRef | null {
    if (!m.quotedId) return null;
    const q = m.quotedMessage;
    return {
      messageId: q?.id ?? m.quotedMessageId ?? null,
      externalId: m.quotedId,
      direction: q?.direction ?? null,
      type: q?.type ?? null,
      preview: (q?.deletedAt ? DELETED_MESSAGE_LABEL : q ? messagePreview({ type: q.type, text: q.text, content: q.content as unknown as MessageContent | null, mediaName: q.mediaName }) : m.quotedPreview)?.slice(0, 120) ?? null,
      // enviada pelo painel: nome do atendente. Recebida: quem escreveu no grupo, ou null e o
      // front usa o nome do contato.
      authorName: q?.direction === 'out' ? q.author?.name ?? null : q?.senderName ?? null,
      fromStatus: m.quotedFromStatus,
      mediaUrl: m.quotedMediaUrl ? this.storage.signedUrl(m.quotedMediaUrl) : null,
      mediaType: m.quotedMediaMime ? (m.quotedMediaMime.startsWith('video/') ? 'video' : 'image') : null,
    };
  }

  /**
   * Mesma ideia para a foto do contato: no banco fica a chave, para o navegador vai uma URL
   * assinada. Sem isto o `<img>` receberia a chave crua e não carregaria nada.
   */
  presentContact<T extends { contact?: { avatarUrl?: string | null } | null }>(row: T): T {
    const key = row.contact?.avatarUrl;
    if (!key || key.startsWith('http')) return row;
    return { ...row, contact: { ...row.contact, avatarUrl: this.storage.signedUrl(key) } } as T;
  }
}

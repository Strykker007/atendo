import { useMemo, useState } from 'react';
import { type TicketOrigin } from '@/components/tickets/NewTicketModal';
import { useConversationTickets, useTicketOptions, type ConversationTicket } from '@/lib/hooks';
import { useConversation, useHasFeature, useCan, type Message } from '@/lib/hooks';
import { messagePreview } from '@atendo/shared';
import { formatPhone } from '@/components/ui/PhoneInput';

/**
 * Tickets que nasceram desta conversa (docs/tickets.md#aberto-de-uma-conversa): lista, selo por
 * mensagem e o formulário de abrir. Extraído do ChatPane (docs/plano-arquitetura.md, Fase 2).
 */
export function useConversationTicketsState({ conv, conversationId }: { conv: ReturnType<typeof useConversation>['data']; conversationId: string | null }) {
  // tickets que nasceram desta conversa (docs/tickets.md#aberto-de-uma-conversa)
  const temTickets = useHasFeature('tickets').has;
  const podeAbrirTicket = useCan('tickets.create') && temTickets;
  const ticketsDaConversa = useConversationTickets(conversationId, temTickets);
  const [ticketDe, setTicketDe] = useState<TicketOrigin | null>(null);
  const ticketOpts = useTicketOptions(!!ticketDe);
  /** mensagem → tickets abertos a partir dela (selo na bolha) */
  const ticketsPorMensagem = useMemo(() => {
    const m = new Map<string, ConversationTicket[]>();
    for (const t of ticketsDaConversa.data ?? []) if (t.messageId) m.set(t.messageId, [...(m.get(t.messageId) ?? []), t]);
    return m;
  }, [ticketsDaConversa.data]);
  const abrirTicket = (msg?: Message) => conv && setTicketDe({
    conversationId: conv.id,
    contato: conv.contact.name ?? formatPhone(conv.contact.phone),
    ...(msg && { messageId: msg.id, trecho: messagePreview(msg) }),
  });
  return { abrirTicket, podeAbrirTicket, setTicketDe, ticketDe, ticketOpts, ticketsDaConversa, ticketsPorMensagem };
}

import { isFreeConversation } from '@atendo/shared';
import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../../common/prisma/prisma.service';
import { phoneVariants } from '../conversations/phone-variants';

/** "+55 (11) 99999-8888", "5511999998888@s.whatsapp.net" → só os dígitos. */
export function normalizeExemptPhone(raw: string) {
  return raw.split('@')[0].split(':')[0].replace(/\D/g, '');
}

/**
 * O telefone está na lista de isentos do cliente? Confere com e sem o nono dígito: o WhatsApp
 * entrega muitos celulares antigos sem ele, e o admin cadastra digitando com (docs/contatos-isentos.md).
 *
 * Outro número da PRÓPRIA conta também é isento, sem precisar cadastrar: é a equipe falando
 * entre os números da loja. Sem isto o robô de um responderia o outro, que responderia de volta.
 */
export async function isTicketExempt(prisma: PrismaService, tenantId: string, phone: string) {
  return (await exemptMode(prisma, tenantId, phone)) !== 'none';
}

export type ContactMode = 'none' | 'exempt' | 'free';
export type NumberAttendanceMode = 'normal' | 'exempt' | 'free' | 'free_reported';

/**
 * Soma a regra do contato (lista de isentos) com o modo do número (docs/contatos-isentos.md#modo-do-número):
 * vale o mais "livre" e o mais "sem relatório" dos dois. `freeReported` = conversa livre que ainda
 * conta no relatório (só quando nenhum dos dois pediu "sem relatório").
 */
export function combineModes(contact: ContactMode, number: NumberAttendanceMode = 'normal') {
  const livre = contact === 'free' || number === 'free' || number === 'free_reported';
  const semRelatorio = contact !== 'none' || number === 'exempt' || number === 'free';
  const modo: ContactMode = livre ? 'free' : semRelatorio ? 'exempt' : 'none';
  return { modo, freeReported: livre && !semRelatorio };
}

/** Regra do telefone na lista de isentos (e números da própria conta), sem olhar o número de entrada. */
async function contactMode(prisma: PrismaService, tenantId: string, phone: string): Promise<ContactMode> {
  const d = normalizeExemptPhone(phone);
  if (!d) return 'none';
  const variants = phoneVariants(d);
  const [listed, own] = await Promise.all([
    prisma.ignoredContact.findMany({ where: { tenantId, phone: { in: variants } }, select: { freeChat: true } }),
    prisma.whatsAppNumber.findFirst({ where: { tenantId, deletedAt: null, phone: { in: variants } }, select: { id: true } }),
  ]);
  if (listed.some((l) => l.freeChat)) return 'free';
  return listed.length || own ? 'exempt' : 'none';
}

/**
 * Como a conversa deste telefone, neste número, se comporta (docs/contatos-isentos.md):
 * - `modo`: `none` (atendimento comum), `exempt` (isento: segue a fila, sem relatório) ou `free`
 *   (conversa livre — sempre aberta, sem dono, ninguém encerra);
 * - `freeReported`: livre que conta no relatório (número em `free_reported`).
 * Sem `numberId`, só a lista de isentos vale.
 */
export async function conversationMode(prisma: PrismaService, tenantId: string, phone: string, numberId?: string | null) {
  const [c, n] = await Promise.all([
    contactMode(prisma, tenantId, phone),
    numberId ? prisma.whatsAppNumber.findFirst({ where: { id: numberId, tenantId }, select: { attendanceMode: true } }) : null,
  ]);
  return combineModes(c, n?.attendanceMode);
}

export async function exemptMode(prisma: PrismaService, tenantId: string, phone: string, numberId?: string | null): Promise<ContactMode> {
  return (await conversationMode(prisma, tenantId, phone, numberId)).modo;
}

/**
 * O que gravar numa conversa que JÁ existe para ela seguir o modo (depois de mexer na lista ou no
 * modo do número). `null` = já está certa.
 * - isento comum: só troca a marca. Status, dono e espera ficam;
 * - conversa livre: aberta e sem dono, inclusive as encerradas (ninguém mais encerra);
 * - deixou de ser livre: a conversa livre (aberta sem dono) volta para a fila.
 */
export function conversationPatchForMode(
  c: { status: string; assigneeId: string | null; ticketExempt: boolean; freeReported: boolean },
  m: { modo: ContactMode; freeReported: boolean },
) {
  const livreHoje = isFreeConversation(c);
  if (m.modo === 'free') {
    if (livreHoje && c.freeReported === m.freeReported) return null;
    return { ticketExempt: true, freeReported: m.freeReported, status: 'in_progress' as const, assigneeId: null, awaitingSince: null };
  }
  const isento = m.modo === 'exempt';
  if (c.ticketExempt === isento && !livreHoje && !c.freeReported) return null;
  return { ticketExempt: isento, freeReported: false, ...(livreHoje && { status: 'waiting' as const }) };
}

/**
 * Reaplica o modo às conversas que casam com `where` (contato saiu/entrou na lista, número mudou de
 * modo). Devolve as conversas alteradas para o chamador avisar o painel. Grupo fica de fora: é
 * sempre livre (docs/grupos.md).
 */
export async function reapplyMode(prisma: PrismaService, tenantId: string, where: Prisma.ConversationWhereInput) {
  const convs = await prisma.conversation.findMany({
    where: { AND: [where, { tenantId, contact: { isGroup: false } }] },
    select: { id: true, numberId: true, status: true, assigneeId: true, ticketExempt: true, freeReported: true, contact: { select: { phone: true } } },
  });
  const cache = new Map<string, Awaited<ReturnType<typeof conversationMode>>>();
  const alteradas = [];
  for (const c of convs) {
    const chave = `${c.numberId}|${c.contact.phone}`;
    let m = cache.get(chave);
    if (!m) cache.set(chave, (m = await conversationMode(prisma, tenantId, c.contact.phone, c.numberId)));
    const data = conversationPatchForMode(c, m);
    if (data) alteradas.push(await prisma.conversation.update({ where: { id: c.id }, data }));
  }
  return alteradas;
}

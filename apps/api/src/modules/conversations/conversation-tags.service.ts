import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ConversationsGateway } from './conversations.gateway';
import { conflictMap, resolveConflicts } from '../tags/conflicts';

/**
 * Tags da conversa e do contato: marcar, etapa (tag principal) e tags permanentes do contato.
 * Saiu do ConversationsService (docs/plano-arquitetura.md, Fase 2).
 */
@Injectable()
export class ConversationTagsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly gateway: ConversationsGateway,
  ) {}

  /**
   * Tags do atendimento. A principal (coluna no Kanban) sobrevive à troca enquanto continuar
   * na lista; se saiu — ou se ainda não havia — a primeira tag de coluna, na ordem do quadro,
   * assume. Sem isso, marcar uma etapa pelo chat não moveria o card.
   * Tag nova tira as opostas diretas dela (`tags/conflicts.ts`) — vale para quem chamar a API
   * sem passar pela tela.
   * Só tag de TRANSIÇÃO entra no atendimento; uma permanente que já estava (de antes da
   * separação dos tipos) pode continuar, mas não se coloca nova.
   */
  async setTags(tenantId: string, id: string, tagIds: string[]) {
    await this.prisma.conversation.findFirstOrThrow({ where: { id, tenantId } });
    // só tags deste tenant: o id vem do corpo da requisição
    const pedidas = await this.prisma.tag.findMany({
      where: { id: { in: [...new Set(tagIds)] }, tenantId },
      select: { id: true, isKanban: true, kind: true },
      orderBy: [{ position: 'asc' }, { name: 'asc' }],
    });
    await this.prisma.$transaction(async (tx) => {
      await this.lockConversation(tx, id);
      const antes = (await tx.conversationTag.findMany({ where: { conversationId: id }, select: { tagId: true } })).map((t) => t.tagId);
      // ordem do pedido (a última marcada vence), não a do Kanban
      const ordem = [...new Set(tagIds)].filter((t) => pedidas.some((p) => p.id === t && (p.kind === 'transition' || antes.includes(t))));
      const ficam = new Set(resolveConflicts(antes, ordem, await conflictMap(tx, ordem)));
      const validas = pedidas.filter((t) => ficam.has(t.id));
      const atual = await tx.conversationTag.findFirst({ where: { conversationId: id, isPrimary: true }, select: { tagId: true } });
      // etapa do atendimento é de transição (permanente-coluna vale pelo contato)
      const principal = atual && validas.some((t) => t.id === atual.tagId) ? atual.tagId : validas.find((t) => t.isKanban && t.kind === 'transition')?.id ?? null;
      await tx.conversationTag.deleteMany({ where: { conversationId: id } });
      await tx.conversationTag.createMany({ data: validas.map((t) => ({ conversationId: id, tagId: t.id, isPrimary: t.id === principal })) });
    });
    const conv = await this.prisma.conversation.findUniqueOrThrow({ where: { id }, include: { tags: { include: { tag: true } } } });
    // o Kanban e as outras telas abertas precisam ver a etapa mudar
    this.gateway.emitConversation(tenantId, conv);
    return conv;
  }

  /**
   * Troca a tag principal — é o "mover card" do Kanban. A antiga continua no atendimento,
   * rebaixada a secundária; a nova entra se ainda não estava. `null` tira da etapa.
   * Só tag de coluna (`isKanban`) pode ser principal: as outras não têm onde aparecer no quadro.
   *
   * Coluna PERMANENTE (docs/06-modelo-de-dados.md#tags): a tag vai para o contato — tirando a
   * outra permanente-coluna dele (o card só fica numa) e as opostas — e o atendimento perde a
   * etapa (senão a etapa, que tem prioridade, seguraria o card na coluna antiga). `null` ("Sem
   * etapa"): tira a etapa e as permanentes-coluna do contato; as demais tags dele ficam.
   */
  async setPrimaryTag(tenantId: string, id: string, tagId: string | null) {
    const conversa = await this.prisma.conversation.findFirstOrThrow({ where: { id, tenantId }, select: { contactId: true } });
    const tag = tagId ? await this.prisma.tag.findFirst({ where: { id: tagId, tenantId }, select: { isKanban: true, kind: true } }) : null;
    if (tagId) {
      if (!tag) throw new NotFoundException('Tag não encontrada');
      if (!tag.isKanban) throw new BadRequestException('Essa tag não é uma etapa do Kanban');
    }
    const colunasDoContato = { contactId: conversa.contactId, tag: { tenantId, isKanban: true, kind: 'permanent' as const } };
    await this.prisma.$transaction(async (tx) => {
      await this.lockConversation(tx, id);
      await tx.conversationTag.updateMany({ where: { conversationId: id, isPrimary: true }, data: { isPrimary: false } });
      if (!tagId) {
        await tx.contactTag.deleteMany({ where: colunasDoContato });
      } else if (tag!.kind === 'permanent') {
        const jaTinha = await tx.contactTag.count({ where: { contactId: conversa.contactId, tagId } });
        const opostas = jaTinha ? [] : [...((await conflictMap(tx, [tagId])).get(tagId) ?? [])];
        await tx.contactTag.deleteMany({ where: { OR: [{ ...colunasDoContato, tagId: { not: tagId } }, { contactId: conversa.contactId, tagId: { in: opostas } }] } });
        await tx.contactTag.upsert({ where: { contactId_tagId: { contactId: conversa.contactId, tagId } }, create: { contactId: conversa.contactId, tagId }, update: {} });
      } else {
        // mover o card para uma etapa que ainda não estava tira as opostas diretas dela
        const jaTinha = await tx.conversationTag.count({ where: { conversationId: id, tagId } });
        const opostas = jaTinha ? [] : [...((await conflictMap(tx, [tagId])).get(tagId) ?? [])];
        if (opostas.length) await tx.conversationTag.deleteMany({ where: { conversationId: id, tagId: { in: opostas } } });
        await tx.conversationTag.upsert({
          where: { conversationId_tagId: { conversationId: id, tagId } },
          create: { conversationId: id, tagId, isPrimary: true },
          update: { isPrimary: true },
        });
      }
    });
    const conv = await this.prisma.conversation.findUniqueOrThrow({ where: { id }, include: { tags: { include: { tag: true } } } });
    this.gateway.emitConversation(tenantId, conv);
    // tag do contato mudou: as outras conversas dele (e o quadro) também
    if (tag?.kind === 'permanent' || !tagId) {
      const outras = await this.prisma.conversation.findMany({ where: { contactId: conversa.contactId, id: { not: id } } });
      for (const c of outras) this.gateway.emitConversation(tenantId, c);
      this.gateway.emitKanban(tenantId);
    }
    return conv;
  }

  /**
   * Trava a linha da conversa até o fim da transação. Duas abas movendo o mesmo card ao mesmo
   * tempo, sem isto, podiam terminar com duas tags principais — o atendimento em duas colunas.
   */
  private async lockConversation(tx: Prisma.TransactionClient, id: string) {
    await tx.$queryRaw(Prisma.sql`SELECT 1 FROM "conversations" WHERE "id" = ${id} FOR UPDATE`);
  }

  /**
   * Tags da pessoa (valem para todas as conversas dela). Só tag PERMANENTE entra nova; uma de
   * transição que já estava no contato (de antes da separação dos tipos) pode continuar.
   */
  async setContactTags(tenantId: string, contactId: string, tagIds: string[]) {
    await this.prisma.contact.findFirstOrThrow({ where: { id: contactId, tenantId } });
    // só tags deste tenant, na ordem do pedido; tag nova tira as opostas diretas dela
    const doTenant = new Map((await this.prisma.tag.findMany({ where: { id: { in: [...new Set(tagIds)] }, tenantId }, select: { id: true, kind: true } })).map((t) => [t.id, t.kind]));
    await this.prisma.$transaction(async (tx) => {
      const antes = (await tx.contactTag.findMany({ where: { contactId }, select: { tagId: true } })).map((t) => t.tagId);
      const pedidas = [...new Set(tagIds)].filter((t) => doTenant.get(t) === 'permanent' || (doTenant.has(t) && antes.includes(t)));
      const ficam = resolveConflicts(antes, pedidas, await conflictMap(tx, pedidas));
      await tx.contactTag.deleteMany({ where: { contactId } });
      await tx.contactTag.createMany({ data: ficam.map((tagId) => ({ contactId, tagId })) });
    });
    const convs = await this.prisma.conversation.findMany({ where: { contactId } });
    for (const c of convs) this.gateway.emitConversation(tenantId, c);
    return this.prisma.contact.findUnique({ where: { id: contactId }, include: { tags: { include: { tag: true } } } });
  }
}

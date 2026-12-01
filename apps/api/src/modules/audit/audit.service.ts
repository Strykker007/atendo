import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';


export type AuditAction = 'conversation.closed_internal' | 'conversation.deleted';

/**
 * Auditoria imutável (`audit_logs`): só grava e lista — não existe rota de alterar nem de apagar.
 * Nome do ator e do contato são copiados na hora: o rastro não pode sumir quando o usuário é
 * excluído ou o contato renomeado. Ver docs/06-modelo-de-dados.md#encerramento-interno.
 */
@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  /** Uma linha por conversa. Sem try/catch: auditoria que engole o erro deixa o rastro plausível e incompleto. */
  async record(tenantId: string, action: AuditAction, actorId: string | null, items: { conversationId: string; data?: Prisma.InputJsonValue }[]) {
    if (!items.length) return;
    const [ator, convs] = await Promise.all([
      // super_admin "entrando como" o cliente não tem linha no tenant, mas tem nome
      actorId ? this.prisma.user.findUnique({ where: { id: actorId }, select: { name: true } }) : null,
      this.prisma.conversation.findMany({ where: { tenantId, id: { in: items.map((i) => i.conversationId) } }, select: { id: true, contact: { select: { id: true, name: true, phone: true } } } }),
    ]);
    const contato = new Map(convs.map((c) => [c.id, c.contact]));
    await this.prisma.auditLog.createMany({
      data: items.map((i) => {
        const c = contato.get(i.conversationId);
        return { tenantId, action, actorId, actorName: ator?.name ?? null, entityType: 'conversation', entityId: i.conversationId, contactId: c?.id ?? null, contactName: c ? c.name || c.phone : null, data: i.data };
      }),
    });
  }
}

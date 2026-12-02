import type { TagKind, Prisma } from '@prisma/client';
import { BadRequestException, NotFoundException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { type AuthUser } from '../auth/current-user.decorator';
import { ConversationsGateway } from '../conversations/conversations.gateway';
import { conflictPair } from './conflicts';
import { BulkCreateDto, BulkIdsDto, BulkUpdateDto, ConflictsDto, OrderDto, TagDto, KINDS } from './tags.dto';

type Flags = { kind?: TagKind; isKanban?: boolean; showOnWon?: boolean; showOnLost?: boolean };

/**
 * Encerramento é do atendimento: tag permanente nunca aparece nele. Coluna do Kanban ela pode
 * ser (classificação do contato — o card fica nela enquanto o atendimento não tiver etapa).
 */
function flagsDoTipo<T extends Flags>(d: T, kindAtual?: TagKind): T {
  const kind = d.kind ?? kindAtual;
  if (kind !== 'permanent') return d;
  if (d.showOnWon || d.showOnLost) throw new BadRequestException('Tag permanente não aparece no encerramento — use uma tag de transição.');
  return { ...d, showOnWon: false, showOnLost: false } as T;
}

/**
 * Virou permanente: deixa de ser etapa do atendimento (continua como tag nas conversas que já a
 * têm; se for coluna, passa a valer pelo contato) e perde as opostas do outro tipo (conflito só
 * vale entre tags do mesmo tipo).
 */
async function aoMudarTipo(tx: Prisma.TransactionClient, tenantId: string, ids: string[], kind: TagKind) {
  if (!ids.length) return;
  if (kind === 'permanent') await tx.conversationTag.updateMany({ where: { tagId: { in: ids }, isPrimary: true, tag: { tenantId } }, data: { isPrimary: false } });
  const outroTipo = { tenantId, kind: { not: kind } };
  await tx.tagConflict.deleteMany({ where: { OR: [{ tagId: { in: ids }, other: outroTipo }, { otherId: { in: ids }, tag: outroTipo }] } });
}

/** Regras das rotas de TagsController (docs/plano-arquitetura.md, Fase 1: controller só recebe e delega). */
@Injectable()
export class TagsService {
  constructor(private readonly prisma: PrismaService, private readonly gateway: ConversationsGateway) {}

  // na ordem do Kanban: é a mesma lista que monta as colunas
  // `?kind=` recorta um tipo; sem ele, todas (cada tela filtra pelo `kind`)
  async list(u: AuthUser, kind?: string) {
    const tags = await this.prisma.tag.findMany({
      where: { tenantId: u.tenantId, ...(KINDS.includes(kind as TagKind) && { kind: kind as TagKind }) },
      orderBy: [{ position: 'asc' }, { name: 'asc' }],
      include: { _count: { select: { conversations: true, contacts: true } }, conflictsA: { select: { otherId: true } }, conflictsB: { select: { tagId: true } } },
    });
    // o par é guardado uma vez só; a tela recebe as opostas de cada tag, dos dois lados
    return tags.map(({ conflictsA, conflictsB, ...t }) => ({ ...t, conflictIds: [...conflictsA.map((c) => c.otherId), ...conflictsB.map((c) => c.tagId)] }));
  }

  /**
   * Opostas desta tag ("Comprou" × "Não comprou"): marcar uma tira as outras do atendimento.
   * Substitui a lista inteira; o par vale nos dois sentidos. Só tags do tenant, sem ela mesma.
   */
  async setConflicts(u: AuthUser, id: string, dto: ConflictsDto) {
    const tag = await this.prisma.tag.findFirst({ where: { id, tenantId: u.tenantId }, select: { id: true, kind: true } });
    if (!tag) throw new NotFoundException('Tag não encontrada');
    // oposta só do mesmo tipo: uma tag do atendimento não tira a da pessoa (nem o contrário)
    const outras = await this.prisma.tag.findMany({ where: { tenantId: u.tenantId, kind: tag.kind, id: { in: [...new Set(dto.ids)].filter((x) => x !== id) } }, select: { id: true } });
    await this.prisma.$transaction([
      this.prisma.tagConflict.deleteMany({ where: { OR: [{ tagId: id }, { otherId: id }] } }),
      this.prisma.tagConflict.createMany({ data: outras.map((o) => conflictPair(id, o.id)), skipDuplicates: true }),
    ]);
    return { conflictIds: outras.map((o) => o.id) };
  }

  async create(u: AuthUser, dto: TagDto) {
    // tag nova entra como última coluna
    const last = await this.prisma.tag.aggregate({ where: { tenantId: u.tenantId }, _max: { position: true } });
    const tag = await this.prisma.tag.create({ data: { tenantId: u.tenantId, position: (last._max.position ?? -1) + 1, ...flagsDoTipo(dto) } });
    this.gateway.emitKanban(u.tenantId);
    return tag;
  }

  /**
   * Em massa (antes das rotas `:id`). Sempre filtrado pelo tenant: id de outro cliente no
   * payload simplesmente não casa. Mesmas regras do individual.
   */
  async bulkCreate(u: AuthUser, dto: BulkCreateDto) {
    // repetida no próprio lote: vale a primeira (com a cor dela)
    const porNome = new Map<string, string | undefined>();
    for (const i of dto.items) {
      const name = i.name.trim();
      if (name && !porNome.has(name)) porNome.set(name, i.color ?? dto.color);
    }
    const names = [...porNome.keys()];
    if (!names.length) return { created: 0, skipped: 0 };
    const last = await this.prisma.tag.aggregate({ where: { tenantId: u.tenantId }, _max: { position: true } });
    const start = (last._max.position ?? -1) + 1;
    flagsDoTipo(dto);
    const r = await this.prisma.tag.createMany({
      data: names.map((name, i) => ({ tenantId: u.tenantId, name, position: start + i, kind: dto.kind ?? 'transition', isKanban: dto.isKanban ?? false, showOnWon: dto.showOnWon ?? false, showOnLost: dto.showOnLost ?? false, ...(porNome.get(name) && { color: porNome.get(name) }) })),
      skipDuplicates: true,
    });
    this.gateway.emitKanban(u.tenantId);
    return { created: r.count, skipped: names.length - r.count };
  }

  async bulkUpdate(u: AuthUser, dto: BulkUpdateDto) {
    const { ids, ...pedido } = dto;
    const r = await this.prisma.$transaction(async (tx) => {
      // marcar encerramento numa seleção que tem permanente: só as de transição recebem
      const data = pedido.kind ? flagsDoTipo(pedido) : pedido;
      const marcaAtendimento = !pedido.kind && (pedido.showOnWon || pedido.showOnLost);
      const res = await tx.tag.updateMany({ where: { tenantId: u.tenantId, id: { in: ids }, ...(marcaAtendimento && { kind: 'transition' as const }) }, data });
      if (pedido.kind) await aoMudarTipo(tx, u.tenantId, ids, pedido.kind);
      // deixou de ser etapa: quem a tinha como principal volta para "Sem etapa" (continua como tag)
      if (data.isKanban === false) await tx.conversationTag.updateMany({ where: { tagId: { in: ids }, isPrimary: true, tag: { tenantId: u.tenantId } }, data: { isPrimary: false } });
      return res;
    });
    this.gateway.emitKanban(u.tenantId);
    return { updated: r.count };
  }

  /** Reordenar arrastando: `position` = índice na lista. Também é a ordem das colunas do Kanban. */
  async order(u: AuthUser, dto: OrderDto) {
    await this.prisma.$transaction(dto.ids.map((id, position) => this.prisma.tag.updateMany({ where: { id, tenantId: u.tenantId }, data: { position } })));
    this.gateway.emitKanban(u.tenantId);
    return { ok: true };
  }

  async bulkDelete(u: AuthUser, dto: BulkIdsDto) {
    const r = await this.prisma.tag.deleteMany({ where: { tenantId: u.tenantId, id: { in: dto.ids } } });
    this.gateway.emitKanban(u.tenantId);
    return { deleted: r.count };
  }

  async update(u: AuthUser, id: string, dto: Partial<TagDto>) {
    const atual = await this.prisma.tag.findFirst({ where: { id, tenantId: u.tenantId }, select: { kind: true } });
    if (!atual) throw new NotFoundException('Tag não encontrada');
    const data = flagsDoTipo(dto, atual.kind);
    const tag = await this.prisma.$transaction(async (tx) => {
      const t = await tx.tag.update({ where: { id, tenantId: u.tenantId }, data });
      if (data.kind && data.kind !== atual.kind) await aoMudarTipo(tx, u.tenantId, [id], data.kind);
      // deixou de ser etapa: quem a tinha como principal volta para "Sem etapa" (continua como tag)
      if (data.isKanban === false) await tx.conversationTag.updateMany({ where: { tagId: id, isPrimary: true }, data: { isPrimary: false } });
      return t;
    });
    this.gateway.emitKanban(u.tenantId);
    return tag;
  }

  async remove(u: AuthUser, id: string) {
    const tag = await this.prisma.tag.delete({ where: { id, tenantId: u.tenantId } });
    this.gateway.emitKanban(u.tenantId);
    return tag;
  }
}

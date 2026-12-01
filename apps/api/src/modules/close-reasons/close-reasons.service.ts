import { BadRequestException, Injectable, ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { type AuthUser } from '../auth/current-user.decorator';
import { CloseReasonDto, OrderDto, UpdateCloseReasonDto } from './close-reasons.dto';
export const select = { id: true, name: true, color: true, outcome: true, ignoreInReports: true, requiresTag: true, position: true, isActive: true } as const;


export const CLOSE_REASONS_MAX = 100;

/**
 * Regras do motivo no encerramento — usado pelo `ConversationsService` (individual e em massa).
 * Obrigatório quando há motivo ATIVO para o resultado: empresa sem lista (ou só com motivos do
 * outro resultado) encerra sem motivo, em vez de travar o atendimento. A empresa ainda pode
 * dispensar por resultado (`requireReasonOnWon` / `requireReasonOnLost`): aí o motivo é opcional.
 *
 * Encerramento interno (`internal`) só aceita motivo `ignoreInReports`, e o normal só aceita os
 * outros: é isso que impede quem não tem `conversations.close_internal` de tirar um atendimento
 * do relatório escolhendo o motivo interno direto pela API.
 */
@Injectable()
export class CloseReasonsService {
  constructor(private readonly prisma: PrismaService) {}

  async resolve(tenantId: string, outcome: 'won' | 'lost' | 'none' | undefined, closeReasonId?: string | null, internal = false) {
    if (!internal && (!outcome || outcome === 'none')) return null;
    const pool: Prisma.CloseReasonWhereInput = internal
      ? { tenantId, isActive: true, ignoreInReports: true }
      : { tenantId, isActive: true, ignoreInReports: false, outcome: { in: [outcome!, 'both'] } };
    if (closeReasonId) {
      const r = await this.prisma.closeReason.findFirst({ where: { ...pool, id: closeReasonId }, select: { id: true, name: true, requiresTag: true } });
      if (!r) throw new BadRequestException('Motivo inválido para este resultado.');
      return r;
    }
    if (await this.prisma.closeReason.count({ where: pool })) {
      const s = internal ? null : await this.prisma.tenantSettings.findUnique({ where: { tenantId }, select: { wonLabel: true, lostLabel: true, requireReasonOnWon: true, requireReasonOnLost: true } });
      // a empresa pode dispensar o motivo em cada resultado (Configurações → Atendimento → Encerramento)
      if (s && ((outcome === 'won' && !s.requireReasonOnWon) || (outcome === 'lost' && !s.requireReasonOnLost))) return null;
      const rotulo = internal ? 'Atendimento interno' : outcome === 'won' ? (s?.wonLabel ?? 'Comprou') : (s?.lostLabel ?? 'Não comprou');
      throw new BadRequestException({ code: 'close_reason_required', message: `Escolha o motivo do encerramento (“${rotulo}”).` });
    }
    return null;
  }

  // ---- rotas (vindas do controller, Fase 1 do docs/plano-arquitetura.md) ----
  list(u: AuthUser) {
    return this.prisma.closeReason.findMany({ where: { tenantId: u.tenantId }, orderBy: [{ position: 'asc' }, { name: 'asc' }], select });
  }

  async create(u: AuthUser, dto: CloseReasonDto) {
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('Dê um nome ao motivo');
    const total = await this.prisma.closeReason.count({ where: { tenantId: u.tenantId, isActive: true } });
    if (total >= CLOSE_REASONS_MAX) throw new BadRequestException(`Limite de ${CLOSE_REASONS_MAX} motivos ativos`);
    // nome de um motivo desativado: reativa em vez de duplicar (o histórico continua no mesmo id)
    const antigo = await this.prisma.closeReason.findFirst({ where: { tenantId: u.tenantId, name } });
    if (antigo) {
      if (antigo.isActive) throw new ConflictException('Já existe um motivo com esse nome');
      return this.prisma.closeReason.update({ where: { id: antigo.id }, data: { isActive: true, outcome: dto.outcome ?? 'both', ignoreInReports: dto.ignoreInReports ?? false, requiresTag: dto.requiresTag ?? false, ...(dto.color && { color: dto.color }) }, select });
    }
    return this.prisma.closeReason.create({ data: { tenantId: u.tenantId, name, outcome: dto.outcome ?? 'both', ignoreInReports: dto.ignoreInReports ?? false, requiresTag: dto.requiresTag ?? false, position: total, ...(dto.color && { color: dto.color }) }, select });
  }

  async order(u: AuthUser, dto: OrderDto) {
    await this.prisma.$transaction(dto.ids.map((id, position) => this.prisma.closeReason.updateMany({ where: { id, tenantId: u.tenantId }, data: { position } })));
    return { ok: true };
  }

  async update(u: AuthUser, id: string, dto: UpdateCloseReasonDto) {
    await this.findOrThrow(u.tenantId, id);
    const name = dto.name?.trim();
    if (name === '') throw new BadRequestException('Dê um nome ao motivo');
    return this.prisma.closeReason
      .update({ where: { id }, data: { ...(name && { name }), ...(dto.color && { color: dto.color }), ...(dto.outcome && { outcome: dto.outcome }), ...(dto.isActive !== undefined && { isActive: dto.isActive }), ...(dto.ignoreInReports !== undefined && { ignoreInReports: dto.ignoreInReports }), ...(dto.requiresTag !== undefined && { requiresTag: dto.requiresTag }) }, select })
      .catch((e) => {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException('Já existe um motivo com esse nome');
        throw e;
      });
  }

  /** Desativa (some do encerramento e do filtro de novos); histórico e relatório continuam com o nome. */
  async remove(u: AuthUser, id: string) {
    await this.findOrThrow(u.tenantId, id);
    await this.prisma.closeReason.update({ where: { id }, data: { isActive: false } });
    return { ok: true };
  }

  private async findOrThrow(tenantId: string, id: string) {
    if (!(await this.prisma.closeReason.findFirst({ where: { id, tenantId }, select: { id: true } }))) throw new NotFoundException('Motivo não encontrado');
  }
}

import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';


export const select = { id: true, name: true, color: true, outcome: true, ignoreInReports: true, requiresTag: true, position: true, isActive: true } as const;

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
}

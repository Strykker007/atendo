import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { normalizeRankingWeights, type WelcomeMessage, type WelcomeMode, welcomeForCompany } from '@atendo/shared';
import { Prisma as PrismaNS } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';

export interface SettingsUpdate {
  timezone?: string;
  attendanceActive?: boolean;
  welcomeFlowId?: string | null;
  closedFlowId?: string | null;
  onCloseFlowId?: string | null;
  wonFlowId?: string | null;
  lostFlowId?: string | null;
  requireSaleValue?: boolean;
  salesEnabled?: boolean;
  companyIsolation?: boolean;
  requireSignature?: boolean;
  budgetQuoteItems?: string;
  budgetQuoteEnabled?: boolean;
  requireReasonOnWon?: boolean;
  requireReasonOnLost?: boolean;
  rankingWeights?: Record<string, number> | null;
  wonLabel?: string;
  lostLabel?: string;
  defaultFlowId?: string | null;
  defaultFlowInactivityHours?: number;
  welcomeMessages?: WelcomeMessage[];
  welcomeMode?: WelcomeMode;
  welcomeEnabled?: boolean;
  welcomeByCompany?: Record<string, boolean>;
  secureMediaText?: string | null;
  publicLogoKey?: string | null;
  transferMessageEnabled?: boolean;
  transferMessageText?: string | null;
  departmentTransferMessageText?: string | null;
  closeMessageEnabled?: boolean;
  closeMessageText?: string | null;
  autoReassignWaiting?: boolean;
  autoReassignAssigned?: boolean;
  autoReassignBaseMinutes?: number;
  autoReassignMaxMinutes?: number;
  autoReassignMaxTimes?: number;
  releaseAwayEnabled?: boolean;
  releaseAwayMinutes?: number;
  autoDistribute?: boolean;
  autoDistributeMax?: number;
  autoDistributeLockClaim?: boolean;
}

export const OUTCOME_LABELS_DEFAULT = { won: 'Comprou', lost: 'Não comprou' } as const;

@Injectable()
export class TenantSettingsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Cria na primeira leitura — cliente novo não precisa configurar nada para funcionar. */
  get(tenantId: string) {
    return this.prisma.tenantSettings.upsert({ where: { tenantId }, create: { tenantId }, update: {} });
  }

  async update(tenantId: string, dto: SettingsUpdate) {
    const { welcomeMessages, welcomeByCompany, wonLabel, lostLabel, rankingWeights, secureMediaText, transferMessageText, departmentTransferMessageText, closeMessageText, ...rest } = dto;
    const data: Prisma.TenantSettingsUncheckedUpdateInput = {
      ...rest,
      ...(welcomeMessages && { welcomeMessages: (await this.ownCompanies(tenantId, welcomeMessages)) as unknown as Prisma.InputJsonValue }),
      ...(welcomeByCompany && { welcomeByCompany: (await this.ownCompanyMap(tenantId, welcomeByCompany)) as Prisma.InputJsonValue }),
      // pesos fora de 0–100 viram o limite; todos zero = padrão (normalizeRankingWeights)
      ...(rankingWeights !== undefined && { rankingWeights: rankingWeights === null ? PrismaNS.DbNull : (normalizeRankingWeights(rankingWeights) as unknown as Prisma.InputJsonValue) }),
      // apagar o nome volta ao padrão: resultado sem nome deixaria o botão do encerramento vazio
      ...(wonLabel !== undefined && { wonLabel: wonLabel.trim() || OUTCOME_LABELS_DEFAULT.won }),
      ...(lostLabel !== undefined && { lostLabel: lostLabel.trim() || OUTCOME_LABELS_DEFAULT.lost }),
      // frase vazia = volta à padrão
      ...(secureMediaText !== undefined && { secureMediaText: secureMediaText?.trim() || null }),
      ...(transferMessageText !== undefined && { transferMessageText: transferMessageText?.trim() || null }),
      ...(departmentTransferMessageText !== undefined && { departmentTransferMessageText: departmentTransferMessageText?.trim() || null }),
      ...(closeMessageText !== undefined && { closeMessageText: closeMessageText?.trim() || null }),
    };
    // teto abaixo da base não faz sentido (encurtaria o tempo na alta demanda): sobe para a base
    if (dto.autoReassignBaseMinutes !== undefined || dto.autoReassignMaxMinutes !== undefined) {
      const cur = await this.get(tenantId);
      const base = dto.autoReassignBaseMinutes ?? cur.autoReassignBaseMinutes;
      const max = dto.autoReassignMaxMinutes ?? cur.autoReassignMaxMinutes;
      if (max < base) data.autoReassignMaxMinutes = base;
    }
    if (dto.attendanceActive !== undefined) {
      // cada vez que liga/desliga é um período novo da faixa Fechado (a resposta sai de novo)
      const cur = await this.get(tenantId);
      if (cur.attendanceActive !== dto.attendanceActive) data.attendanceChangedAt = new Date();
    }
    await this.prisma.tenantSettings.upsert({ where: { tenantId }, create: { ...(data as Prisma.TenantSettingsUncheckedCreateInput), tenantId }, update: data });
    return this.get(tenantId);
  }

  /** Nome dos resultados do encerramento na empresa (mensagens de erro da API). */
  async outcomeLabels(tenantId: string) {
    const s = await this.prisma.tenantSettings.findUnique({ where: { tenantId }, select: { wonLabel: true, lostLabel: true } });
    return { won: s?.wonLabel || OUTCOME_LABELS_DEFAULT.won, lost: s?.lostLabel || OUTCOME_LABELS_DEFAULT.lost };
  }

  /** Fuso do cliente. Usado pela agenda, pelos fluxos e pelos relatórios. */
  /** unidade de outro cliente (ou apagada) numa boas-vindas vira "todas" — nunca some a mensagem */
  private async ownCompanies(tenantId: string, list: WelcomeMessage[]) {
    const ids = [...new Set(list.flatMap((w) => (w.companyId ? [w.companyId] : [])))];
    if (!ids.length) return list;
    const ok = new Set((await this.prisma.company.findMany({ where: { tenantId, id: { in: ids }, deletedAt: null }, select: { id: true } })).map((c) => c.id));
    return list.map((w) => (w.companyId && !ok.has(w.companyId) ? { ...w, companyId: null } : w));
  }
  private async ownCompanyMap(tenantId: string, map: Record<string, boolean>) {
    const own = new Set((await this.prisma.company.findMany({ where: { tenantId, id: { in: Object.keys(map) } }, select: { id: true } })).map((c) => c.id));
    return Object.fromEntries(Object.entries(map).filter(([id, v]) => own.has(id) && typeof v === 'boolean'));
  }

  async timezone(tenantId: string) {
    const s = await this.prisma.tenantSettings.findUnique({ where: { tenantId }, select: { timezone: true } });
    return s?.timezone || 'America/Sao_Paulo';
  }

  /**
   * Boas-vindas da vez: aleatória ou a próxima da fila (sequencial). O contador incrementa no
   * banco (atômico), então dois contatos chegando juntos não recebem a mesma no sequencial.
   */
  async nextWelcome(tenantId: string, numberId?: string): Promise<WelcomeMessage | null> {
    const s = await this.get(tenantId);
    // unidade do número: cada loja com as próprias boas-vindas (docs/horarios.md#boas-vindas-por-unidade)
    const companyId = numberId ? (await this.prisma.whatsAppNumber.findUnique({ where: { id: numberId }, select: { companyId: true } }))?.companyId ?? null : null;
    const list = welcomeForCompany({
      welcomeEnabled: s.welcomeEnabled,
      welcomeMessages: (s.welcomeMessages as unknown as WelcomeMessage[] | null) ?? [],
      welcomeByCompany: s.welcomeByCompany as Record<string, boolean> | null,
    }, companyId);
    if (!list.length) return null;
    if (s.welcomeMode !== 'sequential') return list[Math.floor(Math.random() * list.length)];
    const { welcomeCursor } = await this.prisma.tenantSettings.update({ where: { tenantId }, data: { welcomeCursor: { increment: 1 } }, select: { welcomeCursor: true } });
    return list[(welcomeCursor - 1) % list.length];
  }
}

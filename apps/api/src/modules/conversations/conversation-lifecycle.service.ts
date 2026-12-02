import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { ConversationEventType, ConversationOutcome, ConversationStatus } from '@prisma/client';
import { CloseReasonsService } from '../close-reasons/close-reasons.service';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ConversationsGateway } from './conversations.gateway';
import { numberFilter } from '../auth/number-scope';
import { departmentWhere } from '../auth/department-scope';
import { BOT_PAUSE_CLEAR } from './bot-pause';
import { clip } from '../../common/clip';
import { may, type Viewer } from './conversation-viewer';
import { LIVRE } from './conversation-selects';
import { recordConversationEvent as registrarEvento } from './conversation-events';

/**
 * Que nome dar à mudança de status. Reabrir é o caso que importa: sem ele, um atendimento
 * fechado e reaberto apareceria como dois encerramentos no relatório.
 */
const BOT_RESUMED_ON_CLOSE = 'atendimento encerrado';

export function tipoDaTransicao(de: ConversationStatus | null | undefined, para: ConversationStatus): ConversationEventType {
  if (para === 'closed') return 'closed';
  if (de === 'closed') return 'reopened';
  return para === 'in_progress' ? 'claimed' : 'released';
}

/**
 * Ciclo de vida do atendimento: mudar status (encerrar, reabrir), encerrar em massa, encerrar
 * pelo fluxo, transições do sistema e pausa do robô. Saiu do ConversationsService
 * (docs/plano-arquitetura.md, Fase 2). Não depende do envio: o aviso de encerramento continua no
 * ConversationsService (`sendCloseNotice`).
 */
@Injectable()
export class ConversationLifecycleService {
  private readonly log = new Logger(ConversationLifecycleService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly gateway: ConversationsGateway,
    private readonly closeReasons: CloseReasonsService,
    private readonly audit: AuditService,
  ) {}

  async setStatus(
    tenantId: string,
    id: string,
    status: ConversationStatus,
    userId: string,
    /**
     * `internal`: atendimento interno, fora dos relatórios — resultado `none`, sem venda, e vai
     * para a auditoria. Quem chama já conferiu `conversations.close_internal`.
     */
    outcome?: { outcome: ConversationOutcome; value?: number; tagIds?: string[]; products?: string; items?: { description?: string; value: number }[]; notes?: string; closeNote?: string; closeReasonId?: string | null; internal?: boolean },
  ) {
    const interno = status === 'closed' && !!outcome?.internal;
    if (interno) outcome = { outcome: 'none', tagIds: outcome!.tagIds, closeReasonId: outcome!.closeReasonId, internal: true };
    // pagamento confirmado neste atendimento: já é venda; o "Comprou" absorve, o "Não comprou" não vale
    const pagos = status === 'closed' && !interno ? await this.pagosAbertos(id) : { ids: [] as string[], total: 0 };
    if (pagos.ids.length && outcome?.outcome === 'lost') {
      const s = await this.prisma.tenantSettings.findUnique({ where: { tenantId }, select: { wonLabel: true } });
      throw new BadRequestException({ code: 'budget_paid', message: `Este atendimento tem pagamento confirmado (${pagos.total.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}). Encerre como “${s?.wonLabel ?? 'Comprou'}”.` });
    }
    // tags do encerramento: só as do tenant valem (id de outro cliente é ignorado em silêncio)
    const tagsFim = status === 'closed' ? await this.closingTags(tenantId, outcome?.tagIds) : [];
    // motivo: obrigatório quando há motivo ativo para o resultado (close-reasons.module.ts)
    const motivo = status === 'closed' ? await this.closeReasons.resolve(tenantId, outcome?.outcome, outcome?.closeReasonId, interno) : null;
    const nomesTags = tagsFim.map((t) => t.name).join(', ').slice(0, 500) || null;
    // venda em lista: o total é a soma dos itens, calculada aqui — não confia na conta do front
    // item só com valor (sem descrição) vale; linha vazia é descartada
    const itens = outcome?.outcome === 'won' ? outcome.items?.map((i) => ({ description: i.description?.trim() ?? '', value: Math.round(i.value * 100) / 100 })).filter((i) => i.description || i.value > 0) : undefined;
    if (itens?.length) {
      const total = Math.round(itens.reduce((a, i) => a + i.value * 100, 0)) / 100;
      const descricoes = itens.map((i) => i.description).filter(Boolean);
      outcome = { ...outcome!, value: total > 0 ? total : undefined, products: descricoes.length ? descricoes.join('; ').slice(0, 500) : outcome!.products };
    }
    // com orçamento pago, `value`/`items` são o que foi vendido A MAIS: o pago entra sozinho no total
    const adicional = outcome?.outcome === 'won' && outcome.value ? outcome.value : 0;
    const totalVenda = Math.round((adicional + (outcome?.outcome === 'won' ? pagos.total : 0)) * 100) / 100;
    // o desfecho só faz sentido ao encerrar; reabrir limpa, porque o atendimento continua
    const desfecho =
      status !== 'closed'
        ? { outcome: 'none' as const, outcomeValue: null, outcomeReason: null, outcomeAt: null, outcomeById: null }
        : outcome && outcome.outcome !== 'none'
          ? {
              outcome: outcome.outcome,
              outcomeValue: outcome.outcome === 'won' && totalVenda > 0 ? new Prisma.Decimal(totalVenda) : null,
              outcomeReason: motivo?.name ?? nomesTags,
              outcomeAt: new Date(),
              outcomeById: userId,
            }
          : {};

    const antes = await this.prisma.conversation.findFirst({ where: { id, tenantId }, select: { status: true, botPausedAt: true, ticketExempt: true } });
    // tags da conversa = do atendimento (transitórias): congeladas no evento e retiradas ao encerrar
    const transitorias = status === 'closed' ? await this.tagsDoAtendimento([id]) : new Map<string, { ids: string[]; stage: string | null }>();
    if (motivo?.requiresTag && !tagsFim.length && !transitorias.get(id)?.ids.length) {
      throw new BadRequestException({ code: 'close_reason_requires_tag', message: `O motivo “${motivo.name}” exige pelo menos uma tag no atendimento.` });
    }
    const conv = await this.prisma.conversation.update({
      where: { id, tenantId },
      data: {
        status,
        closedAt: status === 'closed' ? new Date() : null,
        // status mudou: o selo "respondida pelo celular" era daquele momento
        deviceReplyAt: null,
        // encerrar limpa a pausa do robô: o próximo atendimento começa normal
        ...(status === 'closed' && BOT_PAUSE_CLEAR),
        // reabrir em "in_progress" = quem reabriu assume; reabrir em "waiting" = volta para a fila
        ...(status === 'in_progress' && { assigneeId: userId }),
        ...(status === 'waiting' && { assigneeId: null }),
        ...desfecho,
        // último encerramento: sobrevive à reabertura (topo da conversa, aba Encerrado, filtro)
        ...(status === 'closed' && { lastClosedAt: new Date(), lastCloseOutcome: outcome?.outcome ?? 'none', lastCloseReasonId: motivo?.id ?? null }),
      },
    });
    // o desfecho vai copiado para o evento: reabrir limpa o da conversa, e o fechamento que
    // já entrou no relatório do mês não pode mudar depois
    const evento = await registrarEvento(this.prisma, {
      tenantId,
      conversationId: id,
      type: tipoDaTransicao(antes?.status, status),
      actorId: userId,
      fromStatus: antes?.status,
      toStatus: status,
      outcome: status === 'closed' ? (outcome?.outcome ?? 'none') : null,
      outcomeValue: conv.outcomeValue,
      reason: status === 'closed' ? (motivo?.name ?? nomesTags) : null,
      tagIds: tagsFim.map((t) => t.id),
      ...(status === 'closed' && {
        closeReasonId: motivo?.id ?? null,
        // observação livre só no resultado `lost` (interno já virou `none` acima)
        closeNote: outcome?.outcome === 'lost' ? outcome.closeNote?.trim().slice(0, 1000) || null : null,
        stageTagId: transitorias.get(id)?.stage ?? null,
        tagSnapshot: [...new Set([...(transitorias.get(id)?.ids ?? []), ...tagsFim.map((t) => t.id)])],
        // contato isento: encerra de verdade, mas fora dos relatórios (docs/contatos-isentos.md)
        ignoreInReports: interno || !!antes?.ticketExempt,
      }),
    });
    if (interno) await this.audit.record(tenantId, 'conversation.closed_internal', userId, [{ conversationId: id, data: { closeReasonId: motivo?.id ?? null, reason: motivo?.name ?? null } }]);
    if (status === 'closed') await this.limparTransitorias([id]);
    // o pagamento passa a fazer parte deste encerramento: a meta conta o encerramento, não os dois
    if (pagos.ids.length && outcome?.outcome === 'won') {
      await this.prisma.budget.updateMany({ where: { id: { in: pagos.ids }, closeEventId: null }, data: { closeEventId: evento.id } });
    }
    // venda: linha própria e imutável — é a base de conversão, ticket médio e desempenho por atendente.
    // Só o adicional: o orçamento pago já tem a linha dele (criada quando o pagamento caiu)
    if (status === 'closed' && outcome?.outcome === 'won' && adicional > 0) {
      const vendedor = (await this.prisma.user.findFirst({ where: { id: userId, tenantId }, select: { id: true } }))?.id ?? null;
      await this.prisma.sale.create({
        data: {
          tenantId,
          conversationId: id,
          contactId: conv.contactId,
          userId: vendedor,
          amount: new Prisma.Decimal(adicional),
          products: outcome.products?.trim() || null,
          items: itens?.length ? itens : undefined,
          notes: outcome.notes?.trim() || null,
          closedAt: conv.closedAt ?? new Date(),
        },
      });
    }
    if (status === 'closed' && antes?.botPausedAt) await registrarEvento(this.prisma, { tenantId, conversationId: id, type: 'bot_resumed', reason: BOT_RESUMED_ON_CLOSE });
    if (status === 'closed') await this.encerrarFluxosPausados([id]);
    this.gateway.emitConversation(tenantId, conv);
    return conv;
  }

  /**
   * Encerrar vários atendimentos numa tacada.
   *
   * Existe porque a fila de "Aguardando" acumula gente que nunca respondeu, e fechar uma por
   * uma é meia hora de cliques — na prática o atendente desistia e a fila virava ruído, o que
   * tira o sentido do próprio semáforo.
   *
   * O recorte de quem pode fechar o quê é feito **aqui**, não no guard: o guard olha
   * `:id` na rota e esta chamada traz uma lista no corpo. Então a cláusula repete as duas
   * regras da listagem — só números que a pessoa opera, e atendente comum só mexe no que é
   * dele ou está sem dono. Id de fora do recorte não dá erro, só não entra na conta; a
   * resposta diz quantos ficaram de fora para a tela poder avisar.
   *
   * Sem disparo de fluxo de propósito: um fluxo de encerramento aplicado a cinquenta conversas
   * é envio em massa, e isso tem (ou terá) tela própria, com limite diário e opt-out.
   */
  async closeMany(tenantId: string, viewer: Viewer, ids: string[], desfecho: { outcome: ConversationOutcome; tagIds?: string[]; closeReasonId?: string | null; internal?: boolean }) {
    const interno = !!desfecho.internal;
    if (interno) desfecho = { ...desfecho, outcome: 'none' };
    const pedidos = [...new Set(ids)];
    const escopo = numberFilter(viewer);
    let alvos = await this.prisma.conversation.findMany({
      where: {
        id: { in: pedidos },
        tenantId,
        // já encerrada não é erro nem reencerra: fechar duas vezes mudaria a data e estragaria
        // o tempo de atendimento no relatório
        status: { not: 'closed' },
        // conversa livre não tem atendimento para encerrar; aparece em "Atendendo" e entraria na seleção
        NOT: LIVRE,
        ...(escopo && { numberId: escopo }),
        // departamento e posse usam OR: cada um no seu item do AND para não se sobrescreverem
        AND: [departmentWhere(viewer) ?? {}, may(viewer, 'conversations.view_all') ? {} : { OR: [{ assigneeId: viewer.id }, { assigneeId: null }] }],
      },
      select: { id: true, status: true, botPausedAt: true, lastClosedAt: true, ticketExempt: true },
    });
    // com pagamento confirmado no atendimento, fica de fora: em massa não dá para absorver o
    // pagamento (valor é por conversa) e "Não comprou" com dinheiro recebido seria furo. Uma a uma
    let comPagamento = 0;
    if (!interno && alvos.length) {
      const pagos = await this.prisma.budget.findMany({ where: { conversationId: { in: alvos.map((a) => a.id) }, status: 'PAID', closeEventId: null }, select: { conversationId: true, paidAt: true } });
      const bloqueadas = new Set(pagos.filter((b) => { const a = alvos.find((x) => x.id === b.conversationId); return !a?.lastClosedAt || (b.paidAt && b.paidAt > a.lastClosedAt); }).map((b) => b.conversationId));
      comPagamento = bloqueadas.size;
      alvos = alvos.filter((a) => !bloqueadas.has(a.id));
    }
    if (!alvos.length) return { closed: 0, ignored: pedidos.length, withPayment: comPagamento };

    const idsAlvo = alvos.map((a) => a.id);
    const tagsFim = await this.closingTags(tenantId, desfecho.tagIds);
    const nomesTags = tagsFim.map((t) => t.name).join(', ').slice(0, 500) || null;
    const motivo = await this.closeReasons.resolve(tenantId, desfecho.outcome, desfecho.closeReasonId, interno);
    const transitorias = await this.tagsDoAtendimento(idsAlvo);
    const semTag = motivo?.requiresTag && !tagsFim.length ? idsAlvo.filter((id) => !transitorias.get(id)?.ids.length).length : 0;
    if (semTag) throw new BadRequestException({ code: 'close_reason_requires_tag', message: `O motivo “${motivo!.name}” exige tag: ${semTag} atendimento(s) selecionado(s) estão sem nenhuma. Escolha uma tag para aplicar a todos.` });
    // mesma razão do `registrar`: dono do sistema não tem linha em `users` deste tenant
    const ator = (await this.prisma.user.findFirst({ where: { id: viewer.id, tenantId }, select: { id: true } }))?.id ?? null;
    await this.prisma.conversation.updateMany({
      where: { id: { in: idsAlvo } },
      data: {
        status: 'closed',
        closedAt: new Date(),
        ...BOT_PAUSE_CLEAR,
        // valor de venda não entra em massa: ele é por conversa, e um número repetido em
        // cinquenta atendimentos inflaria o faturamento do relatório
        outcome: desfecho.outcome,
        outcomeReason: motivo?.name ?? nomesTags,
        outcomeAt: new Date(),
        outcomeById: viewer.id,
        lastClosedAt: new Date(),
        lastCloseOutcome: desfecho.outcome,
        lastCloseReasonId: motivo?.id ?? null,
      },
    });

    await this.prisma.conversationEvent.createMany({
      // "em massa" fica no registro: na auditoria, trinta encerramentos no mesmo segundo
      // precisam ser distinguíveis de trinta atendimentos de verdade
      data: alvos.map((a) => ({
        tenantId,
        conversationId: a.id,
        type: 'closed' as const,
        actorId: ator,
        fromStatus: a.status,
        toStatus: 'closed' as const,
        outcome: desfecho.outcome,
        reason: [motivo?.name ?? nomesTags, 'encerrado em massa'].filter(Boolean).join(' · '),
        tagIds: tagsFim.map((t) => t.id),
        closeReasonId: motivo?.id ?? null,
        stageTagId: transitorias.get(a.id)?.stage ?? null,
        tagSnapshot: [...new Set([...(transitorias.get(a.id)?.ids ?? []), ...tagsFim.map((t) => t.id)])],
        // contato isento: o encerramento existe (a conversa segue o fluxo), mas não é relatório
        ignoreInReports: interno || a.ticketExempt,
      })),
    });
    if (interno) await this.audit.record(tenantId, 'conversation.closed_internal', ator, idsAlvo.map((conversationId) => ({ conversationId, data: { closeReasonId: motivo?.id ?? null, reason: motivo?.name ?? null, bulk: true } })));
    await this.limparTransitorias(idsAlvo);
    const pausadas = alvos.filter((a) => a.botPausedAt);
    if (pausadas.length) {
      await this.prisma.conversationEvent.createMany({
        data: pausadas.map((a) => ({ tenantId, conversationId: a.id, type: 'bot_resumed' as const, reason: BOT_RESUMED_ON_CLOSE })),
      });
    }

    await this.encerrarFluxosPausados(idsAlvo);
    // cada conversa precisa ir pelo socket: quem está com o painel aberto vê a fila esvaziar
    const fechadas = await this.prisma.conversation.findMany({ where: { id: { in: idsAlvo } } });
    for (const c of fechadas) this.gateway.emitConversation(tenantId, c);
    this.log.log(`${fechadas.length} atendimento(s) encerrados em massa por ${viewer.id}`);
    return { closed: fechadas.length, ignored: pedidos.length - fechadas.length, withPayment: comPagamento };
  }

  /**
   * "Encerrar conversa" do fluxo com resultado (Comprou/Não comprou) — docs/fluxos.md#ação.
   * Conta nos relatórios como o encerramento do atendente: o evento e a venda vão em nome do
   * **dono da conversa** (ranking, metas, conversão); sem dono, ator nulo — entra no total da
   * empresa e fica fora do ranking. `viaFlow` marca no histórico que foi o robô.
   *
   * O robô não tem a quem perguntar: motivo inválido ou faltando, ou motivo que exige tag sem
   * tag, não trava — encerra assim mesmo e devolve avisos para o fluxo mandar à equipe. Não
   * dispara fluxo de encerramento nem pesquisa (o fluxo que encerrou já é a automação).
   */
  async closeByFlow(conversationId: string, d: { outcome: 'won' | 'lost'; value?: number | null; closeReasonId?: string | null; flowName: string }): Promise<string[]> {
    const avisos: string[] = [];
    const antes = await this.prisma.conversation.findUnique({ where: { id: conversationId }, select: { tenantId: true, status: true, assigneeId: true, botPausedAt: true } });
    if (!antes || antes.status === 'closed') return avisos;
    const tenantId = antes.tenantId;
    // empresa sem venda (atendimento): o valor do card não vira faturamento
    const vendas = (await this.prisma.tenantSettings.findUnique({ where: { tenantId }, select: { salesEnabled: true } }))?.salesEnabled ?? true;
    if (!vendas) d = { ...d, value: null };
    // pagamento confirmado: o robô não pode dar "Não comprou" — vira "Comprou" com o valor pago
    const pagos = await this.pagosAbertos(conversationId);
    if (pagos.ids.length && d.outcome === 'lost') {
      avisos.push(`Encerrar conversa: o atendimento tinha pagamento confirmado (${pagos.total.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}) e foi encerrado como venda, não como perda.`);
      d = { ...d, outcome: 'won', value: null, closeReasonId: null };
    }
    let motivo: { id: string; name: string; requiresTag: boolean } | null = null;
    try {
      motivo = await this.closeReasons.resolve(tenantId, d.outcome, d.closeReasonId);
    } catch {
      avisos.push(d.closeReasonId
        ? 'Encerrar conversa: o motivo escolhido não existe mais ou não vale para esse resultado. A conversa foi encerrada sem motivo.'
        : 'Encerrar conversa: a empresa exige motivo de encerramento e o card não tem um. A conversa foi encerrada sem motivo.');
    }
    const transitorias = await this.tagsDoAtendimento([conversationId]);
    if (motivo?.requiresTag && !transitorias.get(conversationId)?.ids.length) {
      avisos.push(`Encerrar conversa: o motivo “${motivo.name}” exige tag e o atendimento não tinha nenhuma. Use "Aplicar etiqueta" antes de encerrar.`);
    }
    const dono = antes.assigneeId ? (await this.prisma.user.findFirst({ where: { id: antes.assigneeId, tenantId }, select: { id: true } }))?.id ?? null : null;
    // `value` do card = adicional; o pago entra sozinho no total
    const adicional = d.outcome === 'won' && d.value ? d.value : 0;
    const total = Math.round((adicional + (d.outcome === 'won' ? pagos.total : 0)) * 100) / 100;
    const valor = total > 0 ? new Prisma.Decimal(total) : null;
    const agora = new Date();
    const conv = await this.prisma.conversation.update({
      where: { id: conversationId },
      data: {
        status: 'closed',
        closedAt: agora,
        ...BOT_PAUSE_CLEAR,
        outcome: d.outcome,
        outcomeValue: valor,
        outcomeReason: motivo?.name ?? null,
        outcomeAt: agora,
        outcomeById: dono,
        lastClosedAt: agora,
        lastCloseOutcome: d.outcome,
        lastCloseReasonId: motivo?.id ?? null,
      },
    });
    const evento = await registrarEvento(this.prisma, {
      tenantId,
      conversationId,
      type: tipoDaTransicao(antes.status, 'closed'),
      actorId: dono,
      fromStatus: antes.status,
      toStatus: 'closed',
      outcome: d.outcome,
      outcomeValue: valor,
      reason: motivo?.name ?? null,
      closeReasonId: motivo?.id ?? null,
      stageTagId: transitorias.get(conversationId)?.stage ?? null,
      tagSnapshot: transitorias.get(conversationId)?.ids ?? [],
      viaFlow: clip(d.flowName, 120),
    });
    await this.limparTransitorias([conversationId]);
    if (pagos.ids.length && d.outcome === 'won') await this.prisma.budget.updateMany({ where: { id: { in: pagos.ids }, closeEventId: null }, data: { closeEventId: evento.id } });
    if (adicional > 0) {
      await this.prisma.sale.create({ data: { tenantId, conversationId, contactId: conv.contactId, userId: dono, amount: new Prisma.Decimal(adicional), notes: `Venda registrada pelo fluxo “${d.flowName}”`.slice(0, 500), closedAt: agora } });
    }
    if (antes.botPausedAt) await registrarEvento(this.prisma, { tenantId, conversationId, type: 'bot_resumed', reason: BOT_RESUMED_ON_CLOSE });
    await this.encerrarFluxosPausados([conversationId]);
    this.gateway.emitConversation(tenantId, conv);
    return avisos;
  }

  /** `ignoreInReports`: encerramento do fluxo "fora dos relatórios" (docs/fluxos.md#ação) — vai congelado no evento */
  async setStatusSystem(conversationId: string, status: ConversationStatus, opts: { ignoreInReports?: boolean } = {}) {
    const antes = await this.prisma.conversation.findUnique({ where: { id: conversationId }, select: { status: true, botPausedAt: true } });
    if (status === 'closed' && antes?.status !== 'closed' && await this.reaberturaSilenciosa(conversationId)) {
      return this.fecharDeNovo(conversationId);
    }
    // quem atendeu de fato (antes de mudar o status): o último da equipe que respondeu neste atendimento
    const atendeu = status === 'closed' ? await this.quemAtendeu(conversationId) : null;
    const conv = await this.prisma.conversation.update({
      where: { id: conversationId },
      data: {
        status,
        closedAt: status === 'closed' ? new Date() : null,
        // status mudou: o selo "respondida pelo celular" era daquele momento
        deviceReplyAt: null,
        // encerrar limpa a pausa do robô: o próximo atendimento começa normal
        ...(status === 'closed' && BOT_PAUSE_CLEAR),
        ...(status === 'waiting' && { assigneeId: null }),
        // sair de encerrado começa outro atendimento: o desfecho do anterior fica congelado no
        // histórico, e deixá-lo aqui marcaria o atendimento novo como se já tivesse resultado
        ...(status !== 'closed' && { outcome: 'none' as const, outcomeValue: null, outcomeReason: null, outcomeAt: null, outcomeById: null }),
        // encerrado pela automação: último encerramento sem resultado nem motivo
        ...(status === 'closed' && { lastClosedAt: new Date(), lastCloseOutcome: 'none' as const, lastCloseReasonId: null }),
      },
    });
    const transitorias = status === 'closed' ? await this.tagsDoAtendimento([conversationId]) : null;
    // ator nulo: foi o fluxo, não uma pessoa — e a diferença importa na auditoria (o ranking não
    // conta). `targetId` = quem da equipe atendeu: o filtro de consultor do relatório traz o
    // atendimento dele que o robô fechou (docs/07-api.md › /reports/attendances). Só robô = nulo
    await registrarEvento(this.prisma, { tenantId: conv.tenantId, conversationId, type: tipoDaTransicao(antes?.status, status), fromStatus: antes?.status, toStatus: status, reason: 'automação', ...(atendeu && { targetId: atendeu }), ...(status === 'closed' && opts.ignoreInReports && { ignoreInReports: true }), ...(transitorias && { stageTagId: transitorias.get(conversationId)?.stage ?? null, tagSnapshot: transitorias.get(conversationId)?.ids ?? [] }) });
    if (status === 'closed') await this.limparTransitorias([conversationId]);
    if (status === 'closed' && antes?.botPausedAt) await registrarEvento(this.prisma, { tenantId: conv.tenantId, conversationId, type: 'bot_resumed', reason: BOT_RESUMED_ON_CLOSE });
    if (status === 'closed') await this.encerrarFluxosPausados([conversationId]);
    this.gateway.emitConversation(conv.tenantId, conv);
    return conv;
  }

  /** Tags escolhidas no encerramento, recortadas pelo tenant e na ordem do pedido. Só de transição: marcam o atendimento. */
  private async closingTags(tenantId: string, ids?: string[]) {
    const pedidos = [...new Set(ids ?? [])];
    if (!pedidos.length) return [];
    const tags = await this.prisma.tag.findMany({ where: { tenantId, kind: 'transition', id: { in: pedidos } }, select: { id: true, name: true } });
    return pedidos.map((id) => tags.find((t) => t.id === id)).filter((t): t is { id: string; name: string } => !!t);
  }

  /**
   * Tags do encerramento também entram na conversa: é por elas que a lista de "Encerradas" e o
   * relatório filtram. Soma às que já existem, sem mexer na principal (etapa do Kanban).
   * Quem chama emite a conversa pelo socket depois.
   */
  /**
   * Tags da conversa por conversa (ids) e a etapa do Kanban (principal) — o que o atendimento
   * tinha ao encerrar. Vai para o evento `closed` (`tagSnapshot`, `stageTagId`).
   */
  private async tagsDoAtendimento(conversationIds: string[]) {
    const rows = await this.prisma.conversationTag.findMany({ where: { conversationId: { in: conversationIds } }, select: { conversationId: true, tagId: true, isPrimary: true } });
    const out = new Map<string, { ids: string[]; stage: string | null }>();
    for (const r of rows) {
      const e = out.get(r.conversationId) ?? { ids: [], stage: null };
      e.ids.push(r.tagId);
      if (r.isPrimary) e.stage = r.tagId;
      out.set(r.conversationId, e);
    }
    return out;
  }

  /**
   * Tags TRANSITÓRIAS: as da conversa são do atendimento — inclusive a etapa do Kanban. Encerrou,
   * saem (já congeladas no evento): não faz sentido continuar "Em negociação" depois de concluído,
   * nem o atendimento seguinte herdar as do anterior. As permanentes são as do contato (📌).
   */
  private async limparTransitorias(conversationIds: string[]) {
    await this.prisma.conversationTag.deleteMany({ where: { conversationId: { in: conversationIds } } });
    // o card some do quadro (encerrado não fica em etapa)
    const t = await this.prisma.conversation.findFirst({ where: { id: { in: conversationIds } }, select: { tenantId: true } });
    if (t) this.gateway.emitKanban(t.tenantId);
  }

  /**
   * Encerrar o atendimento libera a pausa — e o fluxo congelado nela não pode ficar pendurado
   * esperando um "continuar" que não vai vir. (Run rodando/esperando é encerrado pelo próprio
   * motor no próximo passo, que vê a conversa fechada.)
   */
  private async encerrarFluxosPausados(conversationIds: string[]) {
    const r = await this.prisma.flowRun.updateMany({
      where: { conversationId: { in: conversationIds }, status: 'paused' },
      data: { status: 'stopped', endedAt: new Date(), error: 'conversa encerrada', pausedFrom: null },
    });
    if (r.count) await this.prisma.conversation.updateMany({ where: { id: { in: conversationIds } }, data: { activeFlowRunId: null } });
  }

  /**
   * Grava o que aconteceu com o atendimento.
   *
   * Não é try/catch de propósito: auditoria que engole o próprio erro é pior que auditoria
   * nenhuma, porque o relatório fica plausível e errado. Se não deu para registrar, a ação
   * falha e aparece.
   */
  /**
   * Último da equipe que mandou mensagem neste atendimento (desde o encerramento anterior).
   * Não é o dono da conversa: o dono fica de um atendimento para o outro, e atendimento que só o
   * robô respondeu não é de ninguém.
   */
  private async quemAtendeu(conversationId: string): Promise<string | null> {
    const conv = await this.prisma.conversation.findUnique({ where: { id: conversationId }, select: { tenantId: true } });
    if (!conv) return null;
    const anterior = await this.prisma.conversationEvent.findFirst({ where: { conversationId, type: 'closed' }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } });
    const m = await this.prisma.message.findFirst({
      where: { conversationId, direction: 'out', internal: false, author: { tenantId: conv.tenantId }, ...(anterior && { createdAt: { gt: anterior.createdAt } }) },
      orderBy: { createdAt: 'desc' },
      select: { authorId: true },
    });
    return m?.authorId ?? null;
  }

  /**
   * A conversa saiu de "encerrada" sem evento: o fluxo de encerramento (`startOnClose`, pesquisa /
   * pós-venda) ou o aviso ao contato reabriram só para falar. O último evento que mudou o status
   * ainda é o encerramento — o atendimento já foi contado e tem o desfecho de quem encerrou.
   */
  private async reaberturaSilenciosa(conversationId: string): Promise<boolean> {
    const ultimo = await this.prisma.conversationEvent.findFirst({ where: { conversationId, toStatus: { not: null } }, orderBy: { createdAt: 'desc' }, select: { toStatus: true } });
    return ultimo?.toStatus === 'closed';
  }

  /**
   * Fecha de novo depois do fluxo de encerramento **sem** registrar outro `closed` e sem tocar no
   * desfecho (`lastClose*`): antes (até 16/11/2026) cada encerramento com fluxo virava dois
   * atendimentos nos relatórios — 2.735 em 7 dias — e o segundo apagava o resultado e o motivo.
   */
  private async fecharDeNovo(conversationId: string) {
    const conv = await this.prisma.conversation.update({ where: { id: conversationId }, data: { status: 'closed', closedAt: new Date(), deviceReplyAt: null, ...BOT_PAUSE_CLEAR } });
    await this.encerrarFluxosPausados([conversationId]);
    this.gateway.emitConversation(conv.tenantId, conv);
    return conv;
  }

  /**
   * Orçamentos PAGOS deste atendimento que ainda não entraram num encerramento
   * (docs/orcamentos.md#venda). O pagamento já é venda do atendente desde que caiu; o
   * encerramento "Comprou" absorve (`closeEventId`) em vez de somar de novo, e "Não comprou" é
   * recusado — atendimento perdido com dinheiro recebido seria furo no relatório.
   * Só os pagos depois do encerramento anterior: pagamento antigo não entra num atendimento novo.
   */
  async pagosAbertos(conversationId: string) {
    const anterior = await this.prisma.conversationEvent.findFirst({ where: { conversationId, type: 'closed' }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } });
    const pagos = await this.prisma.budget.findMany({
      where: { conversationId, status: 'PAID', closeEventId: null, ...(anterior && { paidAt: { gt: anterior.createdAt } }) },
      select: { id: true, totalValue: true },
    });
    const total = Math.round(pagos.reduce((a, b) => a + Number(b.totalValue) * 100, 0)) / 100;
    return { ids: pagos.map((b) => b.id), total };
  }

  /**
   * Grava a pausa (quem parou o fluxo em andamento e agenda o fim é o `FlowEngineService.pauseBot`).
   * Pausar de novo com a pausa ativa troca a duração e conta a partir de agora.
   */
  async setBotPause(tenantId: string, id: string, by: { id: string }, minutes: number | null) {
    const conv = await this.prisma.conversation.findFirst({ where: { id, tenantId }, select: { status: true } });
    if (!conv) throw new NotFoundException('Conversa não encontrada');
    if (conv.status === 'closed') throw new BadRequestException('Conversa encerrada: não há fluxo para pausar.');
    // mesma regra do `registrar`: dono do sistema não tem linha em `users` deste tenant
    const actorId = (await this.prisma.user.findFirst({ where: { id: by.id, tenantId }, select: { id: true } }))?.id ?? null;
    const now = new Date();
    const until = minutes ? new Date(now.getTime() + minutes * 60_000) : null;
    const updated = await this.prisma.conversation.update({ where: { id }, data: { botPausedAt: now, botPausedById: actorId, botPausedUntil: until } });
    // duração (e não o horário) no texto: o histórico não sabe o fuso de quem lê
    await registrarEvento(this.prisma, { tenantId, conversationId: id, type: 'bot_paused', actorId, reason: minutes ? `por ${minutes % 60 ? `${minutes} min` : `${minutes / 60} h`}` : 'até retomar manualmente' });
    this.gateway.emitConversation(tenantId, updated);
    return updated;
  }

  /**
   * Retoma o robô. `by` nulo = fim automático do tempo. `pausedAt` (job do fim automático):
   * só retoma se a pausa ainda é a mesma — pausar de novo deixa o job antigo sem efeito.
   * Não retoma a execução interrompida: a próxima mensagem do contato segue as regras de entrada.
   */
  async clearBotPause(tenantId: string, id: string, by: { id: string } | null, pausedAt?: Date) {
    const r = await this.prisma.conversation.updateMany({
      where: { id, tenantId, ...(pausedAt ? { botPausedAt: pausedAt } : { botPausedAt: { not: null } }) },
      data: BOT_PAUSE_CLEAR,
    });
    const conv = await this.prisma.conversation.findFirst({ where: { id, tenantId } });
    if (!conv) {
      // job do fim automático de conversa que foi apagada: nada a fazer
      if (!by) return null;
      throw new NotFoundException('Conversa não encontrada');
    }
    if (r.count === 0) return conv;
    await registrarEvento(this.prisma, { tenantId, conversationId: id, type: 'bot_resumed', actorId: by?.id, reason: by ? null : 'fim do tempo de pausa' });
    this.gateway.emitConversation(tenantId, conv);
    return conv;
  }
}

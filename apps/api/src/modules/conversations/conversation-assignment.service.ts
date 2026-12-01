import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { ConversationStatus } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ConversationsGateway } from './conversations.gateway';
import { buildTransferMessage, DEFAULT_DEPARTMENT_TRANSFER_TEXT, DEFAULT_TRANSFER_TEXT, type TransferVars } from './transfer-message';
import { canReceiveConversation } from './transfer-scope';
import { PermissionsService } from '../auth/permissions.service';
import type { Principal } from '../auth/permissions';
import { may, type Viewer } from './conversation-viewer';
import { ConversationNotesService } from './conversation-notes.service';
import { recordConversationEvent as registrarEvento } from './conversation-events';
import { ConversationsService } from './conversations.service';

/** Texto do histórico: "Vendas → Suporte", "Sem departamento → Vendas". */
export function departmentChangeReason(from?: string | null, to?: string | null) {
  return `${from ?? 'Sem departamento'} → ${to ?? 'Sem departamento'}`;
}

/**
 * Quem atende: assumir, tomar, distribuir (fila), transferir, devolver, redistribuir e
 * departamento da conversa. Saiu do ConversationsService (docs/plano-arquitetura.md, Fase 2);
 * depende dele só para o aviso ao contato (`sendAsSystem`) e para devolver a conversa (`one`).
 */
@Injectable()
export class ConversationAssignmentService {
  private readonly log = new Logger(ConversationAssignmentService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly gateway: ConversationsGateway,
    private readonly permissions: PermissionsService,
    private readonly notes: ConversationNotesService,
    private readonly conversations: ConversationsService,
  ) {}

  /**
   * Assumir atendimento — ATÔMICO: só ganha quem encontra a conversa ainda sem dono
   * (ou já sua). Duas atendentes clicando juntas: a segunda recebe erro com o nome da primeira.
   */
  async claim(tenantId: string, id: string, user: { id: string; role: string }) {
    const r = await this.prisma.conversation.updateMany({
      where: { id, tenantId, status: { not: 'closed' }, OR: [{ assigneeId: null }, { assigneeId: user.id }] },
      data: { assigneeId: user.id, status: 'in_progress' },
    });
    if (r.count === 0) {
      const c = await this.prisma.conversation.findFirst({ where: { id, tenantId }, include: { assignee: { select: { name: true } } } });
      if (!c) throw new NotFoundException('Conversa não encontrada');
      if (c.status === 'closed') throw new BadRequestException('Conversa encerrada. Reabra para assumir.');
      throw new ConflictException(`${c.assignee?.name ?? 'Outro atendente'} já assumiu este atendimento.`);
    }
    const conv = await this.prisma.conversation.findUniqueOrThrow({ where: { id } });
    await registrarEvento(this.prisma, { tenantId, conversationId: id, type: 'claimed', actorId: user.id, toStatus: 'in_progress' });
    this.gateway.emitConversation(tenantId, conv);
    return conv;
  }

  /**
   * Assumir o atendimento que está com OUTRA pessoa (`conversations.take_over`, padrão do
   * Administrador — docs/18-perfis-de-acesso.md#assumir-atendimento-de-outra-pessoa). Devolve
   * `null` quando não é esse caso (sem dono, já é seu, encerrada, isento ou sem permissão) — aí
   * vale o `claim` normal. Não passa pela trava da fila: não está tirando ninguém da fila.
   */
  async takeOver(tenantId: string, id: string, by: Viewer) {
    if (!may(by, 'conversations.take_over')) return null;
    const c = await this.prisma.conversation.findFirst({ where: { id, tenantId }, select: { assigneeId: true, status: true, ticketExempt: true } });
    if (!c || c.status === 'closed' || !c.assigneeId || c.assigneeId === by.id) return null;
    await this.assertNoBlockingReviews(tenantId, by.id, id);
    const r = await this.prisma.conversation.updateMany({ where: { id, tenantId, assigneeId: c.assigneeId, status: { not: 'closed' } }, data: { assigneeId: by.id, status: 'in_progress' } });
    if (r.count === 0) throw new ConflictException('O atendimento mudou de mãos agora há pouco. Abra a conversa de novo.');
    await this.conversations.registrarAssumiu(tenantId, id, by.id, c.assigneeId, c.status, 'pelo botão');
    const conv = await this.prisma.conversation.findUniqueOrThrow({ where: { id } });
    this.gateway.emitConversation(tenantId, conv);
    return conv;
  }

  /**
   * Trava do feedback (docs/feedback-de-atendimento.md#trava): apontamento do tipo que trava (por
   * padrão, Correção) sem ciência impede assumir OUTRO atendimento. Pegar de volta o que já é seu
   * não trava — a pessoa não pode ficar presa no meio de uma conversa.
   */
  async assertNoBlockingReviews(tenantId: string, userId: string, conversationId: string) {
    const conv = await this.prisma.conversation.findFirst({ where: { id: conversationId, tenantId }, select: { assigneeId: true } });
    if (!conv || conv.assigneeId === userId) return;
    const n = await this.prisma.attendanceReview.count({ where: { tenantId, agentId: userId, blocksClaim: true, acknowledgedAt: null } });
    if (n) throw new ConflictException({ code: 'reviews_pending', message: n === 1 ? 'Você tem um feedback do gestor para dar ciência antes de assumir outro atendimento.' : `Você tem ${n} feedbacks do gestor para dar ciência antes de assumir outro atendimento.` });
  }

  /**
   * Fila de atendimento: entrega um contato da fila para a pessoa escolhida. Só se continua na fila
   * (Aguardando, sem dono) — se alguém assumiu no meio, não mexe (devolve false).
   */
  async distributeSystem(tenantId: string, conv: { id: string; contactId: string }, target: { id: string; name: string }, reason: string, note: string) {
    const r = await this.prisma.conversation.updateMany({
      where: { id: conv.id, tenantId, assigneeId: null, status: 'waiting' },
      data: { assigneeId: target.id, status: 'in_progress' },
    });
    if (!r.count) return false;
    const updated = await this.prisma.conversation.findUniqueOrThrow({ where: { id: conv.id } });
    await registrarEvento(this.prisma, { tenantId, conversationId: conv.id, type: 'transferred', actorId: null, targetId: target.id, fromStatus: 'waiting', toStatus: 'in_progress', reason });
    this.gateway.emitConversation(tenantId, updated);
    const contact = await this.prisma.contact.findUnique({ where: { id: conv.contactId }, select: { name: true, phone: true } });
    this.gateway.emitTransferAlert(tenantId, target.id, { conversationId: conv.id, contactName: contact?.name || contact?.phone || 'Cliente', byName: 'Fila de atendimento' });
    await this.notes.systemNote(conv.id, note).catch((err) => this.log.warn(`nota da fila não gravada (${conv.id}): ${err instanceof Error ? err.message : err}`));
    return true;
  }

  /** Transferir para outro atendente (admin, ou o próprio dono). */
  async transfer(tenantId: string, id: string, toUserId: string, by: Viewer) {
    const conv = await this.prisma.conversation.findFirst({ where: { id, tenantId } });
    if (!conv) throw new NotFoundException('Conversa não encontrada');
    if (!may(by, 'conversations.transfer_any') && conv.assigneeId !== by.id) throw new ForbiddenException('Só quem está atendendo (ou quem tem permissão) pode transferir.');
    const target = await this.prisma.user.findFirst({ where: { id: toUserId, tenantId, isActive: true } });
    if (!target) throw new NotFoundException('Atendente não encontrado');
    if (!(await this.canReceive(tenantId, target, conv))) throw new ForbiddenException(`${target.name} não atende pelo número desta conversa. Transfira para alguém da mesma filial ou com acesso a este número.`);
    const updated = await this.prisma.conversation.update({ where: { id }, data: { assigneeId: target.id, status: conv.status === 'closed' ? 'closed' : 'in_progress' } });
    await registrarEvento(this.prisma, { tenantId, conversationId: id, type: 'transferred', actorId: by.id, targetId: target.id, fromStatus: conv.status, toStatus: updated.status });
    this.gateway.emitConversation(tenantId, updated);
    if (conv.assigneeId !== target.id) {
      // alerta (som + destaque) só na tela de quem recebeu — e não em quem transferiu para si mesmo
      if (target.id !== by.id) {
        const contact = await this.prisma.contact.findUnique({ where: { id: conv.contactId }, select: { name: true, phone: true } });
        const autor = await this.prisma.user.findUnique({ where: { id: by.id }, select: { name: true } });
        this.gateway.emitTransferAlert(tenantId, target.id, { conversationId: id, contactName: contact?.name || contact?.phone || 'Cliente', byName: autor?.name ?? null });
      }
      if (updated.status !== 'closed') await this.sendTransferNotice(tenantId, id, { agentName: target.name });
    }
    return updated;
  }

  /** Quem pode receber esta conversa: ativo e com acesso ao número/departamento dela (transfer-scope.ts). */
  async transferTargets(tenantId: string, id: string) {
    const conv = await this.prisma.conversation.findFirst({ where: { id, tenantId }, select: { numberId: true, departmentId: true } });
    if (!conv) throw new NotFoundException('Conversa não encontrada');
    const users = await this.prisma.user.findMany({ where: { tenantId, isActive: true }, select: { id: true, name: true, role: true }, orderBy: { name: 'asc' } });
    const ok = await Promise.all(users.map((u) => this.canReceive(tenantId, u, conv)));
    return users.filter((_, i) => ok[i]).map(({ id, name }) => ({ id, name }));
  }

  /** Dos usuários informados, os que conseguiriam abrir a conversa (mesma régua da transferência). */
  async receiversOf(tenantId: string, conv: { numberId: string; departmentId: string | null }, users: { id: string; role: Principal['role'] }[]) {
    const ok = await Promise.all(users.map((u) => this.canReceive(tenantId, u, conv)));
    return users.filter((_, i) => ok[i]).map((u) => u.id);
  }

  /**
   * Quem pode RECEBER sozinho (fila, redistribuição): quem enxerga a conversa E está na lista de
   * "quem recebe automaticamente" do número (docs/distribuicao-por-numero.md). Número sem lista =
   * todos que enxergam, como antes. A transferência manual continua usando `receiversOf`.
   */
  async autoReceiversOf(tenantId: string, conv: { numberId: string; departmentId: string | null }, users: { id: string; role: Principal['role'] }[]) {
    const lista = await this.numberReceivers(conv.numberId);
    let candidatos = lista ? users.filter((u) => lista.has(u.id)) : users;
    // conversa com departamento: recebe sozinho só quem É do departamento. "Ver todas" (gerente)
    // serve para enxergar e assumir na mão, não para entrar no sorteio de outro setor — mesma régua
    // do bloco Distribuidor. Departamento sem ninguém não restringe (senão ninguém receberia)
    const membros = await this.departmentMembers(conv.departmentId);
    if (membros) candidatos = candidatos.filter((u) => membros.has(u.id));
    return candidatos.length ? this.receiversOf(tenantId, conv, candidatos) : [];
  }

  /** Participantes do departamento; null = sem departamento ou departamento sem ninguém. */
  private async departmentMembers(departmentId: string | null): Promise<Set<string> | null> {
    if (!departmentId) return null;
    const rows = await this.prisma.userDepartment.findMany({ where: { departmentId }, select: { userId: true } });
    return rows.length ? new Set(rows.map((r) => r.userId)) : null;
  }

  /** Lista de quem recebe automaticamente do número; null = sem lista (todos que enxergam). */
  async numberReceivers(numberId: string): Promise<Set<string> | null> {
    const rows = await this.prisma.numberReceiver.findMany({ where: { numberId }, select: { userId: true } });
    return rows.length ? new Set(rows.map((r) => r.userId)) : null;
  }

  /**
   * Redistribuição automática (docs/redistribuicao-automatica.md). Só troca se a conversa continua
   * como foi lida — mesmo dono, mesmo status, contato ainda esperando desde o mesmo momento. Se
   * alguém respondeu, assumiu ou transferiu no meio, não mexe (devolve false).
   * Sem mensagem ao contato: para ele nada mudou além de alguém responder.
   */
  async reassignSystem(
    tenantId: string,
    conv: { id: string; contactId: string; assigneeId: string | null; status: ConversationStatus; awaitingSince: Date },
    target: { id: string; name: string },
    reason: string,
    note: string,
  ) {
    const r = await this.prisma.conversation.updateMany({
      where: { id: conv.id, tenantId, assigneeId: conv.assigneeId, status: conv.status, awaitingSince: conv.awaitingSince },
      data: { assigneeId: target.id, status: 'in_progress' },
    });
    if (!r.count) return false;
    const updated = await this.prisma.conversation.findUniqueOrThrow({ where: { id: conv.id } });
    await registrarEvento(this.prisma, { tenantId, conversationId: conv.id, type: 'transferred', actorId: null, targetId: target.id, fromStatus: conv.status, toStatus: 'in_progress', reason });
    this.gateway.emitConversation(tenantId, updated);
    const contact = await this.prisma.contact.findUnique({ where: { id: conv.contactId }, select: { name: true, phone: true } });
    this.gateway.emitTransferAlert(tenantId, target.id, { conversationId: conv.id, contactName: contact?.name || contact?.phone || 'Cliente', byName: 'Redistribuição automática' });
    await this.notes.systemNote(conv.id, note).catch((err) => this.log.warn(`nota da redistribuição não gravada (${conv.id}): ${err instanceof Error ? err.message : err}`));
    return true;
  }

  private canReceive(tenantId: string, user: { id: string; role: Principal['role'] }, conv: { numberId: string; departmentId: string | null }) {
    return canReceiveConversation(this.permissions, tenantId, user, conv);
  }

  /**
   * Mensagem automática ao cliente na transferência (Configurações → Transferência). Sai pela
   * fila de saída como mensagem do sistema (quota, janela de 24h da Meta, ledger). Nunca derruba
   * a transferência: número desconectado, fora da janela da Meta ou descadastro só pulam o aviso.
   */
  private async sendTransferNotice(tenantId: string, conversationId: string, vars: TransferVars) {
    const s = await this.prisma.tenantSettings.findUnique({ where: { tenantId }, select: { transferMessageEnabled: true, transferMessageText: true, departmentTransferMessageText: true } });
    if (!s?.transferMessageEnabled) return;
    const department = vars.departmentName !== undefined;
    const text = buildTransferMessage(department ? (s.departmentTransferMessageText ?? DEFAULT_DEPARTMENT_TRANSFER_TEXT) : (s.transferMessageText ?? DEFAULT_TRANSFER_TEXT), vars);
    if (!text) return;
    await this.conversations.sendAsSystem(conversationId, text).catch((err) => this.log.warn(`aviso de transferência não enviado (${conversationId}): ${err instanceof Error ? err.message : err}`));
  }

  /**
   * Transferir para outro departamento (ou tirar de departamento, `null`).
   *
   * Vai para a **fila** do departamento: sem dono e em Aguardando — quem atendia normalmente
   * não é do outro departamento, e deixar o atendimento com ele esconderia a conversa de
   * quem deveria pegá-la. Encerrada continua encerrada (só muda o departamento).
   * Mesma regra de quem pode do `release`: o dono, quem tem `transfer_any`, ou qualquer um
   * que veja a conversa enquanto ela está sem dono.
   */
  async setDepartment(tenantId: string, id: string, departmentId: string | null, by: Viewer) {
    const conv = await this.prisma.conversation.findFirst({ where: { id, tenantId }, include: { department: { select: { name: true } } } });
    if (!conv) throw new NotFoundException('Conversa não encontrada');
    if (conv.assigneeId && conv.assigneeId !== by.id && !may(by, 'conversations.transfer_any')) throw new ForbiddenException('Só quem está atendendo (ou quem tem permissão) pode transferir.');
    if ((conv.departmentId ?? null) === departmentId) return this.conversations.one(tenantId, id);
    // departamento de outro cliente ou desativado não entra: o id vem do corpo da requisição
    const target = departmentId ? await this.prisma.department.findFirst({ where: { id: departmentId, tenantId, isActive: true }, select: { id: true, name: true } }) : null;
    if (departmentId && !target) throw new NotFoundException('Departamento não encontrado ou desativado');
    const updated = await this.prisma.conversation.update({
      where: { id },
      data: { departmentId: target?.id ?? null, ...(conv.status !== 'closed' && { assigneeId: null, status: 'waiting' }) },
    });
    await registrarEvento(this.prisma, { tenantId, conversationId: id, type: 'department_changed', actorId: by.id, fromStatus: conv.status, toStatus: updated.status, reason: departmentChangeReason(conv.department?.name, target?.name) });
    this.gateway.emitConversation(tenantId, updated);
    // tirar de departamento não é transferência para alguém: sem aviso ao cliente
    if (target && updated.status !== 'closed') await this.sendTransferNotice(tenantId, id, { departmentName: target.name });
    return this.conversations.one(tenantId, id);
  }

  /**
   * Mesma troca feita pelo fluxo (bloco Distribuidor/Ação). Não mexe em dono nem status —
   * quem decide isso é o resto do fluxo (o Distribuidor atribui logo em seguida).
   * Devolve false se o departamento não existe ou está desativado.
   */
  async setDepartmentSystem(conversationId: string, departmentId: string | null): Promise<boolean> {
    const conv = await this.prisma.conversation.findUnique({ where: { id: conversationId }, include: { department: { select: { name: true } } } });
    if (!conv) return false;
    const target = departmentId ? await this.prisma.department.findFirst({ where: { id: departmentId, tenantId: conv.tenantId, isActive: true }, select: { id: true, name: true } }) : null;
    if (departmentId && !target) return false;
    if ((conv.departmentId ?? null) === (target?.id ?? null)) return true;
    const updated = await this.prisma.conversation.update({ where: { id: conversationId }, data: { departmentId: target?.id ?? null } });
    await registrarEvento(this.prisma, { tenantId: conv.tenantId, conversationId, type: 'department_changed', actorId: null, reason: departmentChangeReason(conv.department?.name, target?.name) });
    this.gateway.emitConversation(conv.tenantId, updated);
    return true;
  }

  /** Devolver para a fila (sem dono, volta a Aguardando). */
  async release(tenantId: string, id: string, by: Viewer) {
    const conv = await this.prisma.conversation.findFirst({ where: { id, tenantId } });
    if (!conv) throw new NotFoundException('Conversa não encontrada');
    if (!may(by, 'conversations.transfer_any') && conv.assigneeId !== by.id) throw new ForbiddenException('Só quem está atendendo (ou quem tem permissão) pode devolver.');
    const updated = await this.prisma.conversation.update({ where: { id }, data: { assigneeId: null, status: 'waiting' } });
    await registrarEvento(this.prisma, { tenantId, conversationId: id, type: 'released', actorId: by.id, fromStatus: conv.status, toStatus: 'waiting' });
    this.gateway.emitConversation(tenantId, updated);
    return updated;
  }

  /**
   * Devolução automática de quem saiu do plantão (docs/redistribuicao-automatica.md#saiu-do-plantão).
   * Só devolve se a conversa continua aberta e com a mesma pessoa: se ela voltou e respondeu, ou
   * alguém já assumiu, não mexe. Sem mensagem ao contato.
   */
  async releaseSystem(tenantId: string, id: string, fromAssigneeId: string, reason: string, note: string) {
    const conv = await this.prisma.conversation.findFirst({ where: { id, tenantId }, select: { status: true } });
    if (!conv) return false;
    const r = await this.prisma.conversation.updateMany({ where: { id, tenantId, assigneeId: fromAssigneeId, status: { not: 'closed' } }, data: { assigneeId: null, status: 'waiting' } });
    if (!r.count) return false;
    const updated = await this.prisma.conversation.findUniqueOrThrow({ where: { id } });
    await registrarEvento(this.prisma, { tenantId, conversationId: id, type: 'released', actorId: null, fromStatus: conv.status, toStatus: 'waiting', reason });
    this.gateway.emitConversation(tenantId, updated);
    await this.notes.systemNote(id, note).catch((err) => this.log.warn(`nota da devolução não gravada (${id}): ${err instanceof Error ? err.message : err}`));
    return true;
  }
}

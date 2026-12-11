import { BadRequestException, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { SYSTEM_PROFILES, copyName, flowFromPortable, flowPermanentTagNames, flowTagNames, flowToPortable, uniqueName, type FlowDefinition, type FlowNodeType, type FlowTrigger, type PortableFlow } from '@atendo/shared';
import { PrismaService } from '../../common/prisma/prisma.service';
import { assertOwnFlowMedia, validateDefinition } from '../flows/flow-validation';
import { toPortableReply } from '../quick-replies/portable';
import { cleanStages } from '../ai/agent-stages';
import { TEMPLATE_DEPARTMENTS_MAX, TEMPLATE_TAGS_MAX, provisionedProfiles, templateAccess, type TemplateContent, type TemplateDepartment } from './tenant-template';
import { parseAccessTemplate } from './access-template';
import { agentsToPortable, createAgentsFromPortable, createTicketTypesFromPortable, refMaps, ticketTypesToPortable } from './portable-db';

const newId = (type: FlowNodeType) => `${type}-${randomUUID().slice(0, 6)}`;

/**
 * Monta o cliente novo a partir de um modelo de perfil (ou do padrão, sem modelo) e faz o
 * caminho inverso — tirar um modelo de um cliente que já está redondo.
 */
@Injectable()
export class TenantProvisioningService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Fluxos do modelo passam pela mesma validação do editor. Roda na importação do modelo, para
   * o erro aparecer para quem subiu o arquivo — e não na hora de criar o cliente.
   */
  assertFlows(flows: PortableFlow[], content?: Pick<TemplateContent, 'aiAgents' | 'ticketTypes'>) {
    const fakeTags = Object.fromEntries(flows.flatMap((p) => flowTagNames(p.definition)).map((n) => [n, n]));
    // agente/tipo que vem no próprio modelo resolve; o que não vem fica marcado para escolher no cliente
    const fakeRefs = {
      aiAgentIdByName: Object.fromEntries((content?.aiAgents ?? []).map((a) => [a.name, a.name])),
      ticketTypeIdByName: Object.fromEntries((content?.ticketTypes ?? []).map((t) => [t.name, t.name])),
    };
    // etapas do agente com a mesma régua do editor: o erro aparece para quem subiu o modelo, não na criação do cliente
    for (const a of content?.aiAgents ?? []) {
      try { cleanStages(a.stages); } catch (e) { throw new BadRequestException(`Agente "${a.name}": ${e instanceof Error ? e.message : 'etapas inválidas'}`); }
    }
    for (const p of flows) {
      try {
        validateDefinition(flowFromPortable(p, fakeTags, newId, fakeRefs).definition);
      } catch (e) {
        throw new BadRequestException(`Fluxo "${p.name}": ${e instanceof Error ? e.message : 'inválido'}`);
      }
    }
  }

  /**
   * Perfis, respostas rápidas e fluxos do cliente recém-criado — dentro da transação da criação:
   * cliente sem os perfis (ou com metade das respostas) não pode existir.
   *
   * Fluxos nascem **desligados**: os números ainda não existem, e um robô respondendo cliente
   * de verdade antes de o admin revisar é pior do que um fluxo esperando ser ligado. Desligado
   * também não conta em `maxFlows`.
   */
  async provision(tx: Prisma.TransactionClient, tenantId: string, content: TemplateContent | null) {
    // departamentos antes dos perfis: o acesso padrão do perfil cita o departamento
    const deptIdByName = await createTemplateDepartments(tx, tenantId, content?.departments ?? []);
    await tx.accessProfile.createMany({
      data: provisionedProfiles(content).map((p) => {
        const accessTemplate = templateAccess(p.access, deptIdByName);
        return { tenantId, name: p.name, description: p.description || null, permissions: p.permissions, isSystem: p.isSystem, systemRole: p.role, customized: p.customized, ...(accessTemplate && { accessTemplate }) };
      }),
    });
    if (!content) return;

    const folders = new Map<string, { id: string; titles: string[]; next: number }>();
    for (const it of content.quickReplies) {
      let f = folders.get(it.folder);
      if (!f) {
        const nf = await tx.quickReplyFolder.create({ data: { tenantId, name: it.folder, position: folders.size } });
        f = { id: nf.id, titles: [], next: 0 };
        folders.set(it.folder, f);
      }
      const title = f.titles.includes(it.title) ? copyName(it.title, f.titles) : it.title;
      f.titles.push(title);
      await tx.quickReply.create({ data: { folderId: f.id, title, body: it.body, position: f.next++, ...(it.fields?.length && { fields: it.fields as unknown as Prisma.InputJsonValue }), ...(it.askMedia && { askMedia: true }) } });
    }

    // tipos de ticket e agentes antes dos fluxos: o fluxo os cita pelo nome
    if (content.ticketTypes?.length) await createTicketTypesFromPortable(tx, tenantId, content.ticketTypes);
    if (content.aiAgents?.length) await createAgentsFromPortable(tx, tenantId, content.aiAgents, 'skip');

    if (!content.flows.length) return;
    const tagNames = [...new Set(content.flows.flatMap((p) => flowTagNames(p.definition)))];
    const permanentes = new Set(content.flows.flatMap((p) => flowPermanentTagNames(p.definition)));
    if (tagNames.length) await tx.tag.createMany({ data: tagNames.map((name) => ({ tenantId, name, kind: permanentes.has(name) ? 'permanent' as const : 'transition' as const })), skipDuplicates: true });
    const tags = await tx.tag.findMany({ where: { tenantId }, select: { id: true, name: true } });
    const tagIdByName = Object.fromEntries(tags.map((t) => [t.name, t.id]));
    const { refs } = await refMaps(tx, tenantId);
    const taken: string[] = [];
    for (const p of content.flows) {
      const b = flowFromPortable(p, tagIdByName, newId, refs);
      validateDefinition(b.definition);
      assertOwnFlowMedia(tenantId, b.definition);
      const name = uniqueName(b.name, taken);
      taken.push(name);
      await tx.flow.create({ data: { tenantId, name, position: taken.length - 1, description: b.description, isActive: false, showOnClosing: b.showOnClosing, trigger: b.trigger as object, definition: b.definition as object } });
    }
  }

  /**
   * Modelo a partir de um cliente existente: perfis que ele ajustou, respostas e fluxos.
   * Perfil padrão que o cliente nunca editou fica de fora — ele só repete o catálogo, e no
   * modelo congelaria a matriz de hoje.
   */
  async capture(tenantId: string): Promise<{ content: TemplateContent; warnings: string[] }> {
    const [profiles, replies, flows, tags, motivos, ajustes, deptos] = await Promise.all([
      this.prisma.accessProfile.findMany({ where: { tenantId }, orderBy: [{ isSystem: 'desc' }, { name: 'asc' }] }),
      this.prisma.quickReply.findMany({ where: { folder: { tenantId } }, include: { folder: { select: { name: true } } }, orderBy: [{ folder: { position: 'asc' } }, { position: 'asc' }] }),
      this.prisma.flow.findMany({ where: { tenantId, system: null }, orderBy: { name: 'asc' } }),
      this.prisma.tag.findMany({ where: { tenantId }, select: { id: true, name: true, color: true, kind: true, isKanban: true, showOnWon: true, showOnLost: true, conflictsA: { select: { otherId: true } } }, orderBy: [{ position: 'asc' }, { name: 'asc' }] }),
      this.prisma.closeReason.findMany({ where: { tenantId, isActive: true }, select: { name: true, color: true, outcome: true }, orderBy: [{ position: 'asc' }, { name: 'asc' }] }),
      this.prisma.tenantSettings.findUnique({ where: { tenantId }, select: { salesEnabled: true, requireSignature: true, wonLabel: true, lostLabel: true, autoReassignWaiting: true, autoReassignAssigned: true, autoReassignBaseMinutes: true, autoReassignMaxMinutes: true, autoReassignMaxTimes: true, releaseAwayEnabled: true, releaseAwayMinutes: true } }),
      this.prisma.department.findMany({ where: { tenantId, isActive: true }, select: { id: true, name: true, color: true, description: true, parentId: true }, orderBy: { name: 'asc' } }),
    ]);
    const deptNameById = new Map(deptos.map((d) => [d.id, d.name]));
    // números não viajam: o modelo leva só os departamentos do acesso padrão do perfil
    const acessoDe = (raw: unknown) => {
      const t = parseAccessTemplate(raw);
      if (!t) return undefined;
      if (!t.allNumbers || !t.receiveAll) warnings.add('Acesso padrão dos perfis: os números marcados não vão para o modelo (são do cliente). Vai só o departamento.');
      return { access: { departments: t.departmentIds.map((id) => deptNameById.get(id)).filter((n): n is string => !!n) } };
    };
    const warnings = new Set<string>();
    const [{ names: refNames }, agentes, tiposTicket] = await Promise.all([refMaps(this.prisma, tenantId), agentsToPortable(this.prisma, tenantId), ticketTypesToPortable(this.prisma, tenantId)]);
    [...agentes.warnings, ...tiposTicket.warnings].forEach((w) => warnings.add(w));
    const tagNameById = Object.fromEntries(tags.map((t) => [t.id, t.name]));
    const flowNameById = Object.fromEntries(flows.map((f) => [f.id, f.name]));
    const qr = replies.map((r) => toPortableReply(r, r.folder.name));
    qr.forEach((o) => o.warnings.forEach((w) => warnings.add(w)));
    const portableFlows = flows.map((f) => {
      const out = flowToPortable({ name: f.name, description: f.description, showOnClosing: f.showOnClosing, trigger: f.trigger as unknown as FlowTrigger, definition: f.definition as unknown as FlowDefinition }, { tagNameById, flowNameById, permanentTagIds: tags.filter((t) => t.kind === 'permanent').map((t) => t.id), ...refNames });
      out.warnings.forEach((w) => warnings.add(`${f.name}: ${w}`));
      return out.portable;
    });
    return {
      content: {
        profiles: profiles
          .filter((p) => p.systemRole !== 'tenant_admin' && (!p.isSystem || p.customized || p.name !== SYSTEM_PROFILES.find((s) => s.role === p.systemRole)?.name))
          .map((p) => ({ name: p.name, ...(p.systemRole === 'manager' || p.systemRole === 'agent' ? { systemRole: p.systemRole } : {}), ...(p.description && { description: p.description }), permissions: p.permissions as TemplateContent['profiles'][number]['permissions'], ...acessoDe(p.accessTemplate) })),
        quickReplies: qr.map((o) => o.portable),
        flows: portableFlows,
        // todas as tags, com cor, Kanban e encerramento (Comprou / Não comprou), na ordem das colunas
        // + motivos de encerramento como tags marcadas Comprou/Não comprou (no cliente novo voltam a ser motivo)
        tags: [
          // "conflita com": um lado só basta (o par é simétrico); `tagId` < `otherId` na linha guardada
          ...tags.map((t) => ({ name: t.name, ...(/^#[0-9a-f]{6}$/i.test(t.color) && { color: t.color.toLowerCase() }), ...(t.kind === 'permanent' && { kind: 'permanent' as const }), isKanban: t.isKanban, showOnWon: t.showOnWon, showOnLost: t.showOnLost, ...(t.conflictsA.length && { conflictsWith: t.conflictsA.map((c) => tagNameById[c.otherId]).filter(Boolean) }) })),
          ...motivos.filter((m) => !tags.some((t) => t.name.toLowerCase() === m.name.toLowerCase())).map((m) => ({ name: m.name, ...(/^#[0-9a-f]{6}$/i.test(m.color) && { color: m.color.toLowerCase() }), isKanban: false, showOnWon: m.outcome !== 'lost', showOnLost: m.outcome !== 'won' })),
        ].slice(0, TEMPLATE_TAGS_MAX),
        // configurações de atendimento como estão no cliente
        ...(ajustes && { settings: { ...ajustes } }),
        // departamentos ativos com a hierarquia (pai pelo nome)
        ...(deptos.length && { departments: deptos.slice(0, TEMPLATE_DEPARTMENTS_MAX).map((d) => ({ name: d.name, ...(/^#[0-9a-f]{6}$/i.test(d.color) && { color: d.color.toLowerCase() }), ...(d.description && { description: d.description }), ...(d.parentId && deptNameById.get(d.parentId) && { parent: deptNameById.get(d.parentId) }) })) }),
        // agentes de IA (sem documentos) e tipos de ticket: os fluxos acima os citam pelo nome
        ...(agentes.items.length && { aiAgents: agentes.items }),
        ...(tiposTicket.items.length && { ticketTypes: tiposTicket.items }),
      },
      warnings: [...warnings],
    };
  }

  /**
   * Cliente que nasceu de um modelo: membro novo entra no perfil padrão do papel dele. Sem
   * isto, a matriz do modelo só valeria para quem alguém lembrasse de vincular à mão — o papel
   * cairia no conjunto padrão do catálogo.
   */
  async linkRoleProfile(tenantId: string, userId: string, role: 'tenant_admin' | 'manager' | 'agent') {
    const tenant = await this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { templateId: true } });
    if (!tenant?.templateId) return;
    const profile = await this.prisma.accessProfile.findFirst({ where: { tenantId, systemRole: role, isSystem: true }, select: { id: true } });
    if (profile) await this.prisma.user.update({ where: { id: userId }, data: { profileId: profile.id } });
  }
}

/**
 * Cria os departamentos do modelo (os que o cliente ainda não tem, pelo nome) e liga os pais. Devolve
 * nome (minúsculo) → id de TODOS os departamentos do cliente — o acesso padrão dos perfis usa.
 * `onlyMissingParent`: no Aplicar aos clientes, não mexe no pai de quem o cliente já organizou.
 */
export async function createTemplateDepartments(tx: Prisma.TransactionClient, tenantId: string, deps: TemplateDepartment[], created: string[] = [], dryRun = false): Promise<Map<string, string>> {
  const existentes = await tx.department.findMany({ where: { tenantId }, select: { id: true, name: true, parentId: true } });
  const idPorNome = new Map(existentes.map((d) => [d.name.toLowerCase(), d.id]));
  const novos = new Set<string>();
  for (const d of deps) {
    if (idPorNome.has(d.name.toLowerCase())) continue;
    created.push(d.name);
    if (dryRun) { idPorNome.set(d.name.toLowerCase(), `novo:${d.name}`); continue; }
    const row = await tx.department.create({ data: { tenantId, name: d.name, ...(d.color && { color: d.color }), description: d.description ?? null }, select: { id: true } });
    idPorNome.set(d.name.toLowerCase(), row.id);
    novos.add(row.id);
  }
  if (!dryRun) {
    // pai só nos que acabaram de nascer: a árvore que o cliente já montou é dele
    for (const d of deps) {
      const id = idPorNome.get(d.name.toLowerCase());
      const pai = d.parent ? idPorNome.get(d.parent.toLowerCase()) : undefined;
      if (id && pai && novos.has(id)) await tx.department.update({ where: { id }, data: { parentId: pai } });
    }
  }
  return idPorNome;
}

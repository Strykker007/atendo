import { describe, expect, it, vi } from 'vitest';
import type { AiAgentConfig } from '@atendo/shared';
import { agentSystemParts, clientReadingLine, SALES_PLAYBOOK, type AgentCatalog } from '../src/modules/ai/agent-prompt';
import { AiSellerService, sellerDefinition } from '../src/modules/flows/ai-seller';
import { FlowEngineService, SELLER_HAND_BACK_VAR } from '../src/modules/flows/flow-engine.service';

const catalog: AgentCatalog = { departments: [], tags: [], closeReasons: [], customFields: [] };
const agent: AiAgentConfig = {
  name: 'Ana', persona: 'Você é a Ana, da Ótica Visão.', tone: 'friendly', rules: '', knowledge: 'Multifocal R$ 1.290 em 10x.',
  stages: [{ id: 'venda', name: 'Venda', goal: 'Venda.', transitions: [], tools: [] }],
  targets: {}, maxReplies: 20, isActive: true,
};
const base = { businessName: 'Ótica Visão', catalog, stage: agent.stages[0] };

describe('prompt do agente vendedor', () => {
  it('técnicas de venda só no agente marcado como vendedor, e no prefixo estável (cache)', () => {
    const comum = agentSystemParts({ ...base, agent });
    const vendedor = agentSystemParts({ ...base, agent: { ...agent, isSeller: true } });
    expect(comum.stable).not.toContain('COMO VENDER');
    expect(vendedor.stable).toContain(SALES_PLAYBOOK[0]);
    expect(vendedor.stable).toContain('Nada de urgência ou escassez que não seja verdade');
  });
  it('passagem do vendedor e leitura do cliente vão na parte variável', () => {
    const p = agentSystemParts({ ...base, agent: { ...agent, isSeller: true }, takeover: true, clientReading: 'perfil: XYZ-leitura' });
    expect(p.variable).toContain('passou a conversa para você agora');
    expect(p.variable).toContain('LEITURA DO CLIENTE');
    expect(p.stable).not.toContain('XYZ-leitura');
  });
  it('leitura do cliente em linguagem natural, sem campos vazios', () => {
    const labels = { temperature: { hot: 'Quente' }, intent: { ready: 'Pronto para comprar' }, objection: { price: 'Preço' }, profile: { price: 'Sensível a preço' } };
    expect(clientReadingLine({ temperature: 'hot', intent: 'ready', objection: 'price', profile: 'price', reason: 'perguntou parcelas' }, labels))
      .toBe('temperatura quente; intenção: pronto para comprar; perfil: sensível a preço; objeção em aberto: preço. Motivo: perguntou parcelas');
    expect(clientReadingLine({}, labels)).toBeNull();
  });
});

describe('fluxo interno do botão', () => {
  it('Início → IA (agente vendedor), sem saídas', () => {
    const d = sellerDefinition('ag1');
    expect(d.nodes.map((n) => n.type)).toEqual(['start', 'ai']);
    expect((d.nodes[1].data as { mode: string; aiAgentId: string })).toMatchObject({ mode: 'agent', aiAgentId: 'ag1' });
    expect(d.edges).toEqual([{ id: 'start-ia', source: 'start', target: 'ia' }]);
  });
});

describe('AiSellerService.start', () => {
  const u = { id: 'vend1', tenantId: 't1' } as any;
  function make(opts: { seller?: { id: string; name: string; isActive: boolean } | null; conv?: object | null } = {}) {
    const prisma = {
      conversation: { findFirst: vi.fn().mockResolvedValue(opts.conv === undefined ? { id: 'c1', status: 'in_progress', botPausedAt: null, botPausedUntil: null } : opts.conv) },
      flow: { findFirst: vi.fn().mockResolvedValue(null), create: vi.fn().mockResolvedValue({ id: 'f1' }), update: vi.fn() },
    };
    const agents = { seller: vi.fn().mockResolvedValue(opts.seller === undefined ? { id: 'ag1', name: 'Ana', isActive: true } : opts.seller) };
    const engine = { start: vi.fn().mockResolvedValue({}), resumeBot: vi.fn() };
    return { svc: new AiSellerService(prisma as any, agents as any, engine as any), prisma, engine };
  }
  it('cria o fluxo interno e inicia guardando para quem devolver', async () => {
    const { svc, prisma, engine } = make();
    await expect(svc.start(u, 'c1')).resolves.toEqual({ ok: true, agentName: 'Ana' });
    expect(prisma.flow.create.mock.calls[0][0].data).toMatchObject({ system: 'ai_seller', showInChat: false, trigger: { type: 'manual' } });
    expect(engine.start).toHaveBeenCalledWith('f1', 'c1', 'vend1', { vars: { [SELLER_HAND_BACK_VAR]: 'vend1' } });
  });
  it('sem agente vendedor: diz onde marcar', async () => {
    const { svc } = make({ seller: null });
    await expect(svc.start(u, 'c1')).rejects.toThrow(/Vendedor da empresa/);
  });
  it('vendedor desligado ou conversa encerrada: recusa com o motivo', async () => {
    await expect(make({ seller: { id: 'ag1', name: 'Ana', isActive: false } }).svc.start(u, 'c1')).rejects.toThrow(/desligado/);
    await expect(make({ conv: { id: 'c1', status: 'closed', botPausedAt: null, botPausedUntil: null } }).svc.start(u, 'c1')).rejects.toThrow(/encerrada/);
  });
  it('fluxos pausados na conversa: o clique retoma antes de iniciar', async () => {
    const { svc, engine } = make({ conv: { id: 'c1', status: 'in_progress', botPausedAt: new Date(), botPausedUntil: null } });
    await svc.start(u, 'c1');
    expect(engine.resumeBot).toHaveBeenCalled();
  });
});

describe('devolver a conversa para o vendedor', () => {
  function engine(opts: { online: boolean }) {
    const e = Object.create(FlowEngineService.prototype) as any;
    e.prisma = {
      flowRun: { findUniqueOrThrow: vi.fn().mockResolvedValue({ id: 'r1', tenantId: 't1', conversationId: 'c1', vars: { [SELLER_HAND_BACK_VAR]: 'vend1' } }) },
      user: { count: vi.fn().mockResolvedValue(1) },
      conversation: { update: vi.fn() },
    };
    e.gateway = { onlineUserIds: vi.fn().mockResolvedValue(new Set(opts.online ? ['vend1'] : [])) };
    e.notes = { systemNote: vi.fn().mockResolvedValue(undefined) };
    e.finish = vi.fn();
    return e;
  }
  it('vendedor online: volta para ele, com nota do motivo', async () => {
    const e = engine({ online: true });
    await e.handoff('r1', 'quer a multifocal em 10x');
    expect(e.prisma.conversation.update).toHaveBeenCalledWith({ where: { id: 'c1' }, data: { assigneeId: 'vend1', status: 'in_progress' } });
    expect(e.notes.systemNote.mock.calls[0][1]).toContain('devolveu a conversa para você (quer a multifocal em 10x)');
  });
  it('vendedor offline: vai para a fila', async () => {
    const e = engine({ online: false });
    await e.handoff('r1', 'quer fechar');
    expect(e.prisma.conversation.update).toHaveBeenCalledWith({ where: { id: 'c1' }, data: { assigneeId: null, status: 'waiting' } });
    expect(e.notes.systemNote.mock.calls[0][1]).toContain('offline');
  });
  it('IA concluiu ou não conseguiu no modo vendedor: devolve em vez de seguir o fluxo', async () => {
    const e = Object.create(FlowEngineService.prototype) as any;
    e.agentTurn = vi.fn().mockResolvedValue('fallback');
    e.prisma = { flowRun: { findUnique: vi.fn().mockResolvedValue({ status: 'running', vars: { [SELLER_HAND_BACK_VAR]: 'vend1' } }) } };
    e.handoff = vi.fn();
    await expect(e.agentStep('r1', {} as any)).resolves.toBe('ended');
    expect(e.handoff).toHaveBeenCalledWith('r1', 'IA vendedora não conseguiu seguir');
  });
  it('fluxo comum: segue a saída normal', async () => {
    const e = Object.create(FlowEngineService.prototype) as any;
    e.agentTurn = vi.fn().mockResolvedValue('done');
    e.prisma = { flowRun: { findUnique: vi.fn().mockResolvedValue({ status: 'running', vars: {} }) } };
    e.handoff = vi.fn();
    await expect(e.agentStep('r1', {} as any)).resolves.toBe('done');
    expect(e.handoff).not.toHaveBeenCalled();
  });
});

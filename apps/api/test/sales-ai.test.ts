import { describe, expect, it, vi } from 'vitest';
import { canSeeSalesSignal } from '@atendo/shared';
import { parseCheck, parseHelp, parseSignal, replyStats, salesContext, salesTranscript } from '../src/modules/sales-ai/sales-ai';
import { SalesAiService } from '../src/modules/sales-ai/sales-ai.service';

/** IA de vendas (docs/ia-vendas.md). */

const t = (h: number, m: number) => new Date(Date.UTC(2026, 11, 7, h + 3, m));

describe('leitura da resposta da IA', () => {
  it('classificação válida, com texto em volta', () => {
    const s = parseSignal('Claro! {"intent":"ready","temperature":"hot","objection":"price","profile":null,"reason":"Pediu o total e a chave Pix","tip":"Mande o total e a chave Pix agora."} ok');
    expect(s).toEqual({ intent: 'ready', temperature: 'hot', objection: 'price', profile: null, stage: null, reason: 'Pediu o total e a chave Pix', tip: 'Mande o total e a chave Pix agora.', sellerTone: null, sellerTalk: null, sellerNote: null });
  });

  it('etapa e avaliação do vendedor', () => {
    const s = parseSignal('{"intent":"browsing","temperature":"cooling","stage":"discovery","reason":"x","seller_tone":"rude","seller_talk":"too_little","seller_note":"Você escreveu \\"me diz logo\\": soa impaciente.","tip":"y"}');
    expect(s).toMatchObject({ stage: 'discovery', sellerTone: 'rude', sellerTalk: 'too_little', sellerNote: 'Você escreveu "me diz logo": soa impaciente.' });
    expect(parseSignal('{"intent":"browsing","temperature":"warm","stage":"vender","reason":"x","seller_tone":"bravo","seller_talk":null,"seller_note":null}')).toMatchObject({ stage: null, sellerTone: null, sellerTalk: null, sellerNote: null });
  });

  it('pedir ajuda: conselho e mensagem; faltando um dos dois, recusa', () => {
    expect(parseHelp('{"advice":"Sondagem: pergunte antes do preço.","message":"É para você?\\nJá usa alguma marca?"}')).toEqual({ advice: 'Sondagem: pergunte antes do preço.', message: 'É para você?\nJá usa alguma marca?' });
    expect(parseHelp('{"advice":"x"}')).toBeNull();
  });

  it('valor fora da lista é recusado (intent) ou vira nulo (objeção, perfil)', () => {
    expect(parseSignal('{"intent":"comprar","temperature":"hot","reason":"x"}')).toBeNull();
    expect(parseSignal('{"intent":"browsing","temperature":"warm","objection":"caro","profile":"vip","reason":"x","tip":"null"}')).toMatchObject({ objection: null, profile: null, tip: null });
    expect(parseSignal('não sei')).toBeNull();
  });

  it('conferência', () => {
    expect(parseCheck('{"verdict":"no_purchase","reason":"Disse que vai pensar","evidence":"vou pensar"}')).toEqual({ verdict: 'no_purchase', reason: 'Disse que vai pensar', evidence: 'vou pensar' });
    expect(parseCheck('{"verdict":"talvez","reason":"x"}')).toBeNull();
  });
});

describe('texto que a IA lê', () => {
  it('áudio pela transcrição, nota interna fora, mídia vira marcador', () => {
    const txt = salesTranscript([
      { direction: 'in', type: 'text', text: 'tem dipirona?', createdAt: t(14, 2) },
      { direction: 'out', type: 'text', text: 'nota da equipe', internal: true, createdAt: t(14, 3) },
      { direction: 'in', type: 'audio', text: null, transcript: 'quanto fica com entrega', createdAt: t(14, 4) },
      { direction: 'in', type: 'audio', text: null, createdAt: t(14, 5) },
      { direction: 'out', type: 'image', text: null, createdAt: t(14, 6) },
      { direction: 'out', type: 'text', text: 'temos sim', authorId: 'u1', createdAt: t(14, 7) },
    ], 30);
    expect(txt).toBe('[14:02] CLIENTE: tem dipirona?\n[14:04] CLIENTE: (áudio) quanto fica com entrega\n[14:05] CLIENTE: [áudio sem transcrição]\n[14:06] LOJA (automática): [imagem]\n[14:07] VENDEDOR: temos sim');
  });

  it('contexto: espera do cliente e orçamentos', () => {
    const c = salesContext({ awaitingSince: t(14, 0), now: t(14, 12), budgets: [{ status: 'PENDING', totalValue: 89.9, createdAt: t(13, 50) }] });
    expect(c).toContain('esperando resposta da loja há 12 min');
    expect(c).toContain('R$ 89,90 (aguardando pagamento)');
  });

  it('tempos de resposta e quanto cada lado fala: só resposta de pessoa conta', () => {
    const st = replyStats([
      { direction: 'in', type: 'text', text: 'oi, tudo bem?', createdAt: t(19, 29) },
      { direction: 'out', type: 'text', text: 'Olá! Já te atendo', createdAt: t(19, 29) }, // automática: não conta
      { direction: 'out', type: 'text', text: 'opa, tudo mais ou menos', authorId: 'u1', createdAt: t(20, 48) },
      { direction: 'in', type: 'text', text: 'tem remedio ai?', createdAt: t(20, 59) },
      { direction: 'out', type: 'text', text: 'tenho, vai querer o que?', authorId: 'u1', createdAt: t(20, 59) },
      { direction: 'in', type: 'text', text: 'dipirona', createdAt: t(21, 0) },
    ], t(21, 10));
    expect(st).toEqual({ firstReplyMin: 79, slowestReplyMin: 79, sellerMsgs: 2, sellerWords: 10, sellerQuestions: 1, clientMsgs: 3, clientWords: 7 });
    const c = salesContext({ awaitingSince: t(21, 0), now: t(21, 10), budgets: [], stats: st });
    expect(c).toContain('Primeira resposta do vendedor: 79 min');
    expect(c).toContain('Vendedor: 2 mensagens, 10 palavras, 1 perguntas');
  });
});

describe('quem vê a classificação', () => {
  it('dono da conversa e quem está acima; outro atendente não', () => {
    expect(canSeeSalesSignal({ id: 'a', role: 'agent', permissions: [] }, 'a')).toBe(true);
    expect(canSeeSalesSignal({ id: 'b', role: 'agent', permissions: [] }, 'a')).toBe(false);
    expect(canSeeSalesSignal({ id: 'b', role: 'agent', permissions: [] }, null)).toBe(false);
    expect(canSeeSalesSignal({ id: 'g', role: 'manager', permissions: ['conversations.view_all'] }, 'a')).toBe(true);
    expect(canSeeSalesSignal({ id: 'x', role: 'tenant_admin', permissions: [] }, 'a')).toBe(true);
  });
});

function servico(opts: { evento?: any; pago?: any; msgs?: any[]; ia?: string; jaConferido?: boolean }) {
  const criados: any[] = [];
  const prisma: any = {
    conversationEvent: {
      findFirst: vi.fn(async (a: any) => (a.where.outcome === 'won' ? opts.evento ?? null : null)),
    },
    saleCheck: {
      findUnique: vi.fn(async () => (opts.jaConferido ? { id: 'c' } : null)),
      create: vi.fn(async (a: any) => { criados.push(a.data); return a.data; }),
    },
    budget: { findFirst: vi.fn(async () => opts.pago ?? null) },
    conversation: { findUnique: vi.fn(async () => ({ tenant: { name: 'Farmácia X' }, messages: opts.msgs ?? [] })) },
  };
  const ai: any = { available: vi.fn(async () => true), run: vi.fn(async () => opts.ia ?? '') };
  const usage: any = { limits: vi.fn(async () => ({ status: 'active', limits: { features: ['sales_ai'] } })) };
  const queue: any = { add: vi.fn() };
  return { svc: new SalesAiService(prisma, ai, usage, queue), criados, ai, queue };
}
const evento = { id: 'ev1', tenantId: 't1', actorId: 'u1', createdAt: t(15, 0), outcomeValue: 50 };

describe('conferência do "comprou"', () => {
  it('orçamento pago no atendimento confirma sem chamar a IA', async () => {
    const { svc, criados, ai } = servico({ evento, pago: { totalValue: 120 } });
    await svc.check('c1');
    expect(ai.run).not.toHaveBeenCalled();
    expect(criados[0]).toMatchObject({ verdict: 'confirmed', source: 'budget', closeEventId: 'ev1', sellerId: 'u1' });
  });

  it('sem orçamento pago: a IA lê o atendimento e o veredito fica gravado', async () => {
    const { svc, criados, ai } = servico({ evento, msgs: [{ id: 'm1', direction: 'in', type: 'text', text: 'vou pensar', createdAt: t(14, 50) }], ia: '{"verdict":"no_purchase","reason":"Disse que vai pensar","evidence":"vou pensar"}' });
    await svc.check('c1');
    expect(ai.run).toHaveBeenCalledWith(expect.objectContaining({ kind: 'sale_check' }), { background: true });
    expect(criados[0]).toMatchObject({ verdict: 'no_purchase', source: 'ai', evidence: 'vou pensar' });
  });

  it('encerrado pelo fluxo (sem pessoa) não é conferido; já conferido não repete', async () => {
    const a = servico({ evento: { ...evento, actorId: null } });
    await a.svc.check('c1');
    expect(a.criados).toHaveLength(0);
    const b = servico({ evento, jaConferido: true });
    await b.svc.check('c1');
    expect(b.criados).toHaveLength(0);
  });

  it('sem conversa escrita: duvidosa, sem gastar IA', async () => {
    const { svc, criados, ai } = servico({ evento, msgs: [] });
    await svc.check('c1');
    expect(ai.run).not.toHaveBeenCalled();
    expect(criados[0]).toMatchObject({ verdict: 'doubtful' });
  });
});

describe('fila da classificação', () => {
  it('rajada de mensagens: um job só, empurrado a cada mensagem (deduplicação com espera)', async () => {
    const { svc, queue } = servico({});
    await svc.queueSignal('t1', 'c1');
    expect(queue.add).toHaveBeenCalledWith('signal', { conversationId: 'c1' }, expect.objectContaining({ deduplication: expect.objectContaining({ id: 'signal:c1', extend: true, replace: true }) }));
  });

  it('sem o recurso no plano: nada entra na fila', async () => {
    const { svc, queue } = servico({});
    (svc as any).usage.limits = vi.fn(async () => ({ status: 'active', limits: { features: [] } }));
    await svc.queueSignal('t2', 'c1');
    expect(queue.add).not.toHaveBeenCalled();
  });
});

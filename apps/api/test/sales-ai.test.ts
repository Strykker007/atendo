import { describe, expect, it, vi } from 'vitest';
import { canSeeSalesSignal } from '@atendo/shared';
import { decideSalesAnalysis } from '../src/modules/ai/ai-quota';
import { helpUserMessage, rudeLine, momentSeller, parseCheck, parseHelp, parseSignal, recentSellerLines, replyStats, salesContext, salesTranscript, signalSystemPrompt, talkRule } from '../src/modules/sales-ai/sales-ai';
import { SalesAiService } from '../src/modules/sales-ai/sales-ai.service';

/** IA de vendas (docs/ia-vendas.md). */

const t = (h: number, m: number) => new Date(Date.UTC(2026, 11, 7, h + 3, m));

describe('leitura da resposta da IA', () => {
  it('classificação válida, com texto em volta', () => {
    const s = parseSignal('Claro! {"intent":"ready","temperature":"hot","objection":"price","profile":null,"reason":"Pediu o total e a chave Pix","tip":"Mande o total e a chave Pix agora."} ok');
    expect(s).toEqual({ intent: 'ready', temperature: 'hot', objection: 'price', profile: null, stage: null, reason: 'Pediu o total e a chave Pix', tip: 'Mande o total e a chave Pix agora.', sellerTone: null, sellerTalk: null, sellerNote: null, suggestedReply: null });
    expect(parseSignal('{"intent":"ready","temperature":"hot","reason":"x","reply":"Fica R$ __ no total. Pix ou cartão?"}')?.suggestedReply).toBe('Fica R$ __ no total. Pix ou cartão?');
  });

  it('etapa e avaliação do vendedor', () => {
    const s = parseSignal('{"intent":"browsing","temperature":"cooling","stage":"discovery","reason":"x","seller_tone":"rude","seller_talk":"too_little","seller_note":"Você escreveu \\"me diz logo\\": soa impaciente.","tip":"y"}');
    // o termômetro vem da régua (talkRule), não da IA: o que ela mandar em seller_talk é ignorado
    expect(s).toMatchObject({ stage: 'discovery', sellerTone: 'rude', sellerTalk: null, sellerNote: 'Você escreveu "me diz logo": soa impaciente.' });
    expect(parseSignal('{"intent":"browsing","temperature":"warm","stage":"vender","reason":"x","seller_tone":"bravo","seller_talk":null,"seller_note":null}')).toMatchObject({ stage: null, sellerTone: null, sellerTalk: null, sellerNote: null });
  });

  it('pedir ajuda: conselho e mensagem; faltando um dos dois, recusa', () => {
    expect(parseHelp('{"advice":"Sondagem: pergunte antes do preço.","message":"É para você?\\nJá usa alguma marca?"}')).toEqual({ advice: 'Sondagem: pergunte antes do preço.', message: 'É para você?\nJá usa alguma marca?' });
    expect(parseHelp('{"advice":"x"}')).toBeNull();
  });

  it('pedir ajuda continua a conversa: as últimas trocas vão junto, a pergunta nova por último', () => {
    const h = Array.from({ length: 6 }, (_, i) => ({ question: `p${i}`, advice: `r${i}` }));
    const m = helpUserMessage({ contexto: 'ctx', transcript: 'CLIENTE: oi', history: h, question: 'e agora?' });
    expect(m).not.toContain('p1');
    expect(m).toContain('VENDEDOR PERGUNTOU: p5');
    expect(m.indexOf('<pedido_do_vendedor>')).toBeGreaterThan(m.indexOf('<conversa_com_vendedor>'));
    expect(helpUserMessage({ contexto: 'ctx', transcript: 't' })).not.toContain('conversa_com_vendedor');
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

function servico(opts: { evento?: any; pago?: any; msgs?: any[]; ia?: string; jaConferido?: boolean; empresaDesligada?: boolean; naoVenda?: boolean }) {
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
    conversation: {
      findUnique: vi.fn(async () => ({ tenant: { name: 'Farmácia X' }, contact: { salesAiOff: !!opts.naoVenda }, messages: opts.msgs ?? [] })),
      findFirst: vi.fn(async () => ({ contactId: 'ct1' })),
    },
    tenant: { findUnique: vi.fn(async () => ({ salesAiOn: !opts.empresaDesligada })), findUniqueOrThrow: vi.fn(async () => ({ salesAiOn: !opts.empresaDesligada })), update: vi.fn() },
    contact: { update: vi.fn() },
    conversationSalesSignal: { deleteMany: vi.fn() },
  };
  const ai: any = { available: vi.fn(async () => true), run: vi.fn(async () => opts.ia ?? ''), autoTranscribe: vi.fn(async () => new Map()) };
  const usage: any = { limits: vi.fn(async () => ({ status: 'active', limits: { features: ['sales_ai'] } })) };
  const queue: any = { add: vi.fn() };
  const aiUsage: any = { current: vi.fn(async () => ({ interactions: 12, costBrl: 3.5 })), summary: vi.fn(async () => ({ byKind: [{ kind: 'sales_signal', count: 40, costBrl: 0.8, tokensIn: 60000, tokensOut: 8000 }] })) };
  aiUsage.salesAnalyses = vi.fn(async () => 40);
  const credits: any = { wallet: vi.fn(async () => ({ balanceBrl: 0 })), markupPct: vi.fn(async () => 30) };
  const gateway: any = { emitSalesSignal: vi.fn() };
  return { svc: new SalesAiService(prisma, ai, usage, aiUsage, credits, gateway, queue), criados, ai, queue, gateway, usage, credits, prisma };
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
    expect(queue.add).toHaveBeenCalledWith('signal', { conversationId: 'c1', tenantId: 't1' }, expect.objectContaining({ deduplication: expect.objectContaining({ id: 'signal:c1', extend: true, replace: true }) }));
  });

  it('sem o recurso no plano: nada entra na fila', async () => {
    const { svc, queue } = servico({});
    (svc as any).usage.limits = vi.fn(async () => ({ status: 'active', limits: { features: [] } }));
    await svc.queueSignal('t2', 'c1');
    expect(queue.add).not.toHaveBeenCalled();
  });
});

describe('tempo real e consumo', () => {
  it('mensagem entra na fila: avisa a tela ("Analisando…"); terminou: avisa de novo', async () => {
    const { svc, gateway, queue } = servico({});
    await svc.queueSignal('t1', 'c1');
    expect(queue.add).toHaveBeenCalledWith('signal', { conversationId: 'c1', tenantId: 't1' }, expect.anything());
    expect(gateway.emitSalesSignal).toHaveBeenCalledWith('t1', 'c1', true);
    svc.signalDone('t1', 'c1');
    expect(gateway.emitSalesSignal).toHaveBeenLastCalledWith('t1', 'c1', false);
  });

  it('consumo: vendedor vê só as interações; gestor vê custo, teto e a IA de vendas por tipo', async () => {
    const { svc, usage, credits } = servico({});
    usage.limits.mockResolvedValue({ status: 'active', limits: { features: ['sales_ai'], includedAiInteractionsMonth: 100, aiMonthlyCostCap: 50, includedSalesAnalysesMonth: 40 } });
    const vendedor = await svc.usageOf({ id: 'v', tenantId: 't1', role: 'agent', permissions: [] } as any);
    // 40 de 40 e sem saldo: a análise automática está pausada
    expect(vendedor).toEqual({ period: expect.any(String), interactions: { used: 12, included: 100, overageAllowed: false }, analyses: { used: 40, included: 40, paused: true } });
    credits.wallet.mockResolvedValue({ balanceBrl: 1.04 });
    const gestor = await svc.usageOf({ id: 'g', tenantId: 't1', role: 'tenant_admin', permissions: [] } as any);
    // média 0,02/análise; com margem de 30% cada uma tira 0,026 do saldo → 1,04 paga 40
    expect(gestor).toMatchObject({ analyses: { paused: false }, costBrl: 3.5, costCapBrl: 50, creditBalanceBrl: 1.04, avgAnalysisCostBrl: 0.02, analysesWithCredit: 40, sales: { signal: { count: 40, tokens: 68000, costBrl: 0.8 }, help: { count: 0 } } });
  });
});

describe('avaliação do vendedor no MOMENTO (docs/ia-vendas.md#avaliação-do-vendedor)', () => {
  const v = (min: number, text: string) => ({ direction: 'out' as const, type: 'text', text, authorId: 'u1', createdAt: t(0, min) });
  const c = (min: number, text: string) => ({ direction: 'in' as const, type: 'text', text, createdAt: t(0, min) });
  // a conversa do teste de 08/12: grosseria no meio, recuperação depois
  const shampoo = [
    c(44, 'bom dia'), c(44, 'tem shampoo?'),
    v(44, 'ola, tem sim'), v(48, 'tem preferencia de marca?'), v(49, 'que merda cara, responde logo'),
    v(49, 'Para qual tipo de cabelo ou necessidade você procura? Temos algumas opções por aqui'),
    c(50, 'eu nao tenho marca, inclusive estou procurando indicacoes'),
    v(51, 'Para te indicar o ideal, me conta: seu cabelo é mais oleoso, seco, com química ou tem alguma queixa?'),
    c(53, 'algo para a hidratacao seria interessante, estou realmente com cabelo seco e em queda constante'),
  ];

  it('falas recentes: só as últimas 2 do vendedor — a grosseria antiga sai quando ele se corrige', () => {
    // duas falas boas depois do palavrão: ele sai da janela e o tom de agora reflete a melhora
    const r = recentSellerLines(shampoo);
    expect(r.split('\n')).toHaveLength(2);
    expect(r).not.toContain('que merda');
    expect(recentSellerLines(shampoo.slice(0, 6))).toContain('que merda');
  });

  it('régua: o termômetro olha o último bloco do vendedor, não a conversa inteira', () => {
    expect(talkRule(shampoo)).toEqual({ talk: 'balanced', why: '19 palavras, 1 pergunta' });
    expect(talkRule([c(0, 'tem protetor?'), v(1, 'tem')])).toEqual({ talk: 'too_little', why: 'resposta de 1 palavra, sem pergunta' });
    expect(talkRule([c(0, 'tem?'), v(1, 'sim'), v(1, 'temos várias'), v(2, 'e promoção também')])?.talk).toBe('too_much');
    expect(talkRule([c(0, 'tem dipirona?'), v(1, 'Temos sim, de várias marcas, a de referência, o genérico de dois laboratórios diferentes, o similar e também em comprimido, solução e efervescente, além de promoção de vitaminas, protetor solar, fraldas e dermocosméticos nesta semana, com entrega grátis para toda a cidade hoje')])).toEqual({ talk: 'too_much', why: '43 palavras para 2 do cliente' });
    expect(talkRule([c(0, 'oi')])).toBeNull();
  });

  it('prompt: desculpas só quando a loja errou, sem clichê de robô; dica sem a frase pronta', () => {
    const p = signalSystemPrompt('Farmácia X');
    expect(p).toContain('Desculpas só se a loja errou');
    expect(p).toContain('"pelo transtorno"');
    expect(p).toContain('sem a frase pronta');
    // enxuto: cada caractere se paga em toda análise (docs/ia-vendas.md#economia)
    expect(p.length).toBeLessThan(3600);
    expect(p).not.toContain('Uma única fala grosseira já é rude');
  });
});

describe('cota e economia (docs/ia-vendas.md#cota-e-saldo)', () => {
  const plano = (n?: number) => ({ status: 'active', limits: { includedSalesAnalysesMonth: n } as any });
  it('incluídas no plano → saldo de IA → pausa; nunca excedente na fatura', () => {
    expect(decideSalesAnalysis(plano(100), 99, 0)).toEqual({ ok: true });
    expect(decideSalesAnalysis(plano(100), 100, 5)).toEqual({ ok: true, credit: true });
    expect(decideSalesAnalysis(plano(100), 100, 0).ok).toBe(false);
    expect(decideSalesAnalysis(plano(undefined), 0, 0).ok).toBe(false); // sem cota no plano: só com saldo
    expect(decideSalesAnalysis({ status: 'suspended', limits: { includedSalesAnalysesMonth: 100 } as any }, 0, 50).ok).toBe(false);
  });

  it('grosseria evidente sem IA, nas falas recentes do vendedor', () => {
    const v = (text: string) => ({ direction: 'out' as const, type: 'text', text, authorId: 'u', createdAt: t(1, 0) });
    expect(rudeLine([v('que merda cara, responde logo')])).toBe('que merda cara, responde logo');
    expect(rudeLine([v('Já falei o preço')])).toBe('Já falei o preço');
    expect(rudeLine([v('Temos sim! Qual você procura?')])).toBeNull();
    expect(rudeLine([v('me diz logo'), v('Desculpa, qual remédio?'), v('Tenho genérico e referência')])).toBeNull();
    // mensagem automática não é o vendedor
    expect(rudeLine([{ direction: 'out', type: 'text', text: 'responde logo', createdAt: t(1, 0) }])).toBeNull();
  });

  it('fala do vendedor: atualiza sem chamar a IA e tira a mensagem pronta (a vez é do cliente)', async () => {
    const { svc, ai, prisma } = servico({});
    prisma.conversationSalesSignal = { findUnique: vi.fn(async () => ({ details: { sellerTone: 'cordial', reason: 'x' } })), update: vi.fn() };
    prisma.message = { findMany: vi.fn(async () => [
      { direction: 'out', type: 'text', text: 'já falei que tem', authorId: 'u', createdAt: t(1, 1) },
      { direction: 'in', type: 'text', text: 'tem dipirona?', createdAt: t(1, 0) },
    ]) };
    await svc.seller('c1');
    expect(ai.run).not.toHaveBeenCalled();
    expect(prisma.conversationSalesSignal.update.mock.calls[0][0].data.details).toMatchObject({ reason: 'x', suggestedReply: null, tip: null, sellerTone: 'rude', sellerTalk: 'too_little' });
  });
});

describe('trava do momento (docs/ia-vendas.md#avaliação-do-vendedor)', () => {
  const v = (text: string, min: number) => ({ direction: 'out' as const, type: 'text', text, authorId: 'u', createdAt: t(1, min) });
  const msgs = [v('que merda cara, responde logo', 0), v('Para qual tipo de cabelo?', 1), v('Me conta: oleoso ou seco?', 2)];
  it('nota que cita fala antiga já corrigida: tira o rude e a nota', () => {
    expect(momentSeller({ sellerTone: 'rude', sellerNote: 'Você escreveu "que merda cara, responde logo". Tente: "Claro!"' }, msgs)).toEqual({ sellerTone: 'neutral', sellerNote: null });
  });
  it('nota sobre fala recente ou só com a sugestão: mantém', () => {
    const recente = { sellerTone: 'neutral', sellerNote: 'Em "Me conta: oleoso ou seco?" faltou o nome' };
    expect(momentSeller(recente, msgs)).toEqual(recente);
    const sugestao = { sellerTone: 'cordial', sellerNote: 'Boa! Tente também: "Qual marca você usa?"' };
    expect(momentSeller(sugestao, msgs)).toEqual(sugestao);
  });
});

describe('ligar e desligar (docs/ia-vendas.md#ligar-e-desligar)', () => {
  it('desligada na empresa: nada entra na fila e nada é conferido', async () => {
    const { svc, queue, ai } = servico({ evento, empresaDesligada: true });
    await svc.queueSignal('t1', 'c1');
    await svc.check('c1');
    expect(queue.add).not.toHaveBeenCalled();
    expect(ai.run).not.toHaveBeenCalled();
  });
  it('desligar limpa o cache: vale na hora neste processo', async () => {
    const { svc, prisma, queue } = servico({});
    await svc.queueSignal('t1', 'c1');
    expect(queue.add).toHaveBeenCalledTimes(1);
    prisma.tenant.findUnique.mockResolvedValue({ salesAiOn: false });
    await svc.setOn('t1', false);
    await svc.queueSignal('t1', 'c1');
    expect(queue.add).toHaveBeenCalledTimes(1);
  });
  it('contato "Não é venda": conferência não roda', async () => {
    const { svc, criados, ai } = servico({ evento, naoVenda: true });
    await svc.check('c1');
    expect(criados).toHaveLength(0);
    expect(ai.run).not.toHaveBeenCalled();
  });
  it('marcar "Não é venda" grava no contato e apaga a análise que existia', async () => {
    const { svc, prisma } = servico({});
    await expect(svc.setContactOff({ id: 'u1', tenantId: 't1' } as any, 'c1', true)).resolves.toEqual({ contactOff: true });
    expect(prisma.contact.update).toHaveBeenCalledWith({ where: { id: 'ct1' }, data: { salesAiOff: true } });
    expect(prisma.conversationSalesSignal.deleteMany).toHaveBeenCalledWith({ where: { tenantId: 't1', conversation: { contactId: 'ct1' } } });
  });
});

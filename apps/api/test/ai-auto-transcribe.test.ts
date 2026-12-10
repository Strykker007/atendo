import { describe, expect, it, vi } from 'vitest';
import { withRequiredFeatures, featureRequiredBy, type PlanLimits } from '@atendo/shared';

vi.mock('../src/modules/ai/providers/transcribe', async (orig) => ({ ...(await orig<object>()), transcribeOn: () => true }));

import { AiService } from '../src/modules/ai/ai.service';
import { aiText, toMessages } from '../src/modules/ai/prompts';
import { queryFromHistory } from '../src/modules/ai/knowledge-text';
import { effectiveLimits } from '../src/modules/billing/plan-override';
import { normalizePlan } from '../src/modules/billing/plan-rules';

describe('aiText (o que a IA lê de um áudio)', () => {
  it('áudio transcrito entra pelo texto falado', () => {
    expect(aiText({ direction: 'in', text: null, type: 'audio', transcript: 'quanto custa a lente?' })).toBe('(áudio) quanto custa a lente?');
  });
  it('áudio sem transcrição não some: a IA sabe que houve um áudio', () => {
    expect(aiText({ direction: 'in', text: null, type: 'audio', transcript: null })).toBe('[o cliente mandou um áudio que não foi transcrito]');
    expect(aiText({ direction: 'in', text: null, type: 'audio', transcript: '' })).toBe('[áudio sem fala reconhecida]');
  });
  it('histórico do agente leva o áudio como mensagem do cliente', () => {
    const msgs = toMessages([
      { direction: 'in', text: 'oi' },
      { direction: 'out', text: 'Olá! Como posso ajudar?' },
      { direction: 'in', text: null, type: 'audio', transcript: 'queria saber da multifocal' },
    ]);
    expect(msgs.at(-1)).toEqual({ role: 'user', content: '(áudio) queria saber da multifocal' });
  });
  it('busca nos documentos usa o que foi falado no áudio, nunca o aviso', () => {
    expect(queryFromHistory([{ direction: 'in', text: null, type: 'audio', transcript: 'horário da piscina' }])).toBe('horário da piscina');
    expect(queryFromHistory([{ direction: 'in', text: null, type: 'audio', transcript: null }])).toBe('');
  });
});

describe('IA exige transcrição no plano', () => {
  it('IA nos fluxos e IA de vendas puxam a transcrição', () => {
    expect(withRequiredFeatures(['ai_flows'])).toContain('ai_transcribe');
    expect(withRequiredFeatures(['sales_ai'])).toContain('ai_transcribe');
    expect(withRequiredFeatures(['flows'])).toEqual(['flows']);
  });
  it('a caixa da transcrição fica travada enquanto a IA está marcada', () => {
    expect(featureRequiredBy('ai_transcribe', ['sales_ai', 'ai_transcribe'])).toEqual(['sales_ai']);
    expect(featureRequiredBy('ai_transcribe', ['ai_transcribe'])).toEqual([]);
  });
  it('plano gravado antes da regra já ganha a transcrição ao ler', () => {
    const l = effectiveLimits({ features: ['ai_flows'] } as PlanLimits, null, 'p1');
    expect(l.features).toContain('ai_transcribe');
  });
  it('plano salvo grava a transcrição junto', () => {
    const n = normalizePlan({ priceMonth: 100, billingModel: 'fixed', limits: { features: ['sales_ai'] } });
    expect((n.limits as { features: string[] }).features).toContain('ai_transcribe');
  });
});

describe('AiService.autoTranscribe', () => {
  function make(opts: { on?: boolean; feature?: boolean; locked?: boolean } = {}) {
    const prisma = {
      tenant: { findUnique: vi.fn().mockResolvedValue({ aiAutoTranscribe: opts.on ?? true }) },
      message: { findUnique: vi.fn().mockResolvedValue({ mediaUrl: 'media/t1/a.ogg', transcript: 'texto do colega' }) },
    };
    const usage = { limits: vi.fn().mockResolvedValue({ limits: { features: opts.feature === false ? [] : ['ai_transcribe'] }, status: 'active' }) };
    const redis = { set: vi.fn().mockResolvedValue(opts.locked ? null : 'OK'), del: vi.fn().mockResolvedValue(1) };
    const svc = new AiService(prisma as any, {} as any, {} as any, usage as any, {} as any, {} as any, {} as any, redis as any);
    const transcribe = vi.spyOn(svc, 'transcribe').mockResolvedValue({ transcript: 'quero a lente', transcriptWords: null, cached: false });
    return { svc, transcribe, redis };
  }
  const audio = (id: string, transcript: string | null = null) => ({ id, type: 'audio', transcript, internal: false });

  it('transcreve só áudios sem texto, no máximo os 3 mais recentes', async () => {
    const { svc, transcribe } = make();
    const r = await svc.autoTranscribe('t1', 'c1', [audio('a1'), audio('a2'), { id: 't', type: 'text', transcript: null, internal: false }, audio('a3', 'já tinha'), audio('a4'), audio('a5')]);
    expect(transcribe.mock.calls.map((c) => c[2])).toEqual(['a2', 'a4', 'a5']);
    expect(r.get('a5')).toBe('quero a lente');
  });
  it('desligada na empresa: não transcreve nem cobra', async () => {
    const { svc, transcribe } = make({ on: false });
    expect((await svc.autoTranscribe('t1', 'c1', [audio('a1')])).size).toBe(0);
    expect(transcribe).not.toHaveBeenCalled();
  });
  it('sem a feature no plano: não transcreve', async () => {
    const { svc, transcribe } = make({ feature: false });
    await svc.autoTranscribe('t1', 'c1', [audio('a1')]);
    expect(transcribe).not.toHaveBeenCalled();
  });
  it('outro já está transcrevendo o mesmo áudio: espera o texto em vez de cobrar de novo', async () => {
    const { svc, transcribe } = make({ locked: true });
    const r = await svc.autoTranscribe('t1', 'c1', [audio('a1')]);
    expect(transcribe).not.toHaveBeenCalled();
    expect(r.get('a1')).toBe('texto do colega');
  });
  it('falha na transcrição não derruba a IA', async () => {
    const { svc, transcribe } = make();
    transcribe.mockRejectedValue(new Error('sem saldo'));
    await expect(svc.autoTranscribe('t1', 'c1', [audio('a1')])).resolves.toEqual(new Map());
  });
});

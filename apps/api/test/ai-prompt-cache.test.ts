import { describe, expect, it } from 'vitest';
import { aiCostUsd, type AiAgentConfig } from '@atendo/shared';
import { agentSystemParts, agentSystemPrompt, type AgentCatalog } from '../src/modules/ai/agent-prompt';
import { systemBlocks } from '../src/modules/ai/providers/anthropic.provider';

const catalog: AgentCatalog = { departments: [], tags: [], closeReasons: [], customFields: [] };
const agent: AiAgentConfig = {
  name: 'Ana', persona: 'Você é a Ana, do Condomínio Modelo.', tone: 'friendly', rules: 'Nunca prometa reserva.', knowledge: 'Portaria 24h.',
  stages: [
    { id: 'inicio', name: 'Boas-vindas', goal: 'Cumprimente.', transitions: [{ to: 'duvida', when: 'perguntou algo' }], tools: [] },
    { id: 'duvida', name: 'Dúvida', goal: 'Responda pelo regimento.', transitions: [], tools: [] },
  ],
  targets: { departmentIds: [], tagIds: [], closeReasonIds: [], contactFields: [] },
  maxReplies: 20, isActive: true,
};
const fullDocs = [{ name: 'Regimento', text: 'Art. 12 — A piscina funciona das 8h às 22h.' }];
const base = { agent, businessName: 'Condomínio Modelo', catalog, fullDocs };

describe('agentSystemParts (cache de prompt)', () => {
  it('prefixo estável é igual entre contatos e etapas', () => {
    const a = agentSystemParts({ ...base, stage: agent.stages[0], contactName: 'João' });
    const b = agentSystemParts({ ...base, stage: agent.stages[1], contactName: 'Maria' });
    expect(a.stable).toBe(b.stable);
    expect(a.variable).not.toBe(b.variable);
  });

  it('documento inteiro fica no estável; contato e etapa ficam fora', () => {
    const { stable, variable } = agentSystemParts({ ...base, stage: agent.stages[1], contactName: 'João' });
    expect(stable).toContain('Art. 12');
    expect(stable).toContain('Nunca prometa reserva.');
    expect(stable).not.toContain('João');
    expect(stable).not.toContain('ETAPA ATUAL');
    expect(variable).toContain('O contato se chama João.');
    expect(variable).toContain('ETAPA ATUAL: Dúvida');
  });

  it('trechos buscados (mudam a cada mensagem) ficam fora do estável', () => {
    const sources = [{ docId: 'd', docName: 'Regimento', heading: null, text: 'Art. 30 — Mudanças só de dia.', score: 1 }] as any;
    const { stable, variable } = agentSystemParts({ agent, businessName: 'Condomínio Modelo', catalog, stage: agent.stages[0], sources });
    expect(stable).not.toContain('Art. 30');
    expect(variable).toContain('Art. 30');
  });

  it('o prompt inteiro começa pelo prefixo estável', () => {
    const input = { ...base, stage: agent.stages[0], contactName: 'João' };
    expect(agentSystemPrompt(input).startsWith(agentSystemParts(input).stable)).toBe(true);
  });
});

describe('systemBlocks (Anthropic)', () => {
  it('marca só o prefixo com cache_control', () => {
    const blocks = systemBlocks('ESTÁVEL\n\nvariável', 'ESTÁVEL'.length) as any[];
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toEqual({ type: 'text', text: 'ESTÁVEL', cache_control: { type: 'ephemeral' } });
    expect(blocks[1].cache_control).toBeUndefined();
  });
  it('sem prefixo, manda texto simples como antes', () => {
    expect(systemBlocks('só texto')).toBe('só texto');
  });
});

describe('aiCostUsd com cache', () => {
  const model = 'claude-haiku-4-5-20251001';
  it('sem cache, preço cheio como antes', () => {
    expect(aiCostUsd(model, 10_000, 0)).toBeCloseTo(0.01, 6);
  });
  it('leitura do cache sai a 0,1× e gravação a 1,25×', () => {
    // 36 mil tokens de regimento lidos do cache + 1 mil sem cache
    expect(aiCostUsd(model, 37_000, 0, { read: 36_000 })).toBeCloseTo(0.0036 + 0.001, 6);
    expect(aiCostUsd(model, 37_000, 0, { write: 36_000 })).toBeCloseTo(0.045 + 0.001, 6);
  });
  it('modelo sem preço de cache cobra cheio (nunca subestima)', () => {
    expect(aiCostUsd('modelo-desconhecido', 1000, 0, { read: 1000 })).toBe(aiCostUsd('modelo-desconhecido', 1000, 0));
  });
  it('cache maior que a entrada não gera custo negativo', () => {
    expect(aiCostUsd(model, 100, 0, { read: 500 })).toBeGreaterThanOrEqual(0);
  });
});

import { BadRequestException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { AGENT_MAX_STAGES, AGENT_TOOL_KEYS, type AgentStage } from '@atendo/shared';

/** Texto de campo livre (vem do corpo da requisição): só string, aparada e cortada. */
export const clipField = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/**
 * Normaliza e valida o roteiro. Etapas com id único (gera quando falta), destino de transição
 * só para etapa que existe (e nunca ela mesma), ferramenta só das conhecidas.
 */
export function cleanStages(raw: unknown): AgentStage[] {
  if (!Array.isArray(raw) || !raw.length) throw new BadRequestException('O agente precisa de pelo menos uma etapa.');
  if (raw.length > AGENT_MAX_STAGES) throw new BadRequestException(`No máximo ${AGENT_MAX_STAGES} etapas.`);
  const seen = new Set<string>();
  const stages = raw.map((s, i) => {
    const o = (s ?? {}) as Record<string, unknown>;
    let id = clipField(o.id, 60) || randomUUID().slice(0, 8);
    if (seen.has(id)) id = `${id}-${i}`;
    seen.add(id);
    const name = clipField(o.name, 60) || `Etapa ${i + 1}`;
    const goal = clipField(o.goal, 3000);
    if (!goal) throw new BadRequestException(`A etapa "${name}" precisa dizer o que a IA faz nela.`);
    const tools = Array.isArray(o.tools) ? [...new Set(o.tools.filter((t): t is AgentStage['tools'][number] => AGENT_TOOL_KEYS.includes(t as never)))] : [];
    return { id, name, goal, tools, transitions: Array.isArray(o.transitions) ? o.transitions : [] } as AgentStage;
  });
  const ids = new Set(stages.map((s) => s.id));
  for (const s of stages) {
    s.transitions = (s.transitions as unknown[])
      .map((t) => { const o = (t ?? {}) as Record<string, unknown>; return { to: clipField(o.to, 60), when: clipField(o.when, 500) }; })
      .filter((t) => t.to !== s.id && ids.has(t.to) && t.when)
      .slice(0, 6);
  }
  return stages;
}

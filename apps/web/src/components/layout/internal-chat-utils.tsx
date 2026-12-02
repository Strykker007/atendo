'use client';
import { type InternalChat } from '@/lib/hooks';

export const clamp = (v: number, min: number, max: number) => Math.min(Math.max(v, min), Math.max(min, max));

export const iniciais = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase()).join('');

export const hora = (d: string) => new Date(d).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

/** Conversa direta (não grupo, não suporte): o id do outro membro — é quem tem online/offline. */
export function outroDaDireta(c: InternalChat, meId: string | undefined): string | null {
  if (c.isGroup || c.isSupport || c.isStaff) return null;
  return c.members.find((m) => m.id !== meId)?.id ?? null;
}

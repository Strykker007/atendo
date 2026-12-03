'use client';
import { CheckCheck } from 'lucide-react';
import { cn, formatPreview } from '@/lib/utils';

/**
 * Prévia da última mensagem na lista e no kanban. Quando fomos nós que mandamos por último
 * (painel, robô ou celular), vem "✓✓ Você:" na frente, como no WhatsApp — sem isso não dá para
 * saber, olhando a lista, se a conversa está com a gente ou com o contato.
 */
export function LastPreview({ preview, direction, destaque, className }: { preview: string | null | undefined; direction?: 'in' | 'out' | null; destaque?: boolean; className?: string }) {
  const nossa = direction === 'out';
  return (
    <span className={cn('text-xs truncate min-w-0', destaque ? 'text-ink' : 'text-muted', className)} title={nossa ? 'Você mandou a última mensagem' : undefined}>
      {nossa && (
        <>
          <CheckCheck size={12} className="inline align-[-2px] mr-0.5 text-accent" aria-hidden />
          <span className="font-medium">Você: </span>
        </>
      )}
      {formatPreview(preview)}
    </span>
  );
}

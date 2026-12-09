'use client';
import { AlertCircle, Check, CheckCheck } from 'lucide-react';
import { cn, formatPreview } from '@/lib/utils';

/**
 * Prévia da última mensagem na lista e no kanban. Quando fomos nós que mandamos por último
 * (painel, robô ou celular), vem "✓✓ Você:" na frente, como no WhatsApp — sem isso não dá para
 * saber, olhando a lista, se a conversa está com a gente ou com o contato. Os ticks seguem o
 * status real da última enviada (✓ enviada, ✓✓ entregue, ✓✓ azul lida); sem status, ✓✓ neutro.
 */
export function LastPreview({ preview, direction, status, destaque, className }: { preview: string | null | undefined; direction?: 'in' | 'out' | null; status?: string | null; destaque?: boolean; className?: string }) {
  const nossa = direction === 'out';
  return (
    <span className={cn('text-xs truncate min-w-0', destaque ? 'text-ink' : 'text-muted', className)} title={nossa ? 'Você mandou a última mensagem' : undefined}>
      {nossa && (
        <>
          <Tick status={status} />
          <span className="font-medium">Você: </span>
        </>
      )}
      {formatPreview(preview)}
    </span>
  );
}

function Tick({ status }: { status?: string | null }) {
  const cls = 'inline align-[-2px] mr-0.5';
  if (status === 'failed') return <AlertCircle size={12} className={cn(cls, 'text-danger')} aria-label="Falha no envio" />;
  if (status === 'pending' || status === 'sent') return <Check size={12} className={cn(cls, 'text-faint')} aria-label="Enviada" />;
  if (status === 'read') return <CheckCheck size={12} className={cn(cls, 'text-chat-tick-read')} aria-label="Lida" />;
  return <CheckCheck size={12} className={cn(cls, 'text-faint')} aria-label={status === 'delivered' ? 'Entregue' : undefined} aria-hidden={status !== 'delivered'} />;
}

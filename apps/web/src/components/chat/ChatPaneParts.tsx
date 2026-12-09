'use client';
import { Fragment, useState } from 'react';
import { Lock, StickyNote, ReceiptText } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Send, Clock } from 'lucide-react';
import { cn } from '@/lib/utils';
import { toast } from '@/components/ui/Toast';
import { useEditMessage, useColdQuota, type Message } from '@/lib/hooks';
import { Modal, inputCls } from '@/components/ui/Modal';
import { ASSINATURA } from './message-utils';
import { noteShortcutLabel } from '@/lib/note-shortcut';


/**
 * Abas logo acima do campo: "Mensagem para o contato" | "Nota interna". Antes a nota era um
 * ícone perdido na barra de atalhos e pouca gente achava — a aba deixa o modo sempre à vista.
 */
export function AbasDoEnvio({ nota, onNota, podeNota, onOrcamento }: { nota: boolean; onNota: (v: boolean) => void; podeNota: boolean; /** abre o orçamento (o link vai para o campo da mensagem) */ onOrcamento?: () => void }) {
  const aba = (ativa: boolean, cor: string) => cn(
    'inline-flex items-center gap-1.5 rounded-t-lg border-b-2 px-3 py-1 text-[12px] font-semibold transition-colors',
    ativa ? cor : 'border-transparent text-muted hover:text-ink',
  );
  return (
    <div role="tablist" className="flex items-end gap-1 border-b border-line/70">
      {/* mousedown sem default: clicar na aba não tira o foco do campo (o efeito foca o do modo novo) */}
      <button type="button" role="tab" aria-selected={!nota} onMouseDown={(e) => e.preventDefault()} onClick={() => onNota(false)} className={aba(!nota, 'border-accent text-accent-ink')}>
        <Send size={12} /> Mensagem para o contato
      </button>
      {podeNota && (
        <button type="button" role="tab" aria-selected={nota} onMouseDown={(e) => e.preventDefault()} onClick={() => onNota(true)} title={`Só a equipe vê — nunca vai para o WhatsApp (${noteShortcutLabel()})`} className={aba(nota, 'border-warn bg-warn/15 text-warn-ink')}>
          <StickyNote size={12} /> Nota interna <Lock size={11} className={nota ? '' : 'text-faint'} />
        </button>
      )}
      {onOrcamento && (
        <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={onOrcamento} title="Gerar orçamento / pedido — no WhatsApp vai só o link seguro" className="inline-flex items-center gap-1.5 rounded-t-lg border-b-2 border-transparent px-3 py-1 text-[12px] font-semibold text-muted hover:text-ink">
          <ReceiptText size={12} /> Orçamento
        </button>
      )}
      {nota && <span className="ml-auto pb-1 text-[11px] text-warn-ink/80 hidden sm:inline whitespace-nowrap">🔒 Visível só para a equipe · {noteShortcutLabel()} alterna · Esc sai</span>}
    </div>
  );
}

/**
 * Aviso acima do campo quando o contato não escreve há 24h num número QR e as vagas diárias de
 * contato frio acabaram (docs/envio.md#envio-frio). Com vaga sobrando, não aparece nada.
 */
export function ColdContactNotice({ numberId }: { numberId: string }) {
  const cota = useColdQuota(numberId);
  if (!cota.data) return null;
  const restam = Math.max(0, cota.data.max - cota.data.used);
  if (restam) return null;
  const libera = cota.data.resetsAt ? new Date(cota.data.resetsAt).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : null;
  return (
    <div className="flex items-start gap-2 rounded-lg px-3 py-2 text-[12.5px] bg-warn-soft text-warn-ink">
      <Clock size={14} className="shrink-0 mt-0.5" />
      <span>
        Este número já iniciou conversa com <b>{cota.data.max} contatos novos</b> hoje{libera ? <>; uma vaga libera em <b>{libera}</b></> : null}.
        {' '}Se você já falou com este contato hoje, pode continuar. Quando ele responder, este aviso some.
      </span>
    </div>
  );
}

/**
 * Editar a própria mensagem. A assinatura do atendente (`*Nome:*` na 1ª linha) fica de fora do
 * campo e volta igual no envio — editar não pode "desassinar" a mensagem.
 */
export function EditMessageModal({ m, onClose }: { m: Message; onClose: () => void }) {
  const assinatura = ASSINATURA.exec(m.text ?? '')?.[0] ?? '';
  const [texto, setTexto] = useState((m.text ?? '').slice(assinatura.length));
  const editar = useEditMessage();
  const mudou = texto.trim() && assinatura + texto.trim() !== m.text;
  async function salvar() {
    try {
      await editar.mutateAsync({ conversationId: m.conversationId, messageId: m.id, text: assinatura + texto.trim() });
      toast.ok(m.status === 'pending' ? 'Mensagem editada antes de sair' : 'Mensagem editada também no WhatsApp do contato');
      onClose();
    } catch (err) { toast.err(err); }
  }
  return (
    <Modal open onClose={onClose} title="Editar mensagem">
      <div className="space-y-3">
        <textarea
          autoFocus
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (mudou) void salvar(); } }}
          rows={4}
          maxLength={4096}
          className={cn(inputCls, 'resize-none')}
        />
        <p className="text-xs text-faint">O WhatsApp aceita editar até 15 minutos depois do envio. O contato vê o texto novo marcado como editado, e o anterior fica no histórico do atendimento.</p>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Cancelar</Button>
          <Button onClick={salvar} disabled={!mudou} loading={editar.isPending} loadingText="Salvando…">Salvar</Button>
        </div>
      </div>
    </Modal>
  );
}

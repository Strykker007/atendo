'use client';
import { useState } from 'react';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { toast } from '@/components/ui/Toast';
import { useSendTemplate } from '@/lib/hooks';
import type { MessageTemplate } from '@atendo/shared';
import { TemplateFields, useTemplateChoice } from './TemplateFields';

/**
 * Template pelo composer: a janela de 24h da Meta fechou e só template aprovado reabre o
 * diálogo. Sai pelo número da conversa (`expectedNumberId` confere), como qualquer resposta.
 * `template`: aberto pelas respostas rápidas (docs/envio.md#templates-nas-respostas-rápidas), já
 * com o template escolhido — vale com a janela aberta ou fechada.
 */
export function TemplateSendModal({ conversationId, numberId, template, onClose }: { conversationId: string; numberId: string; template?: Pick<MessageTemplate, 'name' | 'language' | 'bodyParams'>; onClose: () => void }) {
  const choice = useTemplateChoice(numberId, true, template ? { name: template.name, language: template.language, header: {}, body: template.bodyParams[0] ? { [template.bodyParams[0]]: '{{contact.first_name}}' } : {} } : null);
  const send = useSendTemplate(conversationId, numberId);
  // uma chave por abertura: clique duplo não manda duas vezes
  const [idempotencyKey] = useState(() => crypto.randomUUID());

  async function enviar() {
    if (!choice.value) return;
    try {
      await send.mutateAsync({ template: choice.value, idempotencyKey });
      toast.ok('Template enviado. Quando o contato responder, a conversa volta ao normal.');
      onClose();
    } catch (err) { toast.err(err); }
  }

  return (
    <Modal open onClose={onClose} title="Enviar template">
      <div className="space-y-4">
        <p className="text-sm text-muted">{template ? 'Template aprovado pela Meta. Preencha as variáveis e confira a prévia antes de enviar.' : 'O contato não escreve há mais de 24h. Na API oficial só dá para retomar a conversa com um template aprovado pela Meta.'}</p>
        <TemplateFields choice={choice} />
        <div className="flex justify-end gap-2 pt-1">
          <Button variant="ghost" onClick={onClose}>Cancelar</Button>
          <Button onClick={enviar} disabled={!choice.valid} loading={send.isPending} loadingText="Enviando…">Enviar template</Button>
        </div>
      </div>
    </Modal>
  );
}

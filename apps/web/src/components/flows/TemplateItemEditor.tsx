'use client';
import { useEffect, useRef } from 'react';
import type { ContentItem } from '@atendo/shared';
import { inputCls } from '@/components/ui/Modal';
import { useNumbers } from '@/lib/hooks';
import { TemplateFields, useTemplateChoice } from '@/components/chat/TemplateFields';

/**
 * Item "Template" do bloco Conteúdo (docs/fluxos.md#template). O template é escolhido num número
 * oficial; na hora, conversa em número oficial manda o template (conferido no número de envio) e
 * conversa em QR Code manda o texto dele. Valores aceitam {{variáveis}} do fluxo e do contato.
 */
export function TemplateItemEditor({ item, onChange }: { item: ContentItem; onChange: (patch: Partial<ContentItem>) => void }) {
  const numeros = useNumbers();
  const oficiais = (numeros.data ?? []).filter((n) => n.provider === 'meta' && n.isActive);
  const numberId = item.templateNumberId ?? null;
  // sem número escolhido e só um oficial: já usa ele
  useEffect(() => {
    if (!numberId && oficiais.length === 1) onChange({ templateNumberId: oficiais[0].id });
  }, [numberId, oficiais.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const choice = useTemplateChoice(numberId, !!numberId, item.template ?? null);
  // cada mudança no seletor vai para o desenho do fluxo (sem regravar o mesmo valor em loop)
  const last = useRef(JSON.stringify(item.template ?? null));
  useEffect(() => {
    const v = JSON.stringify(choice.value);
    if (!choice.value || v === last.current) return;
    last.current = v;
    onChange({ template: choice.value });
  }, [choice.value]); // eslint-disable-line react-hooks/exhaustive-deps

  if (numeros.data && !oficiais.length) {
    return <p className="rounded-lg bg-warn-soft px-3 py-2 text-[12px] text-warn-ink">Template precisa de um número da API oficial (Meta) cadastrado para escolher o modelo aprovado.</p>;
  }
  return (
    <div className="space-y-2">
      {oficiais.length > 1 && (
        <select className={inputCls} value={numberId ?? ''} onChange={(e) => onChange({ templateNumberId: e.target.value || undefined, template: undefined })}>
          <option value="">Escolha o número oficial do template…</option>
          {oficiais.map((n) => <option key={n.id} value={n.id}>{n.label}</option>)}
        </select>
      )}
      {numberId && <TemplateFields choice={choice} hint={<>Os valores aceitam {'{{variáveis}}'} do fluxo e do contato.</>} />}
      <p className="text-[10.5px] text-faint">Conversa em número oficial: sai como template (vale fora da janela de 24h). Conversa em QR Code: sai o texto do template como mensagem comum.</p>
    </div>
  );
}

'use client';
import { useEffect, useRef, useState } from 'react';
import { FileUp } from 'lucide-react';
import { toast } from '@/components/ui/Toast';

const temArquivo = (e: React.DragEvent) => e.dataTransfer.types.includes('Files');

/**
 * Arrastar arquivo para a conversa, como no WhatsApp Web (docs/08-frontend.md#arrastar-arquivo):
 * soltar **não envia**, abre a mesma prévia do clipe. `pode()` diz se agora dá para anexar
 * (campo de mensagem liberado); quando não dá, o navegador nem mostra que aceita.
 *
 * Os eventos vão na área das mensagens e no campo de envio: soltar fora de uma área que trata
 * o arquivo faz o navegador abrir o arquivo na aba, e o painel se perde.
 */
export function useFileDrop({ conversationId, pode, onArquivo }: {
  conversationId: string | null;
  pode: () => boolean;
  onArquivo: (f: File) => void;
}) {
  const [arrastando, setArrastando] = useState(false);
  // dragenter/dragleave disparam a cada filho atravessado: conta para saber quando saiu de vez
  const dentro = useRef(0);
  useEffect(() => { dentro.current = 0; setArrastando(false); }, [conversationId]);

  const handlers = {
    onDragEnter(e: React.DragEvent) {
      if (!temArquivo(e)) return;
      e.preventDefault();
      dentro.current++;
      if (pode()) setArrastando(true);
    },
    onDragOver(e: React.DragEvent) {
      if (!temArquivo(e)) return;
      e.preventDefault(); // sem isso o navegador abre o arquivo na aba
      e.dataTransfer.dropEffect = pode() ? 'copy' : 'none';
    },
    onDragLeave(e: React.DragEvent) {
      if (!temArquivo(e)) return;
      dentro.current = Math.max(0, dentro.current - 1);
      if (!dentro.current) setArrastando(false);
    },
    onDrop(e: React.DragEvent) {
      if (!temArquivo(e)) return;
      e.preventDefault();
      dentro.current = 0;
      setArrastando(false);
      if (!pode()) return;
      const arquivos = Array.from(e.dataTransfer.files);
      if (!arquivos.length) return;
      if (arquivos.length > 1) toast.warn(`Um arquivo por vez: abri "${arquivos[0].name}".`);
      onArquivo(arquivos[0]);
    },
  };
  return { arrastando, handlers };
}

/** Faixa sobre as mensagens enquanto o arquivo está sendo arrastado. */
export function FileDropOverlay({ texto }: { texto: string }) {
  return (
    <div className="pointer-events-none absolute inset-2 z-20 rounded-xl border-2 border-dashed border-accent bg-panel/90 grid place-items-center">
      <div className="text-center text-ink space-y-2">
        <FileUp size={36} className="mx-auto text-accent" />
        <div className="text-sm font-medium">{texto}</div>
        <div className="text-xs text-muted">Abre a prévia antes de enviar</div>
      </div>
    </div>
  );
}

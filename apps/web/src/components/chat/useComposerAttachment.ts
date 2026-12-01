import { useEffect, useState } from 'react';
import { useUI } from '@/lib/store';
import { type Upload } from '@/lib/hooks';
import { SECURE_MEDIA_DEFAULT_HOURS, SECURE_MEDIA_MIMES } from '@atendo/shared';
import { useCreateSecureMedia } from '@/lib/hooks';

/**
 * Anexo do campo de mensagem e a foto protegida (docs/foto-protegida.md): a mídia vai por link com
 * validade. Extraído do ChatPane (docs/plano-arquitetura.md, Fase 2).
 */
export function useComposerAttachment() {
  const [attachment, setAttachment] = useState<Upload | null>(null);
  const [uploading, setUploading] = useState(false);
  // foto protegida (docs/foto-protegida.md): a mídia vai por link com validade, não pelo WhatsApp.
  // A escolha fica lembrada; a validade volta ao padrão (1 dia) a cada anexo
  const protegidaLigada = useUI((s) => s.securePhotos);
  const setProtegida = useUI((s) => s.setSecurePhotos);
  const [validade, setValidade] = useState<number>(SECURE_MEDIA_DEFAULT_HOURS);
  useEffect(() => { setValidade(SECURE_MEDIA_DEFAULT_HOURS); }, [attachment?.key]);
  const criarProtegida = useCreateSecureMedia();
  const podeProteger = !!attachment && (SECURE_MEDIA_MIMES as readonly string[]).includes(attachment.mimeType);
  const protegida = podeProteger && protegidaLigada;
  return { attachment, criarProtegida, podeProteger, protegida, setAttachment, setProtegida, setUploading, setValidade, uploading, validade };
}

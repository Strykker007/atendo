import { useEffect, useRef, useState } from 'react';
import { toast } from '@/components/ui/Toast';
import { uploadFile, type Upload } from '@/lib/hooks';
import { useMention } from './MentionSuggest';

/** Extraído de ChatPane (docs/plano-arquitetura.md, Fase 2): estado e efeitos de um bloco só. */
export function useInternalNoteDraft({ conversationId }: { conversationId: string | null }) {
  // Modo nota interna: o composer vira âmbar e o que sai é NOTA (só a equipe vê, nunca vai ao
  // WhatsApp). Vale em qualquer conversa; na de outra pessoa é o único jeito de escrever (cadeado).
  // Texto separado do da resposta: desligar o modo nunca manda a nota para o cliente por engano.
  // Reseta ao trocar de conversa.
  const [modoNota, setModoNota] = useState(false);
  const [textoNota, setTextoNota] = useState('');
  useEffect(() => { setModoNota(false); setTextoNota(''); }, [conversationId]);
  const notaRef = useRef<HTMLTextAreaElement>(null);
  // imagem na nota (print do atendimento, docs/notas-internas.md#imagem): botão, Ctrl+V ou arrastar.
  // Antes de subir, abre o editor para riscar (`ImageMarkup`); o arquivo local fica guardado para
  // marcar de novo sem baixar do storage (o canvas não exporta imagem de outra origem)
  const [imagemNota, setImagemNota] = useState<Upload | null>(null);
  const [arquivoNota, setArquivoNota] = useState<{ blob: Blob; nome: string } | null>(null);
  const [marcando, setMarcando] = useState<{ blob: Blob; nome: string; nova: boolean } | null>(null);
  const [subindoImagem, setSubindoImagem] = useState(false);
  const imagemNotaInput = useRef<HTMLInputElement>(null);
  useEffect(() => { setImagemNota(null); setArquivoNota(null); setMarcando(null); }, [conversationId]);
  function anexarNaNota(file: File | null | undefined) {
    if (!file) return;
    if (!file.type.startsWith('image/')) return toast.err(new Error('Na nota interna só vai imagem (print, foto).'));
    // print colado vem sem nome: dá um, para o download fazer sentido
    const nome = file.name && file.name !== 'image.png' ? file.name : `print-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.png`;
    setMarcando({ blob: file, nome, nova: true });
  }
  async function subirImagemNota(blob: Blob, nome: string) {
    const tipo = blob.type || 'image/png';
    const final = nome.replace(/\.[a-z0-9]+$/i, '') + (tipo === 'image/jpeg' ? '.jpg' : '.png');
    if (blob.size > 10 * 1024 * 1024) return toast.err(new Error('Imagem grande demais para a nota (máx. 10 MB).'));
    setSubindoImagem(true);
    try {
      setImagemNota(await uploadFile(new File([blob], final, { type: tipo })));
      setArquivoNota({ blob, nome: final });
      requestAnimationFrame(() => notaRef.current?.focus());
    } catch (err) {
      toast.err(err);
    } finally {
      setSubindoImagem(false);
    }
  }
  // @menção com sugestão da equipe no campo da nota (docs/notas-internas.md#avisos)
  const mencao = useMention(textoNota, setTextoNota, notaRef);
  return { anexarNaNota, arquivoNota, imagemNota, imagemNotaInput, marcando, mencao, modoNota, notaRef, setArquivoNota, setImagemNota, setMarcando, setModoNota, setTextoNota, subindoImagem, subirImagemNota, textoNota };
}

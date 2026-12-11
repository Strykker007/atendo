'use client';
import { useRef, useState } from 'react';
import { FileText, Image as ImageIcon, Loader2, Music, Paperclip, Trash2, Video } from 'lucide-react';
import { AGENT_MAX_FILES, CONTENT_MEDIA_RULES, contentMediaError, type AgentFile, type ContentMediaKind } from '@atendo/shared';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/Button';
import { inputCls } from '@/components/ui/Modal';
import { uploadFile } from '@/lib/hooks';

const ICON: Record<ContentMediaKind, React.ReactNode> = { image: <ImageIcon size={15} />, video: <Video size={15} />, document: <FileText size={15} />, audio: <Music size={15} /> };
const ACCEPT = [...CONTENT_MEDIA_RULES.image.mimes, ...CONTENT_MEDIA_RULES.video.mimes, ...CONTENT_MEDIA_RULES.document.mimes, ...CONTENT_MEDIA_RULES.audio.mimes, '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.pptx', '.mp3', '.ogg', '.m4a'].join(',');

/** Formato pelo tipo do arquivo; sem tipo conhecido, vai como documento. */
function kindOf(mime: string): ContentMediaKind {
  for (const k of ['image', 'video', 'audio'] as const) if (CONTENT_MEDIA_RULES[k].mimes.includes(mime) || mime.startsWith(`${k}/`)) return k;
  return 'document';
}

/**
 * Arquivos do agente (docs/agente-ia.md#arquivos): foto, vídeo ou documento com o "quando enviar".
 * A IA lê só a descrição e pede o envio; o sistema manda o arquivo. Vale ao salvar o agente.
 */
export function AgentFiles({ files, onChange }: { files: AgentFile[]; onChange: (f: AgentFile[]) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [subindo, setSubindo] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const upd = (id: string, p: Partial<AgentFile>) => onChange(files.map((f) => (f.id === id ? { ...f, ...p } : f)));

  async function escolher(list: FileList | null) {
    const file = list?.[0];
    if (!file) return;
    const kind = kindOf(file.type);
    const err = contentMediaError(kind, file.type || undefined, file.size);
    if (err) return setErro(err);
    setErro(null);
    setSubindo(true);
    try {
      const up = await uploadFile(file);
      onChange([...files, { id: Math.random().toString(36).slice(2, 10), kind, mediaKey: up.key, mediaName: up.fileName, mimeType: up.mimeType, size: up.size, description: '' }]);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setErro(/too large|413/i.test(msg) ? 'Arquivo maior que o limite de upload do servidor.' : msg);
    } finally {
      setSubindo(false);
      if (input.current) input.current.value = '';
    }
  }

  return (
    <div className="space-y-3">
      {files.map((f) => (
        <div key={f.id} className="rounded-xl border border-line p-3 space-y-2">
          <div className="flex items-center gap-2 text-sm text-ink min-w-0">
            <span className="text-accent shrink-0">{ICON[f.kind]}</span>
            <span className="truncate font-medium">{f.mediaName ?? CONTENT_MEDIA_RULES[f.kind].label}</span>
            <span className="text-xs text-muted shrink-0">{CONTENT_MEDIA_RULES[f.kind].label}</span>
            <span className="flex-1" />
            <button type="button" onClick={() => onChange(files.filter((x) => x.id !== f.id))} className="text-faint hover:text-danger-ink shrink-0" title="Remover arquivo" aria-label="Remover arquivo"><Trash2 size={15} /></button>
          </div>
          <textarea
            className={cn(inputCls, 'min-h-16 resize-y', !f.description.trim() && 'border-warn')}
            value={f.description}
            maxLength={500}
            onChange={(e) => upd(f.id, { description: e.target.value })}
            placeholder="O que é e quando enviar. Ex.: vídeo da cachoeira da pousada Serra Azul; enviar quando o cliente perguntar da cachoeira ou do passeio."
            aria-label="O que é e quando enviar"
          />
          {f.kind !== 'audio' && (
            <input className={inputCls} value={f.caption ?? ''} maxLength={1000} onChange={(e) => upd(f.id, { caption: e.target.value })} placeholder="Legenda que vai junto (opcional)" aria-label="Legenda" />
          )}
          {!f.description.trim() && <p className="text-xs text-warn-ink">Sem a descrição a IA não sabe quando enviar: o arquivo não é salvo.</p>}
        </div>
      ))}
      <input ref={input} type="file" className="hidden" accept={ACCEPT} onChange={(e) => escolher(e.target.files)} />
      <div className="flex items-center gap-3 flex-wrap">
        <Button type="button" variant="ghost" icon={subindo ? <Loader2 size={14} className="animate-spin" /> : <Paperclip size={14} />} disabled={subindo || files.length >= AGENT_MAX_FILES} onClick={() => input.current?.click()}>
          {subindo ? 'Enviando…' : 'Adicionar arquivo'}
        </Button>
        <span className="text-xs text-muted">Foto, vídeo, PDF ou áudio, nos limites do WhatsApp. Até {AGENT_MAX_FILES} arquivos.</span>
      </div>
      {erro && <p className="text-xs text-danger-ink">{erro}</p>}
    </div>
  );
}

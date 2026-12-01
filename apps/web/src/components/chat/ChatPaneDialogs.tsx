'use client';
import { type Conversation, useSwitchChannel, type NumberItem, useDeleteMessage, useClearHistory, useDeleteConversation, type Message } from '@/lib/hooks';
import { Fragment } from 'react';
import { ConfirmDialog } from '@/components/ui/Confirm';
import { toast } from '@/components/ui/Toast';
import { CloseModal } from './CloseModal';
import { HistorySheet } from './HistorySheet';
import { MediaViewerModal, type ViewerMedia } from './MediaViewer';
import { ForwardModal } from './ForwardModal';
import { TemplateSendModal } from './TemplateSendModal';
import { formatPhone } from '@/components/ui/PhoneInput';
import { EditMessageModal } from './ChatPaneParts';
import type { Dispatch, SetStateAction } from 'react';

export interface ChatPaneDialogsProps {
  apagando: Message | null;
  apagar: ReturnType<typeof useDeleteMessage>;
  closing: boolean;
  conv: Conversation;
  editando: Message | null;
  embedded: boolean;
  encaminhando: Message | null;
  enviandoTemplate: boolean;
  excluindo: boolean;
  excluir: ReturnType<typeof useDeleteConversation>;
  historico: boolean;
  indiceMidia: number;
  limpando: boolean;
  limpar: ReturnType<typeof useClearHistory>;
  midias: ViewerMedia[];
  setApagando: Dispatch<SetStateAction<Message | null>>;
  setClosing: Dispatch<SetStateAction<boolean>>;
  setEditando: Dispatch<SetStateAction<Message | null>>;
  setEncaminhando: Dispatch<SetStateAction<Message | null>>;
  setEnviandoTemplate: Dispatch<SetStateAction<boolean>>;
  setExcluindo: Dispatch<SetStateAction<boolean>>;
  setHistorico: Dispatch<SetStateAction<boolean>>;
  setLimpando: Dispatch<SetStateAction<boolean>>;
  setTrocandoPara: Dispatch<SetStateAction<NumberItem | null>>;
  setVendoMidia: Dispatch<SetStateAction<string | null>>;
  trocandoPara: NumberItem | null;
  trocarCanal: ReturnType<typeof useSwitchChannel>;
  /** só o `setConversation` é usado (fechar a conversa depois de encerrar) */
  ui: { setConversation: (id: string | null) => void };
  vendoMidia: string | null;
}

/** Extraído do ChatPane (docs/plano-arquitetura.md, Fase 2). */
export function ChatPaneDialogs({ apagando, apagar, closing, conv, editando, embedded, encaminhando, enviandoTemplate, excluindo, excluir, historico, indiceMidia, limpando, limpar, midias, setApagando, setClosing, setEditando, setEncaminhando, setEnviandoTemplate, setExcluindo, setHistorico, setLimpando, setTrocandoPara, setVendoMidia, trocandoPara, trocarCanal, ui, vendoMidia }: ChatPaneDialogsProps) {
  return (
    <>{closing && <CloseModal conversationId={conv.id} onClose={() => setClosing(false)} onClosed={() => { if (!embedded) ui.setConversation(null); }} />}
      {historico && <HistorySheet conversationId={conv.id} onClose={() => setHistorico(false)} />}
      <ConfirmDialog
        open={!!trocandoPara}
        title={`Enviar por ${trocandoPara?.label ?? ''}?`}
        confirmLabel="Trocar número"
        text={`As próximas mensagens desta conversa saem pelo número ${trocandoPara?.label ?? ''}${trocandoPara?.phone ? ` (${formatPhone(trocandoPara.phone)})` : ''}. O histórico continua aqui, e cada trecho mostra por qual número passou. No celular do cliente é outro número. ${trocandoPara?.provider === 'meta' ? 'Na API oficial, se ele não falou por esse número nas últimas 24h, a primeira mensagem precisa ser um template aprovado.' : 'No QR Code, se ele nunca falou com esse número, a primeira mensagem conta como contato novo do dia (limite de proteção do chip).'} Se ele responder pelo número antigo, a conversa volta a responder por lá.`}
        onConfirm={() => trocandoPara ? trocarCanal.mutateAsync({ id: conv.id, numberId: trocandoPara.id })
          .then((c) => {
            const aberta = !!c.lastInboundAt && Date.now() - Date.parse(c.lastInboundAt) < 24 * 60 * 60 * 1000;
            if (aberta) toast.ok(`Agora a conversa envia por ${c.number.label}`);
            else toast.warn(`Agora a conversa envia por ${c.number.label}. Comece com um template: o cliente não falou por esse número nas últimas 24h.`);
          })
          .catch((err) => { toast.err(err); throw err; }) : undefined}
        onClose={() => setTrocandoPara(null)}
      />
      {editando && <EditMessageModal m={editando} onClose={() => setEditando(null)} />}
      <ConfirmDialog
        open={!!apagando}
        title="Apagar mensagem?"
        danger
        confirmLabel="Apagar"
        text={apagando?.internal
          ? 'A nota sai do histórico e fica no lugar o registro de quem apagou e quando.'
          : apagando?.direction === 'in'
            ? 'A mensagem do contato some do painel (no celular dele ela continua). Fica no lugar o registro de quem apagou e quando.'
            : 'Se foi enviada há menos de 2 dias, o WhatsApp também tenta apagar no celular do contato (a API oficial da Meta não permite). No painel fica o registro de quem apagou e quando.'}
        onConfirm={() => apagando ? apagar.mutateAsync({ conversationId: apagando.conversationId, messageId: apagando.id })
          .then((r) => (r.notice ? toast.warn(r.notice) : toast.ok(r.forEveryone ? 'Mensagem apagada para todos' : 'Mensagem apagada')))
          .catch((err) => { toast.err(err); throw err; }) : undefined}
        onClose={() => setApagando(null)}
      />
      <ConfirmDialog
        open={limpando}
        title="Limpar o histórico desta conversa?"
        danger
        confirmLabel="Limpar histórico"
        text="Todas as mensagens somem do painel (no celular do contato continuam) e o que ainda estava na fila de envio é cancelado. Fica registrado quem limpou e quando. A conversa continua existindo."
        onConfirm={() => limpar.mutateAsync(conv.id)
          .then((r) => toast.ok(`${r.cleared} ${r.cleared === 1 ? 'mensagem apagada' : 'mensagens apagadas'}`))
          .catch((err) => { toast.err(err); throw err; })}
        onClose={() => setLimpando(false)}
      />
      <ConfirmDialog
        open={excluindo}
        title="Excluir esta conversa?"
        danger
        typeToConfirm="EXCLUIR"
        confirmLabel="Excluir conversa"
        text={'A conversa some do painel com todas as mensagens, o histórico do atendimento, as tags e as mensagens agendadas — e sai dos relatórios. No celular do contato nada muda, e o contato continua cadastrado: se ele escrever de novo, abre uma conversa nova.\n\nFica registrado na auditoria quem excluiu. Não dá para desfazer. Conversa com venda ou orçamento pago não pode ser excluída (use "Limpar histórico").'}
        onConfirm={() => excluir.mutateAsync(conv.id)
          .then(() => toast.ok('Conversa excluída'))
          .catch((err) => { toast.err(err); throw err; })}
        onClose={() => setExcluindo(false)}
      />

      {encaminhando && <ForwardModal message={encaminhando} onClose={() => setEncaminhando(null)} />}
      {enviandoTemplate && <TemplateSendModal conversationId={conv.id} numberId={conv.number.id} onClose={() => setEnviandoTemplate(false)} />}
      {vendoMidia && indiceMidia >= 0 && (
        <MediaViewerModal
          midias={midias}
          indice={indiceMidia}
          onIndice={(i) => setVendoMidia(midias[i]?.url ?? null)}
          onClose={() => setVendoMidia(null)}
        />
      )}
    </>
  );
}

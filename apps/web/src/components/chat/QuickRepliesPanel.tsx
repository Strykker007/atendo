'use client';
import { createContext, useContext, useState } from 'react';
import { Image as ImageIcon, Mic, Video, FileText, Folder, FolderOpen, Zap, Workflow, Play, Lock, ChevronDown, ChevronRight, Copy, PanelRightClose, QrCode, FileCheck2 } from 'lucide-react';
import { PIX_KEY_TYPE_LABEL, replyNeedsForm, type MessageTemplate } from '@atendo/shared';
import { Button } from '@/components/ui/Button';
import { toast } from '@/components/ui/Toast';
import { type QuickReplyItem, type PixKey, useConversationFlows, useHasFeature, useActiveRun, useConversationPixKeys, useTemplates } from '@/lib/hooks';
import { cn } from '@/lib/utils';
import Link from 'next/link';
import { useConversationQuickReplies, useConversation, useMe, useContactAttributes } from '@/lib/hooks';
import { useUI } from '@/lib/store';
import { Settings2 } from 'lucide-react';
import { usePersistedState } from '@/lib/persisted';
import { useStartFlowConfirm } from './useStartFlowConfirm';
import { QUICK_REPLY_EVENT, type QuickReplyEventDetail } from './quick-reply-event';
import { TemplateSendModal } from './TemplateSendModal';
import { FormBadge, openQuickReplyForm } from './QuickReplyFill';

/**
 * Conversa do painel: a aberta na tela de conversas (store) ou, no mini-chat do Kanban, a que
 * veio por prop — lá o store não muda, senão abrir um card trocaria a conversa da outra tela.
 */
const PanelConversation = createContext<string | null | undefined>(undefined);
function usePanelConversationId() {
  const doStore = useUI().conversationId;
  const daProp = useContext(PanelConversation);
  return daProp === undefined ? doStore : daProp;
}

/** Painel direito: sessões (pastas) com mensagens pré-configuradas. Clique insere no composer. */
export function QuickRepliesPanel({ conversationId, onClose }: { conversationId?: string; onClose?: () => void } = {}) {
  const { toggleRightPanel } = useUI();
  return (
    <PanelConversation.Provider value={conversationId}>
      <PanelBody onClose={onClose ?? toggleRightPanel} />
    </PanelConversation.Provider>
  );
}

function PanelBody({ onClose }: { onClose: () => void }) {
  // a aba escolhida também fica guardada: trocar de conversa não deve devolver o painel ao padrão
  const [tab, setTab] = usePersistedState<'replies' | 'flows'>('painel-aba', 'replies');
  return (
    <>
      <div className="h-12 px-2 flex items-center gap-1.5 border-b border-line">
        {/* recolher fica aqui dentro, como no menu da esquerda: quem quer mais espaço para a
            conversa fecha de onde está olhando, sem procurar o botão no cabeçalho do chat
            (que continua existindo, porque fechado é de lá que se reabre) */}
        <button onClick={onClose} className="shrink-0 p-1 rounded-md text-faint hover:text-ink hover:bg-field" title="Recolher painel">
          <PanelRightClose size={17} />
        </button>
        <div className="grid grid-cols-2 flex-1 min-w-0 rounded-lg bg-field p-0.5 text-[12px] font-semibold">
          <button onClick={() => setTab('replies')} className={cn('rounded-md py-1 flex items-center justify-center gap-1.5', tab === 'replies' ? 'bg-panel shadow-sm text-ink' : 'text-muted hover:text-ink')}><Zap size={13} /> Mensagens</button>
          <button onClick={() => setTab('flows')} className={cn('rounded-md py-1 flex items-center justify-center gap-1.5', tab === 'flows' ? 'bg-panel shadow-sm text-ink' : 'text-muted hover:text-ink')}><Workflow size={13} /> Fluxos</button>
        </div>
      </div>
      <DadosDaConversa />
      {tab === 'replies' ? <RepliesTab /> : <FlowsTab />}
    </>
  );
}

/**
 * Dados da conversa aberta, à mão.
 *
 * Durante o atendimento a pessoa precisa do nome, do telefone ou do e-mail do contato para
 * escrever a mensagem, e hoje isso obriga a abrir a ficha, ler, lembrar e voltar — ou pior,
 * digitar de cabeça e errar o e-mail. Aqui um clique joga o valor no campo de mensagem, já
 * resolvido: o que entra é "Tiago", não `{{contact.name}}`.
 *
 * Fica fechável porque divide espaço com a lista de respostas, que é o que mais se usa.
 */
function DadosDaConversa() {
  const [aberto, setAberto] = usePersistedState('painel-dados', true);
  const conversationId = usePanelConversationId();
  const conv = useConversation(conversationId).data;
  const me = useMe();
  // campos livres da ficha ("Outras informações deste cliente"): também entram com um clique
  const extras = useContactAttributes(conv?.contact.id ?? null).data ?? [];
  if (!conv) return null;

  const c = conv.contact;
  const primeiro = (c.name ?? '').trim().split(/\s+/)[0] || null;
  const linhas: { rotulo: string; valor: string | null | undefined }[] = [
    { rotulo: 'Nome', valor: c.name },
    { rotulo: 'Primeiro nome', valor: primeiro && primeiro !== c.name ? primeiro : null },
    { rotulo: 'Telefone', valor: c.phone ? `+${c.phone}` : null },
    { rotulo: 'E-mail', valor: c.email },
    { rotulo: 'Endereço', valor: c.address },
    ...extras.map((a) => ({ rotulo: a.label, valor: a.type === 'date' ? dataBR(a.value) : a.value })),
    { rotulo: 'Atendente', valor: me.data?.name },
  ];
  const uteis = linhas.filter((l) => !!l.valor);
  if (uteis.length === 0) return null;

  const inserir = (v: string) => window.dispatchEvent(new CustomEvent('atendo:insert-text', { detail: v }));
  const copiar = (v: string) => navigator.clipboard?.writeText(v).then(() => toast.ok('Copiado')).catch(() => undefined);

  return (
    <div className="border-b border-line">
      <button onClick={() => setAberto((a) => !a)} className="w-full flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-faint hover:text-ink">
        {aberto ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        Dados da conversa
      </button>
      {aberto && (
        <ul className="pb-1.5">
          {uteis.map((l, i) => (
            <li key={`${l.rotulo}-${i}`} className="group flex items-center gap-2 pl-6 pr-2 py-0.5 hover:bg-field">
              <span className="text-[10.5px] text-faint w-20 shrink-0 truncate" title={l.rotulo}>{l.rotulo}</span>
              <button onClick={() => inserir(l.valor!)} title="Inserir no campo de mensagem" className="text-[12px] text-ink truncate flex-1 text-left hover:text-accent-ink">
                {l.valor}
              </button>
              <button onClick={() => copiar(l.valor!)} title="Copiar" className="opacity-0 group-hover:opacity-100 text-faint hover:text-ink shrink-0">
                <Copy size={12} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** "2026-10-06" → "06/10/2026": no campo de mensagem vai a data como o cliente lê. */
const dataBR = (v: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? v.split('-').reverse().join('/') : v);

/** Aba Fluxos: dispara um fluxo na conversa aberta. Plugável no plano. */
function FlowsTab() {
  const conversationId = usePanelConversationId();
  const feature = useHasFeature('flows');
  const flows = useConversationFlows(conversationId);
  const { run, dialog, start } = useStartFlowConfirm();
  const active = useActiveRun(conversationId);
  // só os marcados como atalho: fluxo que roda sozinho não precisa poluir esta lista
  const list = flows.data?.filter((f) => f.isActive && f.showInChat) ?? [];
  if (!feature.loading && !feature.has) {
    return (
      <div className="p-5 text-center space-y-2">
        <div className="mx-auto w-10 h-10 rounded-xl bg-accent-soft text-accent-ink grid place-items-center"><Lock size={18} /></div>
        <p className="text-sm font-semibold text-ink">Fluxos de automação</p>
        <p className="text-xs text-muted">Disponível nos planos Pro e Business.</p>
        <Link href="/plano" className="text-xs text-accent-ink underline">Ver planos</Link>
      </div>
    );
  }
  return (
    <div className="flex-1 min-h-0 overflow-y-auto scrollbar-thin">
      {dialog}
      {!conversationId && <p className="p-5 text-xs text-muted text-center">Abra uma conversa para disparar um fluxo nela.</p>}
      {active.data && (active.data.status === 'paused'
        ? <div className="m-2.5 rounded-lg bg-warn-soft px-3 py-2 text-xs text-warn-ink">⏸ <b>{active.data.flow.name}</b> está pausado nesta conversa. Continue ou cancele pelo botão de pausa na barra do campo de mensagem.</div>
        : <div className="m-2.5 rounded-lg bg-accent-soft px-3 py-2 text-xs text-accent-ink">🤖 <b>{active.data.flow.name}</b> está rodando nesta conversa{active.data.status === 'waiting' ? ' (esperando o contato)' : ''}. Disparar outro substitui este.</div>)}
      {list.length === 0 && flows.data && <p className="p-5 text-xs text-muted text-center">Nenhum fluxo marcado como atalho. Marque em <Link href="/fluxos" className="text-accent-ink underline">Fluxos</Link>.</p>}
      <ul className="divide-y divide-line">
        {list.map((f) => {
          const running = active.data?.flow.id === f.id;
          return (
            <li key={f.id} className={cn('flex items-center gap-2 px-3 py-2', running && 'bg-accent-soft/60')}>
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-medium text-ink truncate flex items-center gap-1.5">{running && <span className="animate-pulse">🤖</span>}{f.name}{running && <span className="text-[10px] font-semibold uppercase tracking-wider text-accent-ink bg-accent-soft rounded px-1">rodando</span>}</div>
                {f.description && <div className="text-[11px] text-muted truncate">{f.description}</div>}
              </div>
              <Button size="sm" variant={running ? 'ghost' : 'primary'} icon={<Play size={12} />} disabled={!conversationId} loading={start.isPending && start.variables?.flowId === f.id} onClick={() => conversationId && run(f, conversationId, `Fluxo "${f.name}" ${running ? 'reiniciado' : 'iniciado'}`)}>{running ? 'Reiniciar' : 'Iniciar'}</Button>
            </li>
          );
        })}
      </ul>
      <p className="px-3 py-3 text-[10.5px] text-faint">Enquanto o fluxo roda, ele responde sozinho. Você pode parar a qualquer momento no cabeçalho da conversa. <Link href="/fluxos" className="underline">Gerenciar fluxos</Link></p>
    </div>
  );
}

/** id da pasta de Pix no estado das pastas fechadas */
const PIX_FOLDER = 'pix';

/**
 * Chaves Pix da empresa: clique envia o cartão com o botão "Copiar chave Pix" (a API monta;
 * na API oficial sai como texto). Cadastro em Respostas rápidas.
 */
function PixFolder({ keys, aberta, alternar }: { keys: PixKey[]; aberta: boolean; alternar: () => void }) {
  if (keys.length === 0) return null;
  const enviar = (k: PixKey) => window.dispatchEvent(new CustomEvent<QuickReplyEventDetail>(QUICK_REPLY_EVENT, {
    detail: { title: k.title, text: `*${k.title}*\nTipo: ${PIX_KEY_TYPE_LABEL[k.keyType]}\nChave Pix:\n${k.key}`, pixKeyId: k.id },
  }));
  return (
    <div>
      <button onClick={alternar} className="w-full flex items-center gap-2 px-3 py-1.5 text-[13px] font-medium text-ink hover:bg-field">
        <QrCode size={14} className="text-ok shrink-0" />
        <span className="flex-1 text-left truncate">Pix</span>
        <span className="text-[11px] text-faint tnum">{keys.length}</span>
      </button>
      {aberta && keys.map((k) => (
        <button key={k.id} onClick={() => enviar(k)} title={`${PIX_KEY_TYPE_LABEL[k.keyType]}: ${k.key}`} className="w-full text-left pl-8 pr-3 py-1 hover:bg-accent-soft border-l-2 border-transparent hover:border-accent">
          <div className="text-[12.5px] font-medium truncate">{k.title}</div>
        </button>
      ))}
    </div>
  );
}

/** id da pasta de templates no estado das pastas fechadas */
const TEMPLATES_FOLDER = 'templates-meta';

/**
 * Templates aprovados do número oficial (Meta) como respostas rápidas
 * (docs/envio.md#templates-nas-respostas-rápidas). Só aparece quando a conversa é de número Meta:
 * no QR Code não existe template. Clique abre o envio já com o template escolhido (variáveis e
 * prévia), porque template sai pela API de template, não como texto no campo.
 */
function TemplatesFolder({ conversationId, numberId, q, aberta, alternar }: { conversationId: string; numberId: string; q: string; aberta: boolean; alternar: () => void }) {
  const templates = useTemplates(numberId);
  const [escolhido, setEscolhido] = useState<MessageTemplate | null>(null);
  const termo = q.toLowerCase();
  const lista = (templates.data ?? []).filter((t) => !termo || t.name.toLowerCase().includes(termo) || (t.body ?? '').toLowerCase().includes(termo));
  if (!templates.data?.length || (q && !lista.length)) return null;
  return (
    <div>
      <button onClick={alternar} className="w-full flex items-center gap-2 px-3 py-1.5 text-[13px] font-medium text-ink hover:bg-field">
        <FileCheck2 size={14} className="text-meta-ink shrink-0" />
        <span className="flex-1 text-left truncate">Templates da Meta</span>
        <span className="text-[11px] text-faint tnum">{templates.data.length}</span>
      </button>
      {aberta && lista.map((t) => (
        <button
          key={`${t.name}|${t.language}`}
          onClick={() => setEscolhido(t)}
          disabled={!!t.unsupported}
          title={t.unsupported ? `Não dá para enviar pelo painel: ${t.unsupported}` : t.body || t.name}
          className="w-full text-left pl-8 pr-3 py-1 hover:bg-accent-soft border-l-2 border-transparent hover:border-accent disabled:opacity-50 disabled:hover:bg-transparent"
        >
          <div className="text-[12.5px] font-medium truncate">{t.name} <span className="text-[10.5px] text-faint">{t.language}</span></div>
        </button>
      ))}
      {escolhido && <TemplateSendModal conversationId={conversationId} numberId={numberId} template={escolhido} onClose={() => setEscolhido(null)} />}
    </div>
  );
}

/** Ícone do tipo de anexo, para o atendente saber o que vai mandar antes de clicar. */
function MediaIcon({ type }: { type: NonNullable<QuickReplyItem['mediaType']> }) {
  const props = { size: 12, className: 'text-accent shrink-0' };
  if (type === 'image') return <ImageIcon {...props} />;
  if (type === 'audio') return <Mic {...props} />;
  if (type === 'video') return <Video {...props} />;
  return <FileText {...props} />;
}

function RepliesTab() {
  // só as pastas da unidade do número da conversa (+ as gerais): o Pix da matriz não aparece na filial
  const folders = useConversationQuickReplies(usePanelConversationId());
  // pastas começam abertas; guarda só as que o atendente fechou (pasta nova também nasce aberta).
  // Persistido: sair da aba e voltar não pode mudar o que ele deixou
  const [fechadas, setFechadas] = usePersistedState<string[]>('pastas-respostas-fechadas', []);
  const pix = useConversationPixKeys(usePanelConversationId());
  const [q, setQ] = useState('');

  const me = useMe();
  const conversationId = usePanelConversationId();
  const conv = useConversation(conversationId).data;

  /**
   * Escolheu a resposta: o chat envia na hora (ChatPane). Fora do modo de responder, ela só
   * entra no campo.
   */
  const insert = (r: QuickReplyItem) => {
    // modelo com campos: o formulário monta a mensagem (docs/respostas-rapidas.md#campos-para-preencher)
    if (replyNeedsForm(r)) { openQuickReplyForm(r); return; }
    const contactName = conv?.contact.name ?? conv?.contact.phone ?? '';
    const agentName = me.data?.name ?? '';
    const text = r.body.replace(/\{\{\s*contact\.name\s*\}\}/g, contactName).replace(/\{\{\s*agent\.name\s*\}\}/g, agentName);
    const media = r.mediaKey && r.mediaUrl ? { key: r.mediaKey, url: r.mediaUrl, mimeType: r.mediaMime ?? '', fileName: r.mediaName ?? 'arquivo', size: 0 } : undefined;
    window.dispatchEvent(new CustomEvent<QuickReplyEventDetail>(QUICK_REPLY_EVENT, { detail: { title: r.title, text, media } }));
  };
  const match = (s: string) => s.toLowerCase().includes(q.toLowerCase());

  return (
    <>
      <div className="p-2.5 border-b border-line flex items-center gap-2">
        <Link href="/respostas" className="text-faint hover:text-ink shrink-0" title="Gerenciar respostas"><Settings2 size={16} /></Link>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar resposta…" className="w-full rounded-lg bg-field px-3 py-1.5 text-[12.5px] focus:outline-none focus:ring-2 focus:ring-accent/40" />
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto scrollbar-thin py-1">
        {folders.data?.map((f) => {
          const replies = f.replies.filter((r) => !q || match(r.title) || match(r.body));
          if (q && replies.length === 0) return null;
          // buscando, tudo abre: esconder resultado atrás de pasta fechada não ajuda ninguém
          const isOpen = q ? true : !fechadas.includes(f.id);
          return (
            <div key={f.id}>
              <button
                onClick={() => setFechadas((a) => (a.includes(f.id) ? a.filter((x) => x !== f.id) : [...a, f.id]))}
                className="w-full flex items-center gap-2 px-3 py-1.5 text-[13px] font-medium text-ink hover:bg-field"
              >
                {isOpen ? <FolderOpen size={14} className="text-warn shrink-0" /> : <Folder size={14} className="text-warn shrink-0" />}
                <span className="flex-1 text-left truncate">{f.name}</span>
                <span className="text-[11px] text-faint tnum">{f.replies.length}</span>
              </button>
              {isOpen &&
                replies.map((r) => (
                  // uma linha por resposta: o trecho do corpo em duas linhas fazia dez
                  // respostas ocuparem a tela inteira, e procurar virava rolagem
                  <button key={r.id} onClick={() => insert(r)} title={r.body || r.mediaName || r.title} className={cn('w-full text-left pl-8 pr-3 py-1 hover:bg-accent-soft border-l-2 border-transparent hover:border-accent')}>
                    {/* só o título: o corpo vai no `title` do botão (tooltip). Dez respostas com
                        duas linhas cada tomavam a tela, e o texto completo raramente é o que
                        se procura — o título é que identifica */}
                    <div className="text-[12.5px] font-medium truncate flex items-center gap-1.5">
                      {r.mediaType && <MediaIcon type={r.mediaType} />}
                      <span className="truncate">{r.title}</span>
                      <FormBadge r={r} />
                    </div>
                  </button>
                ))}
            </div>
          );
        })}
        <PixFolder keys={(pix.data ?? []).filter((k) => !q || match(k.title) || match(k.key))} aberta={!!q || !fechadas.includes(PIX_FOLDER)} alternar={() => setFechadas((a) => (a.includes(PIX_FOLDER) ? a.filter((x) => x !== PIX_FOLDER) : [...a, PIX_FOLDER]))} />
        {conv?.number.provider === 'meta' && conversationId && (
          <TemplatesFolder conversationId={conversationId} numberId={conv.number.id} q={q} aberta={!!q || !fechadas.includes(TEMPLATES_FOLDER)} alternar={() => setFechadas((a) => (a.includes(TEMPLATES_FOLDER) ? a.filter((x) => x !== TEMPLATES_FOLDER) : [...a, TEMPLATES_FOLDER]))} />
        )}
        {folders.data?.length === 0 && !pix.data?.length && conv?.number.provider !== 'meta' && <p className="p-6 text-sm text-faint text-center">Nenhuma resposta ainda. <Link href="/respostas" className="text-accent underline">Criar</Link></p>}
      </div>
    </>
  );
}

'use client';
import { useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import { ArrowLeft, Bot, Send, Shapes, Star } from 'lucide-react';
import { DEFAULT_LOSS_REASONS } from '@atendo/shared';
import { PageHeader, PageShell } from '@/components/ui/Page';
import { Button } from '@/components/ui/Button';
import { Field, inputCls } from '@/components/ui/Modal';
import { SkeletonRows } from '@/components/ui/Skeleton';
import { toast } from '@/components/ui/Toast';
import { useUnsavedGuard } from '@/lib/unsaved-guard';
import { useMe, useTenantTemplate, useUpdateTenantTemplate, type TemplateContent, type TemplateSettings, type TemplateTag } from '@/lib/hooks';
import { ApplyToTenantsModal } from './ApplyToTenants';
import { DepartmentsSection, ProfilesSection, QuickRepliesSection, SettingsSection } from './TemplateSections';
import { SERVICE_LABELS, section } from './template-utils';
import { FlowsSection, PortableSection } from './TemplateFlowSections';
import { TagsSection } from './TemplateTagsSection';

/** sem lista própria (nem do formato antigo): as tags de encerramento do catálogo */
const CATALOGO_TAGS: TemplateTag[] = DEFAULT_LOSS_REASONS.map((name) => ({ name, isKanban: false, showOnWon: true, showOnLost: true }));

/**
 * Editor do modelo de perfil: tudo com que um cliente novo nasce — permissões padrão de cada
 * perfil, respostas rápidas, fluxos e tags (cor, Kanban, encerramento). Salva de uma vez; vale para os
 * próximos clientes criados com o modelo (os já criados não mudam).
 */
export default function TemplateEditorPage() {
  const { id } = useParams<{ id: string }>();
  const me = useMe();
  const tpl = useTenantTemplate(id);
  const save = useUpdateTenantTemplate();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [isDefault, setIsDefault] = useState(false);
  const [content, setContent] = useState<TemplateContent | null>(null);
  const [dirty, setDirty] = useState(false);
  const [aplicando, setAplicando] = useState(false);
  const { modal, leaveTo } = useUnsavedGuard(dirty);

  // carrega o rascunho uma vez por modelo (refetch em segundo plano não apaga o que está sendo editado)
  const loaded = useRef('');
  useEffect(() => {
    if (!tpl.data || loaded.current === tpl.data.id) return;
    loaded.current = tpl.data.id;
    setName(tpl.data.name);
    setDescription(tpl.data.description ?? '');
    setIsDefault(tpl.data.isDefault);
    setContent(tpl.data.content);
  }, [tpl.data]);

  if (me.data && !me.data.systemOwner) return <PageShell><p className="text-sm text-muted">Área restrita ao dono do sistema.</p></PageShell>;
  if (!tpl.data || !content) return <PageShell><SkeletonRows rows={4} /></PageShell>;

  const edit = (patch: Partial<TemplateContent>) => { setContent({ ...content, ...patch }); setDirty(true); };

  async function onSave() {
    try {
      await save.mutateAsync({ id, name, description, isDefault, content: content! });
      setDirty(false);
      toast.ok('Modelo salvo — vale para os próximos clientes');
    } catch (err) { toast.err(err); }
  }

  return (
    <PageShell width="max-w-6xl">
      {modal}
      <ApplyToTenantsModal open={aplicando} onClose={() => setAplicando(false)} templateId={id} profiles={tpl.data.content.profiles.map((p) => p.name)} tags={tpl.data.effectiveTags} settings={tpl.data.content.settings} aiAgents={(tpl.data.content.aiAgents ?? []).map((a) => a.name)} ticketTypes={(tpl.data.content.ticketTypes ?? []).map((t) => t.name)} departments={(tpl.data.content.departments ?? []).map((d) => d.name)} />
      <PageHeader
        title={tpl.data.name}
        subtitle={<>Tudo com que um cliente novo nasce ao ser criado com este modelo. Clientes que já existem só mudam pelo “Aplicar aos clientes”.</>}
        action={
          <div className="flex gap-2">
            <Button variant="ghost" icon={<ArrowLeft size={16} />} onClick={() => leaveTo('/clientes')}>Clientes</Button>
            {/* lê o modelo salvo: com alteração pendente, aplicaria a versão anterior */}
            <Button variant="ghost" icon={<Send size={15} />} disabled={dirty} title={dirty ? 'Salve o modelo antes de aplicar' : 'Replicar perfis, motivos de encerramento ou tags em clientes que já existem'} onClick={() => setAplicando(true)}>Aplicar aos clientes</Button>
            <Button onClick={onSave} loading={save.isPending} disabled={!dirty} loadingText="Salvando…">Salvar</Button>
          </div>
        }
      />

      <div className="space-y-4 mt-4">
        <div className={section}>
          <div className="grid sm:grid-cols-2 gap-3">
            <Field label="Nome"><input className={inputCls} value={name} maxLength={60} onChange={(e) => { setName(e.target.value); setDirty(true); }} /></Field>
            <Field label="Descrição"><input className={inputCls} value={description} maxLength={300} onChange={(e) => { setDescription(e.target.value); setDirty(true); }} placeholder="Balcão + entrega" /></Field>
          </div>
          <label className="flex items-start gap-2 text-sm text-ink cursor-pointer">
            <input type="checkbox" className="mt-0.5" checked={isDefault} onChange={(e) => { setIsDefault(e.target.checked); setDirty(true); }} />
            <span><Star size={13} className="inline -mt-0.5 text-warn-ink" /> Modelo padrão <span className="text-muted">— já vem escolhido no “Novo cliente” e é usado quando a criação não diz qual. Só um pode ser o padrão.</span></span>
          </label>
        </div>

        <SettingsSection value={content.settings} onChange={(settings) => edit({ settings })} />
        <DepartmentsSection value={content.departments ?? []} onChange={(departments, renomes) => edit({
          departments: departments.length ? departments : undefined,
          // renomear/remover departamento acompanha no acesso padrão dos perfis
          profiles: content.profiles.map((p) => (p.access ? { ...p, access: { departments: p.access.departments.map((n) => renomes[n] ?? n).filter((n) => departments.some((d) => d.name === n)) } } : p)),
        })} />
        <ProfilesSection profiles={content.profiles} departments={content.departments ?? []} onChange={(profiles) => edit({ profiles })} />
        <QuickRepliesSection items={content.quickReplies} onChange={(quickReplies) => edit({ quickReplies })} />
        <FlowsSection items={content.flows} onChange={(flows) => edit({ flows })} />
        <PortableSection kind="ai-agent" icon={<Bot size={15} className="text-faint shrink-0" />} titulo="Agentes de IA" items={content.aiAgents ?? []}
          texto={<>Persona, regras, base de conhecimento e etapas (prompts) com que o cliente nasce. Os fluxos do modelo citam o agente <b>pelo nome</b>. Monte num cliente, exporte em <b>Agentes de IA → Exportar</b> e importe aqui (mesmo nome substitui). Documentos e departamentos liberados não vão — o cliente envia/escolhe os dele.</>}
          detalhe={(a) => `${a.stages.length} etapa(s)${a.knowledge ? ' · com base de conhecimento' : ''}${a.isActive ? '' : ' · desligado'}`}
          onChange={(aiAgents) => edit({ aiAgents: aiAgents.length ? aiAgents : undefined })} />
        <PortableSection kind="ticket-type" icon={<Shapes size={15} className="text-faint shrink-0" />} titulo="Tipos de ticket" items={content.ticketTypes ?? []}
          texto={<>Tipos com campos próprios (unidade, produto, paciente…). O “Abrir ticket” dos fluxos cita o tipo <b>pelo nome</b>. Exporte em <b>Tickets → Tipos → Exportar</b> e importe aqui. O setor padrão não vai (o cliente escolhe o dele).</>}
          detalhe={(t) => t.fields.map((f) => f.label).join(', ') || 'sem campos'}
          onChange={(ticketTypes) => edit({ ticketTypes: ticketTypes.length ? ticketTypes : undefined })} />
        {/* editar grava `tags` e aposenta o formato antigo (lossReasons); "Voltar ao catálogo" tira as duas */}
        <TagsSection value={content.tags} fallback={content.lossReasons || content.lossReasonColors ? tpl.data.effectiveTags : CATALOGO_TAGS} labels={templateOutcomeLabels(content.settings)} onChange={(tags) => edit({ tags, lossReasons: undefined, lossReasonColors: undefined })} />
      </div>
    </PageShell>
  );
}

/** O modelo ainda não é uma empresa, então os rótulos vêm do próprio rascunho. */
function templateOutcomeLabels(settings?: TemplateSettings) {
  const service = settings?.salesEnabled === false;
  return {
    won: settings?.wonLabel?.trim() || (service ? SERVICE_LABELS.wonLabel : 'Comprou'),
    lost: settings?.lostLabel?.trim() || (service ? SERVICE_LABELS.lostLabel : 'Não comprou'),
  };
}

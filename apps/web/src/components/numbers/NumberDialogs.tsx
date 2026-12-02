'use client';
import { useEffect, useState } from 'react';
import { Modal, Field, inputCls } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { PhoneInput } from '@/components/ui/PhoneInput';
import { ProviderForm, toConfig, useProviderState } from './ProviderForm';
import { MetaSignupButton } from './MetaSignupButton';
import { useCreateNumber, useSwitchProvider, useMetaSignupConfig, useUpdateNumber, type NumberItem } from '@/lib/hooks';
import { toast } from '@/components/ui/Toast';

type Done = (r: { id: string; qrCode?: string; provider: 'meta' | 'evolution' }) => void;

export function CreateNumberModal({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: Done }) {
  const [phone, setPhone] = useState('');
  const [label, setLabel] = useState('');
  const [error, setError] = useState<string | null>(null);
  const ps = useProviderState();
  const create = useCreateNumber();
  // Meta com o cadastro incorporado configurado: a janela da Meta é o caminho; o manual fica recolhido
  const signupCfg = useMetaSignupConfig(open);
  const incorporado = ps.provider === 'meta' && !!signupCfg.data?.enabled;
  const [manual, setManual] = useState(false);
  // reabrir volta para a janela da Meta: o "preencher manualmente" de antes ficava grudado até recarregar
  useEffect(() => { if (open) setManual(false); }, [open]);
  const formularioManual = !incorporado || manual;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const r = await create.mutateAsync({ phone, label, provider: ps.provider, config: toConfig(ps.provider, ps.config) });
      onDone({ id: r.id, qrCode: r.qrCode, provider: ps.provider });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro');
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="Novo número">
      <form onSubmit={submit} className="space-y-4">
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label="Nome (como aparece no painel)"><input className={inputCls} value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Vendas, Suporte…" required /></Field>
          {formularioManual && <Field label="Telefone do WhatsApp"><PhoneInput value={phone} onChange={setPhone} required /></Field>}
        </div>
        <ProviderForm value={ps.provider} onChange={ps.setProvider} config={ps.config} onConfig={ps.setConfig} hideMetaFields={!formularioManual} />
        {incorporado && !manual && (
          <>
            {([false, true] as const).map((coexist) => (
              <MetaSignupButton
                key={String(coexist)}
                label={label}
                coexist={coexist}
                onError={setError}
                onDone={(r) => {
                  if (r.registerError) toast.err(`Número cadastrado, mas a Meta não registrou na API oficial: ${r.registerError}. Termine pelo aviso no cartão do número — não precisa remover.`);
                  else if (r.syncErrors.length) toast.err(`Número conectado, mas a Meta recusou parte da sincronização (${r.syncErrors.join('; ')})`);
                  else toast.ok(`${coexist ? 'Número conectado; contatos e histórico chegam nos próximos minutos' : 'Número conectado pela Meta'}${r.businessName ? ` · portfólio ${r.businessName}` : ''}`);
                  onDone({ id: r.id, provider: 'meta' });
                  onClose();
                }}
              />
            ))}
            <button type="button" onClick={() => setManual(true)} className="text-xs text-accent-ink hover:underline">Já tenho o token e os IDs: preencher manualmente</button>
          </>
        )}
        {error && <p className="text-sm text-danger">{error}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onClose} disabled={create.isPending}>Cancelar</Button>
          {formularioManual && <Button type="submit" loading={create.isPending} loadingText={ps.provider === 'evolution' ? 'Criando e gerando QR…' : 'Validando na Meta…'}>{ps.provider === 'evolution' ? 'Criar e gerar QR' : 'Criar e validar'}</Button>}
        </div>
      </form>
    </Modal>
  );
}

/** A troca Meta Cloud API <-> Conexão Web. Uma tela, um clique. */
export function SwitchProviderModal({ number, onClose, onDone }: { number: NumberItem | null; onClose: () => void; onDone: Done }) {
  // número Meta abre na Meta (atualizar token); QR abre na Meta (migrar para a oficial)
  const ps = useProviderState('meta');
  const [error, setError] = useState<string | null>(null);
  const sw = useSwitchProvider();
  // Meta → Meta = trocar o token/IDs (token expirado, System User novo); a API aceita o mesmo provider
  const soCredenciais = ps.provider === 'meta' && number?.provider === 'meta';

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!number) return;
    setError(null);
    try {
      const r = await sw.mutateAsync({ id: number.id, provider: ps.provider, config: toConfig(ps.provider, ps.config) });
      onDone({ id: number.id, qrCode: r.qrCode, provider: ps.provider });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro');
    }
  }

  return (
    <Modal open={!!number} onClose={onClose} title={`${number?.provider === 'meta' ? 'Credenciais / provider' : 'Trocar provider'} · ${number?.label ?? ''}`}>
      <form onSubmit={submit} className="space-y-4">
        <p className="text-sm text-muted">
          Atualmente em <b>{number?.provider === 'meta' ? 'Meta Cloud API' : 'Conexão Web (QR Code)'}</b>. As conversas e o histórico continuam intactos; só a forma de enviar e receber muda.
        </p>
        <ProviderForm value={ps.provider} onChange={ps.setProvider} config={ps.config} onConfig={ps.setConfig} />
        {ps.provider === 'meta' && (
          <p className="text-xs text-muted">Lembrete: na Meta, mensagens fora da janela de 24h só saem por template aprovado.</p>
        )}
        {error && <p className="text-sm text-danger">{error}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onClose} disabled={sw.isPending}>Cancelar</Button>
          <Button type="submit" loading={sw.isPending} loadingText={soCredenciais ? 'Salvando…' : 'Trocando…'} disabled={ps.provider === number?.provider && !soCredenciais}>{soCredenciais ? 'Salvar e reconectar' : 'Trocar agora'}</Button>
        </div>
      </form>
    </Modal>
  );
}

/**
 * Editar nome e telefone (docs/04-providers-whatsapp.md#editar-nome-e-telefone). Telefone só no
 * QR Code: na API oficial ele é o da Meta. Ao conectar, o WhatsApp informa o telefone real e ele é
 * gravado por cima — a edição corrige o que foi digitado errado antes disso.
 */
export function EditNumberModal({ number, onClose }: { number: NumberItem | null; onClose: () => void }) {
  const [label, setLabel] = useState('');
  const [phone, setPhone] = useState('');
  const [error, setError] = useState<string | null>(null);
  const update = useUpdateNumber();
  useEffect(() => {
    if (!number) return;
    setLabel(number.label);
    setPhone(number.phone);
    setError(null);
  }, [number]);
  const oficial = number?.provider === 'meta';

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!number) return;
    setError(null);
    const nome = label.trim();
    if (!nome) return setError('Informe o nome do número.');
    try {
      await update.mutateAsync({ id: number.id, label: nome, ...(!oficial && phone !== number.phone && { phone }) });
      toast.ok('Número atualizado.');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro');
    }
  }

  return (
    <Modal open={!!number} onClose={onClose} title="Editar número">
      <form onSubmit={submit} className="space-y-3">
        <Field label="Nome (como aparece no painel)"><input className={inputCls} value={label} onChange={(e) => setLabel(e.target.value)} maxLength={60} required /></Field>
        <Field label="Telefone do WhatsApp">
          {oficial
            ? <input className={inputCls} value={`+${number?.phone ?? ''}`} disabled />
            : <PhoneInput value={phone} onChange={setPhone} required />}
        </Field>
        <p className="text-[12px] text-muted">
          {oficial
            ? 'Na API oficial o telefone vem da Meta e não pode ser editado.'
            : 'Corrige o telefone digitado errado. Não desconecta o número. Ao conectar pelo QR, o telefone do celular conectado é gravado automaticamente.'}
        </p>
        {error && <p className="text-sm text-danger">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancelar</Button>
          <Button type="submit" loading={update.isPending}>Salvar</Button>
        </div>
      </form>
    </Modal>
  );
}

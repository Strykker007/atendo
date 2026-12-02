'use client';
import { cn } from '@/lib/utils';
import { toast } from '@/components/ui/Toast';
import { useSetTenantActive, type Plan, type TenantRow } from '@/lib/hooks';

export const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

/** Rótulo do plano nos seletores: gratuito aparece como tal (e com o prazo), não como "R$ 0,00". */
export const planoLabel = (p: Plan, sufixo = '') =>
  p.isFree ? `${p.name} · Gratuito${p.durationDays ? ` (${p.durationDays} dias)` : ''}` : p.billingCycle === 'custom' ? `${p.name} · Personalizado` : `${p.name} · ${brl(Number(p.priceMonth))}${sufixo}`;

export const STATUS: Record<string, [string, string]> = { trialing: ['Teste', 'bg-warn-soft text-warn-ink'], active: ['Ativa', 'bg-ok-soft text-ok'], past_due: ['Pendente', 'bg-warn-soft text-warn-ink'], suspended: ['Suspensa', 'bg-danger-soft text-danger-ink'], canceled: ['Cancelada', 'bg-field text-muted'] };

/** Vencimento com o alerta: vencido em vermelho, até 7 dias em âmbar. */
export function Vencimento({ sub }: { sub: NonNullable<TenantRow['subscription']> }) {
  // gratuito permanente não vence
  if (sub.plan.isFree && !sub.plan.durationDays) return <span className="text-[12px] text-faint">Não vence</span>;
  const fim = new Date(sub.currentPeriodEnd);
  const dias = Math.ceil((fim.getTime() - Date.now()) / 86_400_000);
  const [cls, sufixo] = dias < 0 ? ['text-danger-ink font-semibold', `vencido há ${-dias} dia${dias === -1 ? '' : 's'}`] : dias <= 7 ? ['text-warn-ink font-semibold', dias === 0 ? 'vence hoje' : `em ${dias} dia${dias === 1 ? '' : 's'}`] : ['text-ink', ''];
  return (
    <div className={cn('text-[12px] tnum', cls)} title={sub.gateway ? `Controlado pelo ${sub.gateway === 'stripe' ? 'Stripe' : 'Asaas'}` : 'Definido manualmente — edite em Editar'}>
      {fim.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })}
      {sufixo && <div className="text-[10.5px] font-normal">{sufixo}</div>}
    </div>
  );
}

/**
 * O que o cliente paga por mês hoje — mesma regra do MRR no Financeiro (docs/05): o contratado
 * manda; nulo ou zero em plano pago é resto de gratuito/cadastro, então vale o do plano. × unidades.
 */
export const mensalidade = (s: NonNullable<TenantRow['subscription']>) => {
  if (s.plan.isFree) return 0;
  const contratado = Number(s.priceMonth ?? 0);
  return (contratado > 0 ? contratado : Number(s.plan.priceMonth)) * Math.max(1, s.units);
};

/** CPF/CNPJ com pontuação para exibir (o banco guarda só dígitos). */
export const fmtDoc = (d: string | null) => {
  if (!d) return '';
  if (d.length === 11) return d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
  if (d.length === 14) return d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5');
  return d;
};

/**
 * Editar o cliente.
 *
 * Antes dava para mexer em plano e status direto na tabela, mas **o nome não tinha onde ser
 * corrigido** — e nome de empresa errado é o erro mais comum do cadastro, porque vem de um
 * cadastro feito às pressas na hora de fechar a venda.
 *
 * O identificador não entra: ele já foi usado em registro e suporte, e trocá-lo depois quebra
 * a referência de quem procura o cliente por ele.
 */
/**
 * Desativar/reativar com os efeitos explicados (docs/desativar-cliente.md). Na desativação, a
 * cobrança só é cancelada se o dono confirmar. Devolve false se desistiu ou falhou.
 */
export async function mudarAcesso(t: TenantRow, ativo: boolean, m: ReturnType<typeof useSetTenantActive>): Promise<boolean> {
  if (ativo) {
    if (!confirm(`Reativar ${t.name}?\n\nA equipe volta a entrar. Os números voltam desconectados: os de QR precisam ler o QR de novo em Números. Campanhas pausadas continuam pausadas. Se a assinatura foi cancelada, atribua o plano de novo.`)) return false;
  } else if (!confirm(`Desativar ${t.name}?\n\n• A equipe é desconectada e não entra mais (donos do sistema continuam)\n• Os números QR são excluídos da Evolution (para voltar, ler o QR de novo)\n• Mensagens recebidas são ignoradas e nada é enviado\n• Fluxos em andamento param e campanhas ficam pausadas\n\nConversas, contatos e histórico ficam guardados.`)) return false;
  const sub = t.subscription;
  const cobra = !ativo && !!sub && !['canceled'].includes(sub.status) && !sub.plan.isFree;
  const cancelBilling = cobra && confirm(`Cancelar também a assinatura de ${t.name}${sub!.gateway ? ` no ${sub!.gateway === 'asaas' ? 'Asaas' : 'Stripe'}` : ''}?\n\nOK = cancela a cobrança agora. Cancelar = mantém a cobrança como está.`);
  try {
    const r = await m.mutateAsync({ id: t.id, active: ativo, cancelBilling });
    if (r.billing?.error) toast.warn(`Desativado, mas a assinatura não foi cancelada: ${r.billing.error}`);
    else toast.ok(ativo ? 'Cliente reativado' : r.billing?.canceled ? 'Cliente desativado e assinatura cancelada' : 'Cliente desativado');
    return true;
  } catch (err) { toast.err(err); return false; }
}

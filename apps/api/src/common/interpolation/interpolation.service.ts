import { Injectable } from '@nestjs/common';
import { GLOBAL_VARIABLE_PREFIX, attributeVarKey, greetingAt } from '@atendo/shared';
import { PrismaService } from '../prisma/prisma.service';
import type { InterpolateCtx } from './answer';

type ContactLike = InterpolateCtx['contact'] & { id: string };

/**
 * Monta o contexto das `{{variáveis}}` (docs/variaveis.md) — o mesmo para fluxo, boas-vindas,
 * campanha, mensagem do chat e mensagem agendada. A troca em si é o `interpolate` (puro).
 *
 * Globais: `empresa`/`company.name` (nome da **unidade** do número da conversa, quando ele é de uma
 * empresa — docs/empresas.md#variavel-empresa; senão, o nome do cliente), `saudacao`/`greeting` (no fuso do cliente, na hora do
 * envio) e `agent.name` quando há atendente. Campos livres da ficha entram em
 * `contact.attributes`, pela chave de `attributeVarKey`. Variáveis da empresa (`GlobalVariable`)
 * entram como `global.<key>` e também como `<key>` quando não colidem com uma global do sistema.
 */
@Injectable()
export class InterpolationService {
  constructor(private readonly prisma: PrismaService) {}

  async context(
    tenantId: string,
    contact: ContactLike,
    vars: Record<string, string> = {},
    extra?: { agentName?: string | null; now?: Date; numberId?: string | null },
  ): Promise<InterpolateCtx> {
    const [tenant, unidade, settings, attrs, companyVars] = await Promise.all([
      this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { name: true } }),
      // matriz e filial no mesmo cliente: as boas-vindas do número da filial dizem o nome da filial
      extra?.numberId
        ? this.prisma.whatsAppNumber.findFirst({ where: { id: extra.numberId, tenantId }, select: { company: { select: { name: true, deletedAt: true } } } })
        : null,
      this.prisma.tenantSettings.findUnique({ where: { tenantId }, select: { timezone: true } }),
      this.prisma.contactAttribute.findMany({ where: { tenantId, contactId: contact.id }, orderBy: { position: 'asc' }, select: { label: true, value: true } }),
      this.prisma.globalVariable.findMany({ where: { tenantId }, select: { key: true, value: true } }),
    ]);
    const attributes: Record<string, string> = {};
    // dois rótulos com a mesma chave ("CPF" e "C P F"): vale o primeiro da ficha
    for (const a of attrs) {
      const k = attributeVarKey(a.label);
      if (k && !(k in attributes)) attributes[k] = a.value;
    }
    const company = (unidade?.company && !unidade.company.deletedAt ? unidade.company.name : tenant?.name) ?? '';
    const greeting = greetingAt(extra?.now ?? new Date(), settings?.timezone || 'America/Sao_Paulo');
    const globals: Record<string, string> = { empresa: company, 'company.name': company, saudacao: greeting, greeting };
    if (extra?.agentName) globals['agent.name'] = extra.agentName;
    for (const v of companyVars) {
      globals[GLOBAL_VARIABLE_PREFIX + v.key] = v.value;
      // a do sistema vence (a API já recusa essas chaves; isto cobre uma reservada no futuro)
      if (!(v.key in globals)) globals[v.key] = v.value;
    }
    return { contact: { ...contact, attributes }, vars, globals };
  }

  /** Atalho para quem só tem os ids. */
  async forContact(tenantId: string, contactId: string, vars: Record<string, string> = {}, extra?: { agentName?: string | null; numberId?: string | null }) {
    const contact = await this.prisma.contact.findFirstOrThrow({ where: { id: contactId, tenantId } });
    return this.context(tenantId, contact, vars, extra);
  }
}

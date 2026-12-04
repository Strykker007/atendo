import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { GroupMember } from '@atendo/shared';
import { PrismaService } from '../../common/prisma/prisma.service';
import { NumbersService } from '../whatsapp/numbers.service';
import { ProviderRegistry } from '../whatsapp/providers/provider.registry';
import { phoneVariants } from './phone-variants';

/** a lista muda pouco e a tela pede a cada conversa de grupo aberta: 2 min sem ir à Evolution */
const CACHE_MS = 120_000;

/**
 * Quem está no grupo, para o @ do campo de mensagem (docs/grupos.md#mencionar-pelo-painel).
 * Os participantes vêm do WhatsApp (Evolution); o nome, do que já sabemos: contato salvo, nome
 * com que a pessoa escreveu no grupo, o que o WhatsApp informar — nessa ordem. O próprio número
 * fica de fora (ninguém se marca).
 */
@Injectable()
export class GroupMembersService {
  private readonly log = new Logger(GroupMembersService.name);
  private readonly cache = new Map<string, { at: number; members: GroupMember[] }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly numbers: NumbersService,
    private readonly registry: ProviderRegistry,
  ) {}

  async list(tenantId: string, conversationId: string): Promise<GroupMember[]> {
    const conv = await this.prisma.conversation.findFirst({
      where: { id: conversationId, tenantId },
      select: { numberId: true, contact: { select: { phone: true, isGroup: true } }, number: { select: { phone: true, waLid: true } } },
    });
    if (!conv) throw new NotFoundException('Conversa não encontrada');
    if (!conv.contact.isGroup) return [];
    const chave = `${conv.numberId}:${conv.contact.phone}`;
    const guardado = this.cache.get(chave);
    if (guardado && Date.now() - guardado.at < CACHE_MS) return guardado.members;

    const ctx = await this.numbers.context(conv.numberId);
    const provider = this.registry.get(ctx.provider);
    if (!provider.groupParticipants) return [];
    const crus = await provider.groupParticipants(ctx, conv.contact.phone).catch((err) => {
      // sem a lista o @ só não sugere ninguém; o envio segue normal
      this.log.warn(`participantes do grupo ${conv.contact.phone}: ${err instanceof Error ? err.message : err}`);
      return [];
    });

    const proprio = new Set(phoneVariants(conv.number.phone));
    const lid = conv.number.waLid?.replace(/@.*$/, '');
    const pessoas = crus.filter((p) => !(p.phone && proprio.has(p.phone)) && !(lid && p.jid.replace(/@.*$/, '') === lid));
    const fones = [...new Set(pessoas.flatMap((p) => (p.phone ? phoneVariants(p.phone) : [])))];
    const [contatos, escreveram] = fones.length
      ? await Promise.all([
          this.prisma.contact.findMany({ where: { tenantId, isGroup: false, phone: { in: fones }, name: { not: null } }, select: { phone: true, name: true } }),
          this.prisma.message.findMany({ where: { conversationId, senderPhone: { in: fones }, senderName: { not: null } }, orderBy: { createdAt: 'desc' }, take: 500, select: { senderPhone: true, senderName: true } }),
        ])
      : [[], []];
    const mesmo = (a: string | null | undefined, b: string) => !!a && phoneVariants(b).includes(a);

    const members = pessoas.map<GroupMember>((p) => ({
      jid: p.jid,
      phone: p.phone,
      admin: p.admin,
      name: (p.phone ? contatos.find((c) => mesmo(c.phone, p.phone!))?.name?.trim() : undefined)
        || (p.phone ? escreveram.find((m) => mesmo(m.senderPhone, p.phone!))?.senderName?.trim() : undefined)
        || p.name
        || (p.phone ? `+${p.phone}` : `Participante ${p.jid.replace(/@.*$/, '').slice(-4)}`),
    })).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
    this.cache.set(chave, { at: Date.now(), members });
    return members;
  }
}

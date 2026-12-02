import { Injectable, Logger } from '@nestjs/common';
import type { Contact, WhatsAppNumber } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ConversationsGateway } from './conversations.gateway';
import { agendaParaRestaurar, escolherDaAgenda, normalizeContactName, nomeDaAgendaTroca, trocaNaAgenda } from './contact-name';
import { phoneVariants } from './phone-variants';
import { isGroupJid } from './inbound-support.service';

/**
 * Contato de quem escreve: achar (com/sem nono dígito), criar (pessoa ou grupo), nome pela agenda
 * do celular e avisar o painel. Saiu do InboundService (docs/plano-arquitetura.md, Fase 2).
 */
@Injectable()
export class InboundContactsService {
  private readonly log = new Logger(InboundContactsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly gateway: ConversationsGateway,
  ) {}

  /**
   * Contato novo: nasce com o nome da agenda do celular, se houver (`phonebook_entries`); senão
   * com o pushName. `upsert` porque duas mensagens da mesma pessoa podem chegar juntas.
   */
  /**
   * "Ficha" do grupo liberado para as conversas: o telefone é o jid e o nome vem da lista de
   * grupos do número (o pushName de cada mensagem é de quem escreveu, não do grupo).
   */
  /**
   * Contato da mensagem recebida: forma exata primeiro; senão a mesma pessoa com/sem o nono
   * dígito. A Meta devolve o `wa_id` sem o 9 em muitos celulares antigos — quem foi chamado pelo
   * painel (digitado com o 9) respondia e virava um segundo contato, numa conversa nova.
   */
  async findContact(tenantId: string, phone: string) {
    const exato = await this.prisma.contact.findUnique({ where: { tenantId_phone: { tenantId, phone } } });
    if (exato || isGroupJid(phone)) return exato;
    const formas = phoneVariants(phone).filter((v) => v !== phone);
    if (!formas.length) return null;
    return this.prisma.contact.findFirst({ where: { tenantId, phone: { in: formas }, isGroup: false }, orderBy: { createdAt: 'asc' } });
  }

  async createGroupContact(number: WhatsAppNumber, jid: string) {
    const g = await this.prisma.whatsAppGroup.findUnique({ where: { numberId_jid: { numberId: number.id, jid } }, select: { name: true } });
    return this.prisma.contact.upsert({
      where: { tenantId_phone: { tenantId: number.tenantId, phone: jid } },
      create: { tenantId: number.tenantId, phone: jid, isGroup: true, name: g?.name ?? 'Grupo', nameSource: 'manual' },
      update: { isGroup: true },
    });
  }

  async createContact(number: WhatsAppNumber, phone: string, pushName?: string) {
    // agenda de número reservado (ex.: celular pessoal do dono) não dá nome a contato: o contato é
    // um só na conta e o nome apareceria para quem atende pelos outros números (docs/agenda-do-numero.md)
    const agenda = escolherDaAgenda(
      await this.prisma.phonebookEntry.findMany({ where: { tenantId: number.tenantId, phone, number: { reserved: false } }, take: 10 }),
      number.id,
    );
    const inicial = agenda ? { name: normalizeContactName(agenda.name), nameSource: 'agenda' as const } : { name: normalizeContactName(pushName) || null, nameSource: 'whatsapp' as const };
    return this.prisma.contact.upsert({
      where: { tenantId_phone: { tenantId: number.tenantId, phone } },
      create: { tenantId: number.tenantId, phone, ...inicial },
      update: {},
    });
  }

  /**
   * Mensagem chegou com um pushName igual ao nome atual da agenda que acabou de ser trocado: a
   * troca era o nome de perfil do WhatsApp (a pessoa mudou o nome dela sem mandar mensagem e a
   * Evolution avisou como se fosse agenda). Volta a agenda para o nome anterior e, se o contato
   * tinha recebido esse nome pela agenda, ele também. Ver `agendaParaRestaurar`.
   */
  async restaurarAgenda(tenantId: string, contact: Contact, pushName: string): Promise<Contact> {
    const entradas = await this.prisma.phonebookEntry.findMany({
      where: { tenantId, phone: contact.phone, previousName: { not: null } },
      select: { id: true, numberId: true, name: true, previousName: true },
    });
    let paraContato: string | null = null;
    for (const e of entradas) {
      const nome = agendaParaRestaurar(e, pushName);
      if (!nome) continue;
      await this.prisma.phonebookEntry.update({ where: { id: e.id }, data: { name: nome, previousName: null } });
      this.log.warn(`agenda ${e.numberId} …${contact.phone.slice(-4)}: "${e.name}" era o nome de perfil do WhatsApp, não a agenda — volta para "${nome}"`);
      if (contact.nameSource === 'agenda' && normalizeContactName(contact.name) === normalizeContactName(e.name)) paraContato = nome;
    }
    if (!paraContato) return contact;
    return this.prisma.contact.update({ where: { id: contact.id }, data: { name: paraContato } });
  }

  /**
   * Nome da sincronização de contatos (agenda do celular). Guarda na agenda do número
   * (`phonebook_entries`) e, se a pessoa já é contato, aplica a ela. Não cria contato: a agenda
   * tem milhares de pessoas e não pode aparecer no painel.
   *
   * O mesmo evento também chega com o pushName de cada mensagem: se o contato já mandou
   * mensagem com exatamente esse nome, não é agenda — nem guarda, nem aplica.
   */
  async applyContactName(number: WhatsAppNumber, c: { phone: string; name: string }, changedContactIds?: Set<string>) {
    const name = normalizeContactName(c.name);
    if (!name) return;
    const contact = await this.prisma.contact.findUnique({
      where: { tenantId_phone: { tenantId: number.tenantId, phone: c.phone } },
      select: { id: true, name: true, nameSource: true },
    });
    const jaVeioEmMensagem = !!contact && !!(await this.prisma.message.findFirst({
      where: { direction: 'in', conversation: { tenantId: number.tenantId, contactId: contact.id }, raw: { path: ['pushName'], equals: c.name } },
      select: { id: true },
    }));
    if (jaVeioEmMensagem) return;
    const chave = { numberId_phone: { numberId: number.id, phone: c.phone } };
    const atual = await this.prisma.phonebookEntry.findUnique({ where: { ...chave, tenantId: number.tenantId }, select: { name: true, previousName: true } });
    const registro = trocaNaAgenda(atual, name);
    if (registro) {
      await this.prisma.phonebookEntry.upsert({
        where: { ...chave, tenantId: number.tenantId },
        create: { tenantId: number.tenantId, numberId: number.id, phone: c.phone, name: registro.name },
        update: registro,
      });
      // nome da agenda trocado fica no log: é o rastro para auditar se a troca era mesmo agenda
      if (atual) this.log.log(`agenda ${number.id} …${c.phone.slice(-4)}: "${atual.name}" → "${registro.name}"`);
    }
    // número reservado: a agenda fica guardada só nele, sem renomear o contato da conta inteira
    if (number.reserved || !contact || !nomeDaAgendaTroca(contact, name, false)) return;
    await this.prisma.contact.update({ where: { id: contact.id, tenantId: number.tenantId }, data: { name, nameSource: 'agenda' } });
    if (changedContactIds) changedContactIds.add(contact.id);
    else await this.emitContactConversations(number.tenantId, contact.id);
  }

  /**
   * Sincronização completa da agenda do aparelho (job periódico, `contacts-sync.ts`). Passa
   * cada nome pela MESMA regra do webhook (`applyContactName`): guarda na agenda do número e
   * atualiza o nome de quem já é contato, sem criar contato novo. Só processa o que mudou desde a
   * última vez — a agenda tem milhares de linhas e quase nada muda entre uma rodada e outra.
   */
  async syncPhonebook(number: WhatsAppNumber, list: { phone: string; name: string }[]) {
    const currentNames = new Map((await this.prisma.phonebookEntry.findMany({
      where: { tenantId: number.tenantId, numberId: number.id }, select: { phone: true, name: true },
    })).map((entry) => [entry.phone, normalizeContactName(entry.name)]));
    const changedContactIds = new Set<string>();
    let changed = 0;
    try {
      for (const entry of list) {
        const name = normalizeContactName(entry.name);
        if (!name || currentNames.get(entry.phone) === name) continue;
        await this.applyContactName(number, { ...entry, name }, changedContactIds);
        currentNames.set(entry.phone, name);
        changed++;
      }
    } finally {
      // Mesmo com falha parcial, publica uma vez as conversas dos contatos já atualizados.
      if (changedContactIds.size) await this.emitContactConversations(number.tenantId, [...changedContactIds]);
    }
    return { total: list.length, changed };
  }

  /**
   * Contato que nasceu sem nome (conversa começada pelo celular do cliente): pergunta ao
   * provider. O que vier não dá para saber se é agenda ou pushName — entra como `whatsapp`.
   */
  async fillMissingName(number: WhatsAppNumber, contactId: string, lookup: (phone: string) => Promise<string | undefined>) {
    const contact = await this.prisma.contact.findUnique({ where: { id: contactId }, select: { phone: true, name: true } });
    if (!contact || contact.name) return;
    const name = await lookup(contact.phone);
    if (!name) return;
    const r = await this.prisma.contact.updateMany({ where: { id: contactId, name: null }, data: { name, nameSource: 'whatsapp' } });
    if (r.count) await this.emitContactConversations(number.tenantId, contactId);
  }

  /** O nome aparece na lista e no cabeçalho: avisa as telas abertas. */
  private async emitContactConversations(tenantId: string, contactId: string | string[]) {
    const convs = await this.prisma.conversation.findMany({ where: { tenantId, contactId: Array.isArray(contactId) ? { in: contactId } : contactId } });
    const emitted = new Set<string>();
    for (const conversation of convs) {
      if (emitted.has(conversation.id)) continue;
      emitted.add(conversation.id);
      this.gateway.emitConversation(tenantId, conversation);
    }
  }
}

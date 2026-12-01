import { BadRequestException, ConflictException } from '@nestjs/common';
import { AppointmentStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { type AuthUser } from '../auth/current-user.decorator';
import { SchedulingService } from './scheduling.service';
import { normalizeReminderMinutes } from './slots';
import { deletionVerdict, type DeletionUsage } from './deletion';
import { CreateAppointmentDto, ProfessionalDto, ServiceDto, SettingsDto, UpdateAppointmentDto, UpdateProfessionalDto, UpdateServiceDto } from './scheduling.dto';
import { Injectable } from '@nestjs/common';

/** Regras das rotas de SchedulingController (docs/plano-arquitetura.md, Fase 1: controller só recebe e delega). */
@Injectable()
export class SchedulingAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scheduling: SchedulingService,
  ) {}

  // ----- preferências -----
  settings(u: AuthUser) {
    return this.scheduling.settings(u.tenantId);
  }
  async updateSettings(u: AuthUser, dto: SettingsDto) {
    await this.scheduling.settings(u.tenantId);
    const { reminderTemplate, clientReminderMinutes, ...rest } = dto;
    // arquivo do cabeçalho do template: só do storage do próprio tenant
    if (reminderTemplate?.headerMediaKey && !reminderTemplate.headerMediaKey.startsWith(`media/${u.tenantId}/`)) throw new BadRequestException('Arquivo do cabeçalho inválido');
    const tpl = reminderTemplate === undefined ? {} : { reminderTemplate: reminderTemplate === null ? Prisma.DbNull : ({ ...reminderTemplate } as Prisma.InputJsonValue) };
    return this.prisma.schedulingSettings.update({ where: { tenantId: u.tenantId }, data: { ...rest, ...(clientReminderMinutes && { clientReminderMinutes: normalizeReminderMinutes(clientReminderMinutes) }), ...tpl } });
  }

  // ----- profissionais -----
  professionals(u: AuthUser) {
    return this.prisma.professional.findMany({ where: { tenantId: u.tenantId }, include: { hours: { orderBy: [{ weekday: 'asc' }, { start: 'asc' }] } }, orderBy: { name: 'asc' } });
  }
  createProfessional(u: AuthUser, dto: ProfessionalDto) {
    const { hours, phone, ...rest } = dto;
    return this.prisma.professional.create({ data: { tenantId: u.tenantId, ...rest, phone: phone?.replace(/^\+/, '') || null, hours: { create: (hours ?? []).map((h) => ({ weekday: h.weekday, start: h.start, end: h.end })) } }, include: { hours: true } });
  }
  async updateProfessional(u: AuthUser, id: string, dto: UpdateProfessionalDto) {
    await this.prisma.professional.findFirstOrThrow({ where: { id, tenantId: u.tenantId } });
    const { hours, phone, ...rest } = dto;
    return this.prisma.professional.update({
      where: { id },
      data: { ...rest, ...(phone !== undefined && { phone: phone?.replace(/^\+/, '') || null }), ...(hours && { hours: { deleteMany: {}, create: hours.map((h) => ({ weekday: h.weekday, start: h.start, end: h.end })) } }) },
      include: { hours: true },
    });
  }
  /** Quantos agendamentos o profissional tem — a tela mostra antes de excluir. */
  async professionalUsage(u: AuthUser, id: string) {
    await this.prisma.professional.findFirstOrThrow({ where: { id, tenantId: u.tenantId } });
    return this.usage({ professionalId: id });
  }
  /**
   * Exclusão definitiva (docs/13-agendamento.md#excluir). Desativar é o "Ativo" da edição.
   * Recusa com agendamento futuro; com só histórico, exige `?withHistory=true` (apaga junto).
   */
  async deleteProfessional(u: AuthUser, id: string, withHistory?: string) {
    await this.prisma.professional.findFirstOrThrow({ where: { id, tenantId: u.tenantId } });
    const verdict = deletionVerdict('profissional', await this.usage({ professionalId: id }), withHistory === 'true');
    if (!verdict.ok) throw new ConflictException({ code: verdict.code, message: verdict.message });
    // agendamentos e horários de trabalho caem em cascata (schema)
    await this.prisma.professional.delete({ where: { id } });
    return { ok: true };
  }

  // ----- serviços -----
  services(u: AuthUser) {
    return this.prisma.service.findMany({ where: { tenantId: u.tenantId }, orderBy: [{ position: 'asc' }, { name: 'asc' }] });
  }
  createService(u: AuthUser, dto: ServiceDto) {
    return this.prisma.service.create({ data: { tenantId: u.tenantId, ...dto } });
  }
  async updateService(u: AuthUser, id: string, dto: UpdateServiceDto) {
    await this.prisma.service.findFirstOrThrow({ where: { id, tenantId: u.tenantId } });
    return this.prisma.service.update({ where: { id }, data: dto });
  }
  async serviceUsage(u: AuthUser, id: string) {
    await this.prisma.service.findFirstOrThrow({ where: { id, tenantId: u.tenantId } });
    return this.usage({ serviceId: id });
  }
  /** Exclusão definitiva, mesmas regras do profissional. */
  async deleteService(u: AuthUser, id: string, withHistory?: string) {
    await this.prisma.service.findFirstOrThrow({ where: { id, tenantId: u.tenantId } });
    const verdict = deletionVerdict('serviço', await this.usage({ serviceId: id }), withHistory === 'true');
    if (!verdict.ok) throw new ConflictException({ code: verdict.code, message: verdict.message });
    // a relação agendamento → serviço não tem cascata: apaga o histórico antes, na mesma transação
    await this.prisma.$transaction([
      this.prisma.appointment.deleteMany({ where: { serviceId: id, tenantId: u.tenantId } }),
      this.prisma.service.delete({ where: { id } }),
    ]);
    return { ok: true };
  }

  /** Agendamentos futuros ativos × o resto (histórico) de um profissional ou serviço. */
  private async usage(where: { professionalId: string } | { serviceId: string }): Promise<DeletionUsage> {
    const ativos = { status: { in: ['scheduled', 'confirmed'] as AppointmentStatus[] }, startAt: { gt: new Date() } };
    const [future, total] = await Promise.all([
      this.prisma.appointment.count({ where: { ...where, ...ativos } }),
      this.prisma.appointment.count({ where }),
    ]);
    return { future, past: total - future };
  }

  // ----- disponibilidade e agendamentos -----
  availability(u: AuthUser, professionalId: string, serviceId: string, from?: string, days?: string) {
    return this.scheduling.availability(u.tenantId, professionalId, serviceId, from ? new Date(from) : new Date(), days ? Number(days) : undefined);
  }

  appointments(u: AuthUser, from: string, to: string, professionalId?: string, contactId?: string) {
    return this.scheduling.list(u.tenantId, { from: new Date(from), to: new Date(to), professionalId: professionalId || undefined, contactId: contactId || undefined });
  }

  create(u: AuthUser, dto: CreateAppointmentDto) {
    return this.scheduling.create(u.tenantId, { ...dto, startAt: new Date(dto.startAt), source: 'panel', createdById: u.id });
  }

  update(u: AuthUser, id: string, dto: UpdateAppointmentDto) {
    return this.scheduling.update(u.tenantId, id, { ...dto, startAt: dto.startAt ? new Date(dto.startAt) : undefined });
  }

  /** Ficha rápida do contato: visitas concluídas, último serviço, próximos horários. */
  async contactCard(u: AuthUser, contactId: string) {
    await this.prisma.contact.findFirstOrThrow({ where: { id: contactId, tenantId: u.tenantId } });
    const [history, upcoming] = await Promise.all([
      this.scheduling.contactHistory(contactId),
      this.prisma.appointment.findMany({ where: { contactId, status: { in: ['scheduled', 'confirmed'] }, startAt: { gt: new Date() } }, orderBy: { startAt: 'asc' }, take: 3, include: { service: true, professional: { select: { name: true } } } }),
    ]);
    return { ...history, upcoming };
  }
}

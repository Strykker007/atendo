import { PrismaService } from '../../common/prisma/prisma.service';
import { UsageService } from '../billing/usage.service';
import { CompanyBillingDto, CompanyDto } from './companies.dto';
import { CompaniesService } from './companies.service';
import { Injectable } from '@nestjs/common';

/** Regras das rotas de AdminCompaniesController (docs/plano-arquitetura.md, Fase 1: controller só recebe e delega). */
@Injectable()
export class CompaniesSystemAdminService {
  constructor(private readonly prisma: PrismaService, private readonly companies: CompaniesService, private readonly usage: UsageService) {}

  async list(tenantId: string) {
    await this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { id: true } });
    return this.companies.list(tenantId);
  }

  /** O que o formulário precisa do cliente: números, equipe e o limite do plano. */
  async options(tenantId: string) {
    const [numbers, users, plan] = await Promise.all([
      this.prisma.whatsAppNumber.findMany({ where: { tenantId, deletedAt: null }, orderBy: { createdAt: 'asc' }, select: { id: true, label: true, phone: true } }),
      this.prisma.user.findMany({ where: { tenantId, role: { not: 'super_admin' } }, orderBy: { name: 'asc' }, select: { id: true, name: true, isActive: true } }),
      // limite efetivo: com a personalização do dono por cima do plano
      this.usage.limits(tenantId),
    ]);
    return { numbers, users, maxCompanies: plan?.limits.maxCompanies ?? null };
  }

  async create(tenantId: string, dto: CompanyDto) {
    await this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { id: true } });
    return this.companies.create(tenantId, dto);
  }

  update(tenantId: string, id: string, dto: Partial<CompanyDto>) {
    return this.companies.update(tenantId, id, dto);
  }

  remove(tenantId: string, id: string) {
    return this.companies.remove(tenantId, id);
  }

  /** Assinatura própria ou herdada do grupo (docs/empresas.md#cobrança). */
  billing(tenantId: string, id: string, dto: CompanyBillingDto) {
    return this.companies.setBilling(tenantId, id, dto);
  }
}

import { PrismaService } from '../../common/prisma/prisma.service';
import { type AuthUser } from '../auth/current-user.decorator';
import { CompanyDto } from './companies.dto';
import { CompaniesService } from './companies.service';
import { Injectable } from '@nestjs/common';

/** Regras das rotas de CompaniesController (docs/plano-arquitetura.md, Fase 1: controller só recebe e delega). */
@Injectable()
export class CompaniesAdminService {
  constructor(private readonly prisma: PrismaService, private readonly companies: CompaniesService) {}

  list(u: AuthUser) {
    return this.companies.list(u.tenantId);
  }

  /** O que o seletor do topo oferece: só as empresas que a pessoa opera. */
  async mine(u: AuthUser) {
    if (!u.companyIds?.length) return [];
    return this.prisma.company.findMany({ where: { tenantId: u.tenantId, id: { in: u.companyIds }, deletedAt: null }, orderBy: { name: 'asc' }, select: { id: true, name: true } });
  }

  create(u: AuthUser, dto: CompanyDto) {
    return this.companies.create(u.tenantId, dto);
  }

  update(u: AuthUser, id: string, dto: Partial<CompanyDto>) {
    return this.companies.update(u.tenantId, id, dto);
  }

  remove(u: AuthUser, id: string) {
    return this.companies.remove(u.tenantId, id);
  }
}

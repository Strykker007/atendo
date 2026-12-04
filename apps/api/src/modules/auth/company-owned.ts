import { BadRequestException } from '@nestjs/common';
import type { PrismaService } from '../../common/prisma/prisma.service';
import type { AuthUser } from './current-user.decorator';

/**
 * Coisas de uma unidade só — pasta de respostas rápidas, fluxo (docs/empresas.md#o-que-é-de-cada-unidade).
 * `companyId` null = de todas as unidades. A pessoa enxerga as gerais e as das unidades dela:
 * a selecionada no topo ou, a quem é restrito, todas as permitidas. Sem unidade selecionada e sem
 * restrição (admin vendo "todas"), vê tudo; a conversa recorta pela unidade do número, na tela.
 */
export function visibleCompanyWhere(u: AuthUser): { OR?: ({ companyId: null } | { companyId: { in: string[] } })[] } {
  if (!u.companyIds) return {};
  const unidades = u.companyId ? [u.companyId] : u.companyRestricted ? u.companyIds : null;
  return unidades ? { OR: [{ companyId: null }, { companyId: { in: unidades } }] } : {};
}

/** A unidade escolhida tem de ser do cliente (e das que a pessoa pode ver). */
export async function assertOwnCompany(prisma: PrismaService, u: AuthUser, companyId: string | null | undefined) {
  if (!companyId) return;
  const ok = await prisma.company.count({ where: { id: companyId, tenantId: u.tenantId, deletedAt: null } });
  if (!ok || (u.companyRestricted && !u.companyIds?.includes(companyId))) throw new BadRequestException('Unidade inválida');
}

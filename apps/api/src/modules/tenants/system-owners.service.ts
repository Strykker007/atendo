import { BadRequestException } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuthService } from '../auth/auth.service';
import { PermissionsService } from '../auth/permissions.service';
import { type AuthUser } from '../auth/current-user.decorator';
import { TenantProvisioningService } from './tenant-provisioning.service';
import { InviteOwnerDto, LinkDto, PromoteDto } from './system-owners.dto';
import { Injectable } from '@nestjs/common';

/**
 * dono = PESSOA (login principal, docs/multiempresa.md) super_admin, marcada, ou com um vínculo
 * marcado — docs/donos-do-sistema.md
 */
const OWNER = {
  primaryUserId: null,
  OR: [{ role: 'super_admin' as const }, { isSystemOwner: true }, { memberships: { some: { isSystemOwner: true, isActive: true } } }],
};

/** linhas da pessoa: o login principal e os vínculos */
const ROWS_OF = (personId: string) => ({ OR: [{ id: personId }, { primaryUserId: personId }] });

const SELECT = {
  id: true, name: true, email: true, role: true, isActive: true, isSystemOwner: true, invitedAt: true, passwordSetAt: true, lastLoginAt: true,
  tenant: { select: { id: true, name: true } },
  memberships: { where: { isActive: true }, select: { id: true, role: true, isSystemOwner: true, tenant: { select: { id: true, name: true } } }, orderBy: { createdAt: 'asc' as const } },
} as const;

/** Regras das rotas de SystemOwnersController (docs/plano-arquitetura.md, Fase 1: controller só recebe e delega). */
@Injectable()
export class SystemOwnersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auth: AuthService,
    private readonly permissions: PermissionsService,
    private readonly provisioning: TenantProvisioningService,
  ) {}

  list() {
    return this.prisma.user.findMany({ where: OWNER, select: SELECT, orderBy: [{ isActive: 'desc' }, { name: 'asc' }] });
  }

  /** Usuários de clientes que podem virar dono (busca por nome ou e-mail). */
  candidates(q?: string) {
    const termo = (q ?? '').trim();
    if (termo.length < 2) return [];
    return this.prisma.user.findMany({
      where: { isActive: true, primaryUserId: null, isSystemOwner: false, role: { not: 'super_admin' }, OR: [{ email: { contains: termo, mode: 'insensitive' } }, { name: { contains: termo, mode: 'insensitive' } }] },
      select: { id: true, name: true, email: true, role: true, tenant: { select: { id: true, name: true } } },
      orderBy: { name: 'asc' },
      take: 10,
    });
  }

  /** Marca um usuário existente de um cliente como dono. */
  async promote(dto: PromoteDto) {
    const target = await this.prisma.user.findUnique({ where: { id: dto.userId }, select: { role: true, isSystemOwner: true, isActive: true, primaryUserId: true } });
    if (!target || !target.isActive || target.primaryUserId) throw new BadRequestException('Usuário não encontrado ou desativado.');
    if (target.role === 'super_admin' || target.isSystemOwner) throw new BadRequestException('Este usuário já é dono do sistema.');
    const row = await this.prisma.user.update({ where: { id: dto.userId }, data: { isSystemOwner: true }, select: SELECT });
    this.permissions.invalidate();
    return row;
  }

  /** Dono novo, sem cliente: convite para definir a senha (e-mail quando houver; o link volta sempre). */
  async invite(u: AuthUser, dto: InviteOwnerDto) {
    const email = dto.email.trim().toLowerCase();
    if (await this.prisma.user.findFirst({ where: { email: { equals: email, mode: 'insensitive' } }, select: { id: true } })) {
      throw new BadRequestException('Já existe um usuário com este e-mail. Para torná-lo dono, busque por ele em "Usuário existente".');
    }
    const user = await this.prisma.user.create({
      data: { tenantId: null, email, name: dto.name.trim(), role: 'super_admin', passwordHash: await this.auth.hashPassword(randomBytes(24).toString('base64url')), invitedAt: new Date() },
      select: SELECT,
    });
    const enviado = await this.auth.sendInvite(user.id, u.name, 'Atendo (donos do sistema)').catch(() => null);
    return { ...user, inviteLink: enviado ?? (await this.auth.inviteLink(user.id)).link, emailSent: !!enviado };
  }

  /** Novo link de convite de um dono que ainda não definiu a senha (o anterior deixa de valer). */
  async inviteLink(id: string) {
    const target = await this.prisma.user.findFirst({ where: { id, ...OWNER }, select: { passwordSetAt: true } });
    if (!target) throw new BadRequestException('Dono não encontrado.');
    if (target.passwordSetAt) throw new BadRequestException('Este dono já definiu a senha.');
    return this.auth.inviteLink(id);
  }

  /**
   * Vincula o dono a uma empresa (docs/multiempresa.md): cria a linha dele lá, com o papel escolhido —
   * membro de verdade (atende, recebe transferências, aparece na equipe), sem e-mail nem senha
   * próprios: entra pelo login principal e troca no seletor. `owner` = atua como dono nesta empresa
   * (acesso amplo). Vínculo desativado na mesma empresa volta, com o histórico dele.
   */
  async link(id: string, dto: LinkDto) {
    const person = await this.prisma.user.findFirst({ where: { id, ...OWNER, isActive: true }, select: { id: true, name: true, tenantId: true } });
    if (!person) throw new BadRequestException('Dono não encontrado.');
    const tenant = await this.prisma.tenant.findUnique({ where: { id: dto.tenantId }, select: { id: true } });
    if (!tenant) throw new BadRequestException('Cliente não encontrado.');
    if (person.tenantId === tenant.id) throw new BadRequestException('Esta já é a empresa do login principal.');
    const existing = await this.prisma.user.findFirst({ where: { primaryUserId: person.id, tenantId: tenant.id }, select: { id: true, isActive: true } });
    if (existing?.isActive) throw new BadRequestException('Já vinculado a esta empresa.');
    const data = { role: dto.role, isSystemOwner: !!dto.owner, isActive: true, name: person.name };
    const row = existing
      ? await this.prisma.user.update({ where: { id: existing.id }, data, select: { id: true } })
      : await this.prisma.user.create({
          data: { ...data, tenantId: tenant.id, primaryUserId: person.id, email: null, passwordHash: await this.auth.hashPassword(randomBytes(24).toString('base64url')) },
          select: { id: true },
        });
    await this.provisioning.linkRoleProfile(tenant.id, row.id, dto.role);
    this.permissions.invalidate();
    return this.prisma.user.findUniqueOrThrow({ where: { id: person.id }, select: SELECT });
  }

  /** Desfaz um vínculo: a linha da empresa é desativada (conversas e histórico ficam) e as sessões dela caem. */
  async unlink(id: string, userId: string) {
    const row = await this.prisma.user.findFirst({ where: { id: userId, primaryUserId: id }, select: { id: true } });
    if (!row) throw new BadRequestException('Vínculo não encontrado.');
    await this.prisma.user.update({ where: { id: row.id }, data: { isActive: false } });
    await this.prisma.refreshToken.updateMany({ where: { userId: row.id, revokedAt: null }, data: { revokedAt: new Date() } });
    this.permissions.invalidate();
    return this.prisma.user.findUniqueOrThrow({ where: { id }, select: SELECT });
  }

  /**
   * Tira de dono. Marcado: perde só a marcação (continua no cliente dele). `super_admin` sem
   * cliente não tem outro acesso: é desativado.
   */
  async remove(u: AuthUser, id: string) {
    if (id === (u.impersonatorId ?? u.personId)) throw new BadRequestException('Você não pode tirar a si mesmo de dono.');
    const target = await this.prisma.user.findFirst({ where: { id, ...OWNER }, select: { role: true, tenantId: true, isActive: true } });
    if (!target) throw new BadRequestException('Dono não encontrado.');
    const outros = await this.prisma.user.count({ where: { ...OWNER, isActive: true, id: { not: id } } });
    if (!outros) throw new BadRequestException('O sistema precisa de pelo menos um dono ativo.');
    // a marcação sai de todas as empresas da pessoa (os vínculos continuam, como membro comum)
    await this.prisma.user.updateMany({ where: ROWS_OF(id), data: { isSystemOwner: false } });
    if (target.role === 'super_admin' && !target.tenantId) {
      // sem empresa própria não há outro acesso: o login sai, e com ele os vínculos
      await this.prisma.user.update({ where: { id }, data: { isActive: false } });
      await this.prisma.refreshToken.updateMany({ where: { revokedAt: null, user: ROWS_OF(id) }, data: { revokedAt: new Date() } });
    }
    this.permissions.invalidate();
    return { ok: true };
  }
}

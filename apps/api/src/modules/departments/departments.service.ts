import { BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { PermissionsService } from '../auth/permissions.service';
import { type AuthUser } from '../auth/current-user.decorator';
import { DepartmentDto } from './departments.dto';
import { Injectable } from '@nestjs/common';

const SELECT = {
  id: true, name: true, description: true, color: true, isActive: true, parentId: true, createdAt: true,
  users: { select: { user: { select: { id: true, name: true, isActive: true } } } },
  _count: { select: { conversations: { where: { status: { not: 'closed' } } } } },
} satisfies Prisma.DepartmentSelect;

function duplicate(err: unknown): never {
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw new ConflictException('Já existe um departamento com esse nome.');
  throw err;
}

/** Regras das rotas de DepartmentsController (docs/plano-arquitetura.md, Fase 1: controller só recebe e delega). */
@Injectable()
export class DepartmentsService {
  constructor(private readonly prisma: PrismaService, private readonly permissions: PermissionsService) {}

  list(u: AuthUser) {
    return this.prisma.department.findMany({ where: { tenantId: u.tenantId }, orderBy: [{ isActive: 'desc' }, { name: 'asc' }], select: SELECT });
  }

  async create(u: AuthUser, dto: DepartmentDto) {
    const { userIds, ...data } = dto;
    if (data.parentId) await this.assertParent(u.tenantId, null, data.parentId);
    const dept = await this.prisma.department
      .create({ data: { tenantId: u.tenantId, ...data, name: data.name.trim(), description: data.description?.trim() || null } })
      .catch(duplicate);
    if (userIds) await this.setUsers(u.tenantId, dept.id, userIds);
    return this.prisma.department.findUniqueOrThrow({ where: { id: dept.id }, select: SELECT });
  }

  async update(u: AuthUser, id: string, dto: Partial<DepartmentDto>) {
    const { userIds, ...data } = dto;
    const atual = await this.prisma.department.findFirstOrThrow({ where: { id, tenantId: u.tenantId }, select: { id: true, parentId: true } });
    if (data.parentId) await this.assertParent(u.tenantId, id, data.parentId);
    await this.prisma.department
      .update({
        where: { id, tenantId: u.tenantId },
        data: { ...data, ...(data.name !== undefined && { name: data.name.trim() }), ...(data.description !== undefined && { description: data.description?.trim() || null }) },
      })
      .catch(duplicate);
    if (userIds) await this.setUsers(u.tenantId, id, userIds);
    // o alcance dos gestores muda com a árvore
    else if (data.parentId !== undefined && (data.parentId ?? null) !== atual.parentId) this.permissions.invalidate();
    return this.prisma.department.findUniqueOrThrow({ where: { id }, select: SELECT });
  }

  /** Pai do mesmo cliente e sem ciclo: não pode ficar abaixo de si mesmo nem de um departamento que está abaixo dele. */
  private async assertParent(tenantId: string, id: string | null, parentId: string) {
    const todos = await this.prisma.department.findMany({ where: { tenantId }, select: { id: true, parentId: true } });
    const pai = new Map(todos.map((d) => [d.id, d.parentId]));
    if (!pai.has(parentId)) throw new BadRequestException('Departamento acima não encontrado.');
    for (let at: string | null | undefined = parentId, passos = 0; at && passos <= todos.length; at = pai.get(at), passos++) {
      if (at === id) throw new BadRequestException('Um departamento não pode ficar abaixo dele mesmo nem de um que está abaixo dele.');
    }
  }

  /** As conversas do departamento ficam sem departamento (passam a aparecer para toda a equipe); os departamentos abaixo dele vão para o topo. */
  async remove(u: AuthUser, id: string) {
    const dept = await this.prisma.department.delete({ where: { id, tenantId: u.tenantId } });
    this.permissions.invalidate();
    return dept;
  }

  /** Só usuários deste cliente: os ids vêm do corpo da requisição. */
  private async setUsers(tenantId: string, departmentId: string, userIds: string[]) {
    const valid = await this.prisma.user.findMany({ where: { id: { in: [...new Set(userIds)] }, tenantId, role: { not: 'super_admin' } }, select: { id: true } });
    if (valid.length !== new Set(userIds).size) throw new BadRequestException('Algum participante não foi encontrado na equipe.');
    await this.prisma.$transaction([
      this.prisma.userDepartment.deleteMany({ where: { departmentId } }),
      this.prisma.userDepartment.createMany({ data: valid.map((v) => ({ userId: v.id, departmentId })), skipDuplicates: true }),
    ]);
    // o escopo de departamentos vem no cache de permissões: sem isto valeria só em 15 s
    this.permissions.invalidate();
  }
}

import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { GLOBAL_VARIABLES_MAX, globalVarKey, globalVarKeyError } from '@atendo/shared';
import { PrismaService } from '../../common/prisma/prisma.service';
import { type AuthUser } from '../auth/current-user.decorator';
import { CreateGlobalVariableDto, UpdateGlobalVariableDto } from './global-variables.dto';
import { Injectable } from '@nestjs/common';

const select = { id: true, key: true, label: true, value: true, updatedAt: true } as const;

/** Chave em uso na empresa → 409 com mensagem legível (em vez do erro do Prisma). */
function duplicate(e: unknown, key: string): never {
  if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException(`Já existe uma variável {{${key}}}`);
  throw e;
}

function checkKey(key: string) {
  const err = globalVarKeyError(key);
  if (err) throw new BadRequestException(err);
  return key;
}

/** Regras das rotas de GlobalVariablesController (docs/plano-arquitetura.md, Fase 1: controller só recebe e delega). */
@Injectable()
export class GlobalVariablesService {
  constructor(private readonly prisma: PrismaService) {}

  list(u: AuthUser) {
    return this.prisma.globalVariable.findMany({ where: { tenantId: u.tenantId }, orderBy: { label: 'asc' }, select });
  }

  async create(u: AuthUser, dto: CreateGlobalVariableDto) {
    const label = dto.label.trim();
    if (!label) throw new BadRequestException('Dê um nome à variável');
    const key = checkKey(dto.key?.trim() || globalVarKey(label));
    const total = await this.prisma.globalVariable.count({ where: { tenantId: u.tenantId } });
    if (total >= GLOBAL_VARIABLES_MAX) throw new BadRequestException(`Limite de ${GLOBAL_VARIABLES_MAX} variáveis por empresa`);
    return this.prisma.globalVariable.create({ data: { tenantId: u.tenantId, key, label, value: dto.value }, select }).catch((e) => duplicate(e, key));
  }

  /** Trocar a chave quebra os textos que já usam a antiga — a tela avisa antes. */
  async update(u: AuthUser, id: string, dto: UpdateGlobalVariableDto) {
    await this.findOrThrow(u.tenantId, id);
    const label = dto.label?.trim();
    if (label === '') throw new BadRequestException('Dê um nome à variável');
    const key = dto.key === undefined ? undefined : checkKey(dto.key.trim());
    return this.prisma.globalVariable.update({ where: { id, tenantId: u.tenantId }, data: { label, key, value: dto.value }, select }).catch((e) => duplicate(e, key ?? ''));
  }

  async remove(u: AuthUser, id: string) {
    await this.findOrThrow(u.tenantId, id);
    await this.prisma.globalVariable.delete({ where: { id, tenantId: u.tenantId } });
    return { ok: true };
  }

  private async findOrThrow(tenantId: string, id: string) {
    const v = await this.prisma.globalVariable.findFirst({ where: { id, tenantId }, select: { id: true } });
    if (!v) throw new NotFoundException('Variável não encontrada');
  }
}

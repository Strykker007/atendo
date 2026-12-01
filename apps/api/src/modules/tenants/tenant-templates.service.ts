import { BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { uniqueName } from '@atendo/shared';
import { PrismaService } from '../../common/prisma/prisma.service';
import { TenantProvisioningService } from './tenant-provisioning.service';
import { TemplateRolloutService } from './template-rollout.service';
import { parseTemplateContent, parseTemplateFile, provisionedTags, templateContent, templateSummary, toTemplateFile, type TemplateContent, type TemplateFile } from './tenant-template';
import { CaptureDto, CreateDto, RolloutDto, UpdateDto } from './tenant-templates.dto';
import { Injectable } from '@nestjs/common';

/** Regras das rotas de TenantTemplatesController (docs/plano-arquitetura.md, Fase 1: controller só recebe e delega). */
@Injectable()
export class TenantTemplatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly provisioning: TenantProvisioningService,
    private readonly rollout: TemplateRolloutService,
  ) {}

  async list() {
    const rows = await this.prisma.tenantTemplate.findMany({ orderBy: { name: 'asc' }, include: { _count: { select: { tenants: true } } } });
    return rows.map((t) => ({ id: t.id, name: t.name, description: t.description, isDefault: t.isDefault, updatedAt: t.updatedAt, tenants: t._count.tenants, ...templateSummary(t.content as unknown as TemplateContent) }));
  }

  /** Para o editor: conteúdo completo + as tags efetivas (modelo antigo: os motivos de encerramento, ou os do catálogo). */
  async get(id: string) {
    const t = await this.prisma.tenantTemplate.findUniqueOrThrow({ where: { id }, include: { _count: { select: { tenants: true } } } });
    const content = t.content as unknown as TemplateContent;
    return { id: t.id, name: t.name, description: t.description, isDefault: t.isDefault, tenants: t._count.tenants, content, effectiveTags: provisionedTags(content) };
  }

  /** Modelo vazio, para montar pelo editor. */
  async create(dto: CreateDto) {
    const taken = (await this.prisma.tenantTemplate.findMany({ select: { name: true } })).map((t) => t.name);
    const empty: TemplateContent = { profiles: [], quickReplies: [], flows: [] };
    return this.prisma.tenantTemplate.create({ data: { name: uniqueName(dto.name.trim(), taken, 60), description: dto.description?.trim() || null, content: empty as unknown as Prisma.InputJsonValue } });
  }

  async export(id: string) {
    const t = await this.prisma.tenantTemplate.findUniqueOrThrow({ where: { id } });
    return toTemplateFile({ name: t.name, description: t.description, content: t.content as unknown as TemplateContent });
  }

  /** Novo modelo a partir do arquivo. Nome repetido vira "(cópia)". */
  async import(body: unknown) {
    const file = this.parse(body);
    const taken = (await this.prisma.tenantTemplate.findMany({ select: { name: true } })).map((t) => t.name);
    return this.prisma.tenantTemplate.create({ data: { name: uniqueName(file.name, taken, 60), description: file.description ?? null, content: templateContent(file) as unknown as Prisma.InputJsonValue } });
  }

  /** Carrega o arquivo num modelo existente: substitui o conteúdo, mantém nome e descrição. */
  async replace(id: string, body: unknown) {
    const file = this.parse(body);
    return this.prisma.tenantTemplate.update({ where: { id }, data: { content: templateContent(file) as unknown as Prisma.InputJsonValue } });
  }

  /** Tira um modelo de um cliente que já está configurado — o jeito prático de montar o primeiro. */
  async capture(dto: CaptureDto) {
    const { content, warnings } = await this.provisioning.capture(dto.tenantId);
    const taken = (await this.prisma.tenantTemplate.findMany({ select: { name: true } })).map((t) => t.name);
    const template = await this.prisma.tenantTemplate.create({ data: { name: uniqueName(dto.name.trim(), taken, 60), content: content as unknown as Prisma.InputJsonValue } });
    return { template, warnings };
  }

  /**
   * Aplica partes do modelo em clientes que já existem (perfis, motivos de encerramento, tags).
   * `dryRun: true` devolve a prévia por cliente sem gravar — docs/20-modelos-de-perfil.md.
   */
  async applyToTenants(id: string, dto: RolloutDto) {
    const t = await this.prisma.tenantTemplate.findUniqueOrThrow({ where: { id } });
    const { tenantIds, dryRun, ...parts } = dto;
    return this.rollout.run(t.content as unknown as TemplateContent, parts, tenantIds, !!dryRun);
  }

  async update(id: string, dto: UpdateDto) {
    if (dto.name !== undefined && !dto.name.trim()) throw new BadRequestException('Informe o nome.');
    let content: TemplateContent | undefined;
    if (dto.content) {
      try {
        content = parseTemplateContent(dto.content);
      } catch (e) {
        throw new BadRequestException(e instanceof Error ? e.message : 'Conteúdo inválido.');
      }
      this.provisioning.assertFlows(content.flows, content);
    }
    try {
      return await this.prisma.$transaction(async (tx) => {
        // um padrão só: marcar este desmarca o anterior
        if (dto.isDefault) await tx.tenantTemplate.updateMany({ where: { isDefault: true, id: { not: id } }, data: { isDefault: false } });
        return tx.tenantTemplate.update({
          where: { id },
          data: {
            name: dto.name?.trim(),
            description: dto.description === undefined ? undefined : dto.description.trim() || null,
            isDefault: dto.isDefault,
            content: content as unknown as Prisma.InputJsonValue | undefined,
          },
        });
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException('Já existe um modelo com esse nome.');
      throw e;
    }
  }

  /** Clientes criados com ele não mudam nada: o modelo só é lido na criação. */
  async remove(id: string) {
    await this.prisma.tenantTemplate.delete({ where: { id } });
    return { ok: true };
  }

  private parse(body: unknown): TemplateFile {
    let file: TemplateFile;
    try {
      file = parseTemplateFile((body as { portable?: unknown })?.portable ?? body);
    } catch (e) {
      throw new BadRequestException(e instanceof Error ? e.message : 'Arquivo inválido.');
    }
    this.provisioning.assertFlows(file.flows, file);
    return file;
  }
}

import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { type AuthUser } from '../auth/current-user.decorator';
import { ExtraQuestionDto, SurveyDto, UpdateSurveyDto } from './satisfaction.dto';
import { Injectable } from '@nestjs/common';

export const SURVEYS_MAX = 20;

export const select = { id: true, name: true, scale: true, question: true, allowDecline: true, declineLabel: true, askComment: true, extraQuestions: true, commentPrompt: true, thanksMessage: true, declinedMessage: true, expiresHours: true, isDefault: true, isActive: true, createdAt: true } as const;

/** sem texto = descartada; id repetido não pode (é a chave do relatório) */
function limparExtras(list: ExtraQuestionDto[] | undefined) {
  const out = (list ?? []).map((q) => ({ id: q.id.trim(), text: q.text.trim(), scale: q.scale })).filter((q) => q.text && q.id);
  if (new Set(out.map((q) => q.id)).size !== out.length) throw new BadRequestException('Perguntas adicionais com id repetido');
  return out;
}

const vazioViraNulo = (v: string | null | undefined) => (v === undefined ? undefined : v?.trim() || null);

/** Regras das rotas de SatisfactionSurveysController (docs/plano-arquitetura.md, Fase 1: controller só recebe e delega). */
@Injectable()
export class SatisfactionSurveysService {
  constructor(private readonly prisma: PrismaService) {}

  list(u: AuthUser) {
    return this.prisma.satisfactionSurvey.findMany({ where: { tenantId: u.tenantId }, orderBy: [{ isActive: 'desc' }, { createdAt: 'asc' }], select });
  }

  async create(u: AuthUser, dto: SurveyDto) {
    const name = dto.name.trim();
    const question = dto.question.trim();
    if (!name) throw new BadRequestException('Dê um nome à pesquisa');
    if (!question) throw new BadRequestException('Escreva a pergunta da pesquisa');
    if ((await this.prisma.satisfactionSurvey.count({ where: { tenantId: u.tenantId, isActive: true } })) >= SURVEYS_MAX) throw new BadRequestException(`Limite de ${SURVEYS_MAX} pesquisas ativas`);
    return this.prisma.$transaction(async (tx) => {
      // a primeira pesquisa já nasce padrão: quem cria uma quer que ela saia
      const primeira = !(await tx.satisfactionSurvey.count({ where: { tenantId: u.tenantId, isActive: true } }));
      const isDefault = dto.isDefault ?? primeira;
      if (isDefault) await tx.satisfactionSurvey.updateMany({ where: { tenantId: u.tenantId }, data: { isDefault: false } });
      return tx.satisfactionSurvey.create({
        data: {
          tenantId: u.tenantId, name, scale: dto.scale, question,
          allowDecline: dto.allowDecline ?? true,
          declineLabel: dto.declineLabel?.trim() || 'Não responder',
          askComment: dto.askComment ?? true,
          extraQuestions: limparExtras(dto.extraQuestions) as unknown as Prisma.InputJsonValue,
          commentPrompt: vazioViraNulo(dto.commentPrompt),
          thanksMessage: vazioViraNulo(dto.thanksMessage),
          declinedMessage: vazioViraNulo(dto.declinedMessage),
          expiresHours: dto.expiresHours ?? 24,
          isDefault,
        },
        select,
      });
    });
  }

  async update(u: AuthUser, id: string, dto: UpdateSurveyDto) {
    await this.findOrThrow(u.tenantId, id);
    if (dto.name !== undefined && !dto.name.trim()) throw new BadRequestException('Dê um nome à pesquisa');
    if (dto.question !== undefined && !dto.question.trim()) throw new BadRequestException('Escreva a pergunta da pesquisa');
    const data: Prisma.SatisfactionSurveyUpdateInput = {
      ...(dto.name !== undefined && { name: dto.name.trim() }),
      ...(dto.scale && { scale: dto.scale }),
      ...(dto.question !== undefined && { question: dto.question.trim() }),
      ...(dto.allowDecline !== undefined && { allowDecline: dto.allowDecline }),
      ...(dto.declineLabel !== undefined && { declineLabel: dto.declineLabel.trim() || 'Não responder' }),
      ...(dto.askComment !== undefined && { askComment: dto.askComment }),
      ...(dto.extraQuestions !== undefined && { extraQuestions: limparExtras(dto.extraQuestions) as unknown as Prisma.InputJsonValue }),
      ...(dto.commentPrompt !== undefined && { commentPrompt: vazioViraNulo(dto.commentPrompt) }),
      ...(dto.thanksMessage !== undefined && { thanksMessage: vazioViraNulo(dto.thanksMessage) }),
      ...(dto.declinedMessage !== undefined && { declinedMessage: vazioViraNulo(dto.declinedMessage) }),
      ...(dto.expiresHours !== undefined && { expiresHours: dto.expiresHours }),
      ...(dto.isActive !== undefined && { isActive: dto.isActive }),
      // desativada não pode ser a padrão
      ...(dto.isDefault !== undefined && { isDefault: dto.isDefault }),
      ...(dto.isActive === false && { isDefault: false }),
    };
    return this.prisma.$transaction(async (tx) => {
      if (dto.isDefault && dto.isActive !== false) await tx.satisfactionSurvey.updateMany({ where: { tenantId: u.tenantId, id: { not: id } }, data: { isDefault: false } });
      return tx.satisfactionSurvey.update({ where: { id }, data, select });
    });
  }

  /** Desativa: some do encerramento; respostas e relatório continuam. */
  async remove(u: AuthUser, id: string) {
    await this.findOrThrow(u.tenantId, id);
    await this.prisma.satisfactionSurvey.update({ where: { id }, data: { isActive: false, isDefault: false } });
    return { ok: true };
  }

  private async findOrThrow(tenantId: string, id: string) {
    if (!(await this.prisma.satisfactionSurvey.findFirst({ where: { id, tenantId }, select: { id: true } }))) throw new NotFoundException('Pesquisa não encontrada');
  }
}

import { PrismaService } from '../../common/prisma/prisma.service';
import { ConversationsGateway, isOwner } from '../conversations/conversations.gateway';
import { type AuthUser } from '../auth/current-user.decorator';
import { CreateNoticeDto, UpdateNoticeDto } from './notices.dto';
import { Injectable } from '@nestjs/common';

/** quantos avisos o sino mostra — é histórico recente, não arquivo */
const ACTIVE_LIMIT = 30;

/** Regras das rotas de NoticesController (docs/plano-arquitetura.md, Fase 1: controller só recebe e delega). */
@Injectable()
export class NoticesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly gateway: ConversationsGateway,
  ) {}

  /** Avisos ativos — para os clientes. O dono escreveu os avisos: o sino dele fica vazio. */
  active(u: AuthUser) {
    if (isOwner(u)) return [];
    return this.prisma.systemNotice.findMany({ where: { active: true }, orderBy: { createdAt: 'desc' }, take: ACTIVE_LIMIT });
  }

  list() {
    return this.prisma.systemNotice.findMany({ orderBy: { createdAt: 'desc' }, take: 100 });
  }

  async create(dto: CreateNoticeDto) {
    const notice = await this.prisma.systemNotice.create({ data: { title: dto.title.trim(), message: dto.message.trim(), type: dto.type ?? 'INFO' } });
    this.gateway.emitSystemNotice(notice);
    return notice;
  }

  /** Desativar tira do sino de todos (não reenvia o popup ao reativar). */
  update(id: string, dto: UpdateNoticeDto) {
    return this.prisma.systemNotice.update({ where: { id }, data: { active: dto.active } });
  }
}

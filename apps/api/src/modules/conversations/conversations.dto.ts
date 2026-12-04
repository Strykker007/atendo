import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { ArrayMaxSize, ArrayNotEmpty, IsArray, IsBoolean, IsInt, IsEnum, IsIn, IsNotEmpty, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateIf, ValidateNested } from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { ConversationOrigin, ConversationOutcome, ConversationStatus } from '@prisma/client';
import { FORWARD_MAX_TARGETS } from './conversations.service';
import { TemplateChoiceDto } from '../whatsapp/template.dto';
import { OUTCOME_LABELS_DEFAULT } from '../tenants/tenant-settings.service';
import { type AuthUser } from '../auth/current-user.decorator';
import type { SetPrimaryTagInput } from '@atendo/shared';

export class ListDto {
  @IsOptional() @IsEnum(ConversationStatus) status?: ConversationStatus;
  /** aba "Livres": conversas de contatos isentos de ticket (ignora `status`) */
  @IsOptional() @Transform(({ value }) => value === true || value === '1' || value === 'true') @IsBoolean() free?: boolean;
  /** filtro "Gera ticket": só contatos que abrem atendimento (tira os isentos e as livres) */
  @IsOptional() @Transform(({ value }) => value === true || value === '1' || value === 'true') @IsBoolean() ticket?: boolean;
  /** um número ou vários separados por vírgula (filtro com mais de um número marcado) */
  @IsOptional() @Matches(/^[0-9a-f-]{36}(,[0-9a-f-]{36}){0,49}$/i, { message: 'numberId inválido' }) numberId?: string;
  /** id do departamento ou `none` (só as sem departamento) */
  @IsOptional() @ValidateIf((_, v) => v !== 'none') @IsUUID() departmentId?: string;
  @IsOptional() @Transform(({ value }) => (Array.isArray(value) ? value : String(value).split(',').filter(Boolean))) @IsArray() tagIds?: string[];
  @IsOptional() @IsString() @MaxLength(100) search?: string;
  /** com `search`: procura em todas as abas (ignora `status`/`free`), respeitando o que a pessoa pode ver */
  @IsOptional() @Transform(({ value }) => value === true || value === '1' || value === 'true') @IsBoolean() everywhere?: boolean;
  @IsOptional() @IsEnum(ConversationOrigin) origin?: ConversationOrigin;
  /** admin: filtrar por atendente; `none` = só as sem atendente */
  @IsOptional() @ValidateIf((_, v) => v !== 'none') @IsUUID() assigneeId?: string;
  /** `waiting` = quem espera resposta há mais tempo primeiro */
  @IsOptional() @IsIn(['recent', 'waiting']) sort?: 'recent' | 'waiting';
  @IsOptional() @IsUUID() cursor?: string;
  /** motivo do ÚLTIMO encerramento da conversa (todas as abas) */
  @IsOptional() @IsUUID() closeReasonId?: string;
  /** resultado do último encerramento */
  @IsOptional() @IsIn(['won', 'lost']) lastOutcome?: 'won' | 'lost';
}

export class ChannelDto {
  @IsUUID() numberId: string;
}

export class TransferDto {
  @IsUUID() agentId: string;
}

export class DepartmentDto {
  /** null = tirar de departamento */
  @ValidateIf((_, v) => v !== null) @IsUUID() departmentId: string | null;
}

export class SendDto {
  @IsIn(['text', 'image', 'audio', 'video', 'document', 'sticker']) type: 'text' | 'image' | 'audio' | 'video' | 'document' | 'sticker';
  @IsOptional() @IsString() @MaxLength(4096) text?: string;
  @IsOptional() media?: { url: string; mimeType?: string; fileName?: string; caption?: string };
  /** chave devolvida por POST /uploads */
  @IsOptional() @IsString() mediaKey?: string;
  @IsOptional() @IsString() quotedExternalId?: string;
  /** template aprovado (Meta) — o jeito de falar com quem está fora da janela de 24h */
  @IsOptional() @ValidateNested() @Type(() => TemplateChoiceDto) template?: TemplateChoiceDto;
  /** número que a tela mostrava ao enviar — se a conversa estiver em outro, 409 sem enviar.
   *  Só confere: quem escolhe o número é a conversa, nunca o payload. */
  @IsOptional() @IsUUID() expectedNumberId?: string;
  /** gerada pela tela por envio: repetir a requisição com a mesma chave devolve a mesma mensagem */
  @IsOptional() @IsString() @MaxLength(100) idempotencyKey?: string;
  /** caracteres que o atendente não digitou (resposta rápida, colado, só mídia): "digitando…" simulado */
  @IsOptional() @IsInt() @Min(0) @Max(4096) simulateTypingChars?: number;
  /** chave Pix cadastrada: a API monta o cartão com "Copiar chave Pix" (ignora `text`/mídia) */
  @IsOptional() @IsUUID() pixKeyId?: string;
  /** grupo: jids marcados com @ (docs/grupos.md#mencionar-pelo-painel); fora de grupo é ignorado */
  @IsOptional() @IsArray() @ArrayMaxSize(50) @Matches(/^\d{5,20}@(s\.whatsapp\.net|lid)$/, { each: true }) mentions?: string[];
}

export class StartDto {
  @IsUUID() numberId: string;
  /** contato existente OU telefone (DDI + DDD + número) */
  @ValidateIf((o) => !o.phone) @IsUUID() contactId?: string;
  @ValidateIf((o) => !o.contactId) @IsString() @MaxLength(20) phone?: string;
  /** nome do contato novo (só quando vem `phone` e ele ainda não existe) */
  @IsOptional() @IsString() @MaxLength(80) name?: string;
  /** texto livre (Evolution, ou Meta dentro da janela de 24h) */
  @IsOptional() @IsString() @MaxLength(4096) text?: string;
  /** template aprovado — obrigatório na Meta fora da janela */
  @IsOptional() @ValidateNested() @Type(() => TemplateChoiceDto) template?: TemplateChoiceDto;
  @IsOptional() @IsString() @MaxLength(100) idempotencyKey?: string;
}

export class EditMessageDto {
  @IsString() @IsNotEmpty() @MaxLength(4096) text: string;
}

export class ReactDto {
  /** um emoji (pode ter vários code points, ex.: 👍🏽); vazio = retirar a reação */
  @IsString() @MaxLength(16) emoji: string;
}

export class ForwardDto {
  /** conversas de destino; o WhatsApp limita a 5 por encaminhamento */
  @IsArray() @ArrayNotEmpty() @ArrayMaxSize(FORWARD_MAX_TARGETS) @IsUUID('4', { each: true }) targetConversationIds: string[];
}

export class NoteDto {
  /** pode vir vazio quando a nota é só a imagem (print do atendimento) */
  @IsOptional() @IsString() @MaxLength(4096) text?: string;
  /** imagem já enviada por `POST /uploads` (docs/notas-internas.md#imagem) */
  @IsOptional() @IsString() @MaxLength(300) mediaKey?: string;
  @IsOptional() @IsString() @Matches(/^image\//, { message: 'Na nota interna só vai imagem.' }) mediaMime?: string;
  @IsOptional() @IsString() @MaxLength(200) mediaName?: string;
}

class SaleItemDto {
  /** opcional: dá para registrar só o valor */
  @IsOptional() @IsString() @MaxLength(200) description?: string;
  @IsNumber() @Min(0) @Max(9_999_999) value: number;
}

export class StatusDto {
  @IsEnum(ConversationStatus) status: ConversationStatus;
  /** desfecho do atendimento, só no encerramento */
  @IsOptional() @IsEnum(ConversationOutcome) outcome?: ConversationOutcome;
  /** valor da venda — em "Comprou" obrigatório (> 0, aqui ou somando `items`) se `requireSaleValue`: ver `assertOutcome` */
  @IsOptional() @IsNumber() @Min(0) @Max(9_999_999)
  value?: number;
  /** venda: o que foi comprado e observações do fechamento */
  @IsOptional() @IsString() @MaxLength(500) products?: string;
  /** venda em lista: o total passa a ser a soma dos itens (o `value` enviado é ignorado) */
  @IsOptional() @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => SaleItemDto) items?: SaleItemDto[];
  @IsOptional() @IsString() @MaxLength(1000) notes?: string;
  /** observação livre do resultado `lost` (o contato não vê); ignorada nos outros resultados */
  @IsOptional() @IsString() @MaxLength(1000) closeNote?: string;
  /** tags do encerramento (o antigo "motivo"): opcionais, entram na conversa e ficam congeladas no evento */
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsUUID('4', { each: true }) tagIds?: string[];
  /** motivo do encerramento (lista da empresa) — obrigatório quando há motivo ativo para o resultado */
  @IsOptional() @IsUUID() closeReasonId?: string;
  /** atendimento interno: fora dos relatórios, sem resultado — exige `conversations.close_internal` (`assertCanCloseInternal`) */
  @IsOptional() @IsBoolean() internal?: boolean;
  /**
   * Fluxo disparado ao encerrar (pesquisa de satisfação, pós-venda…). Ausente = padrão do
   * desfecho (ou o geral); `null` = o atendente escolheu "Nenhum" e nada dispara.
   */
  @IsOptional() @IsUUID() flowId?: string | null;
  /**
   * Pesquisa de satisfação enviada ao encerrar (docs/pesquisa-de-satisfacao.md). Ausente = a
   * padrão da empresa, se houver; `null` = não enviar. Com pesquisa, o fluxo de encerramento não roda.
   */
  @IsOptional() @IsUUID() surveyId?: string | null;
}

/**
 * Encerramento pelo atendente sempre diz se comprou ou não: "Sem resultado" virava a resposta
 * preguiçosa e esvaziava a taxa de conversão. "Comprou" sem valor deixaria a venda sem somar —
 * por isso o valor é exigido, a menos que a empresa desligue (`requireSaleValue`, Configurações
 * → Atendimento → Encerramento). Tags são opcionais. A tela já obriga; aqui é para nenhum outro
 * caminho passar sem.
 */
export function assertOutcome(o: { outcome?: ConversationOutcome; value?: number; items?: { value: number }[] }, requireSaleValue = true, labels: { won: string; lost: string } = OUTCOME_LABELS_DEFAULT, jaPago = 0) {
  if (o.outcome !== 'won' && o.outcome !== 'lost') throw new BadRequestException(`Escolha o resultado: “${labels.won}” ou “${labels.lost}”.`);
  if (o.outcome === 'won' && requireSaleValue) {
    // orçamento pago no atendimento já é o valor da venda: o atendente só informa o que vendeu a mais
    const total = (o.items?.length ? o.items.reduce((a, i) => a + (i.value || 0), 0) : o.value ?? 0) + jaPago;
    if (!(total > 0)) throw new BadRequestException(`Informe o valor da compra para encerrar como “${labels.won}”.`);
  }
}

/**
 * Atendimento interno sai do TMR, do volume e da conversão: liberado para qualquer um, viraria o
 * jeito de o atendente apagar o atendimento demorado ou perdido. Só com a permissão — e cada uso
 * vai para `audit_logs` (docs/06-modelo-de-dados.md#encerramento-interno).
 */
export function assertCanCloseInternal(u: AuthUser) {
  if (u.role !== 'super_admin' && !u.permissions?.includes('conversations.close_internal')) {
    throw new ForbiddenException('Seu perfil não pode encerrar sem gerar relatório.');
  }
}

export class BulkCloseDto {
  /**
   * Teto de 200 por chamada: é mais do que a tela mostra de uma vez e evita que um pedido
   * sozinho segure a conexão fechando mil conversas.
   */
  @IsArray() @ArrayNotEmpty() @ArrayMaxSize(200) @IsUUID('4', { each: true }) ids: string[];
  @IsOptional() @IsEnum(ConversationOutcome) outcome?: ConversationOutcome;
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsUUID('4', { each: true }) tagIds?: string[];
  @IsOptional() @IsUUID() closeReasonId?: string;
  @IsOptional() @IsBoolean() internal?: boolean;
}

export class ContactDto {
  @IsOptional() @IsString() @MaxLength(80) name?: string;
  @IsOptional() @IsString() @MaxLength(160) email?: string;
  @IsOptional() @IsString() @MaxLength(300) address?: string;
  /** CPF/CNPJ (com ou sem máscara); vazio limpa */
  @IsOptional() @IsString() @MaxLength(20) document?: string;
  @IsOptional() @IsString() @MaxLength(1000) note1?: string;
  @IsOptional() @IsString() @MaxLength(1000) note2?: string;
  /** volta a receber mensagens automáticas (o contato pediu ao atendente) — só `true` */
  @IsOptional() @IsIn([true]) resubscribe?: true;
}

export class TagsDto {
  @IsArray() @IsUUID('4', { each: true }) tagIds: string[];
}

export class PrimaryTagDto implements SetPrimaryTagInput {
  /** null = tirar da etapa (coluna "Sem etapa" do Kanban) */
  @ValidateIf((_, v) => v !== null) @IsUUID() tagId: string | null;
}

export class UnreadDto {
  /** marca como não lido a partir desta mensagem; ausente = a conversa toda */
  @IsOptional() @IsUUID() messageId?: string;
}

export class TypingDto {
  @IsOptional() @IsIn(['composing', 'paused']) state?: 'composing' | 'paused';
}

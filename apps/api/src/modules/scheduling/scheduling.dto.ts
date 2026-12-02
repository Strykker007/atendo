import { ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsEnum, IsHexColor, IsInt, IsOptional, IsString, IsUUID, Matches, MaxLength, Min, ValidateIf, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { AppointmentStatus } from '@prisma/client';
import { TemplateChoiceDto } from '../whatsapp/template.dto';

export class ProfessionalDto {
  @IsString() @MaxLength(80) name: string;
  @IsOptional() @Matches(/^\+?[1-9]\d{7,14}$/) phone?: string;
  @IsOptional() @IsUUID() userId?: string;
  @IsOptional() @IsHexColor() color?: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
  /** [{weekday:1,start:"09:00",end:"18:00"}, …] — substitui todos */
  @IsOptional() @IsArray() hours?: { weekday: number; start: string; end: string }[];
}

/** Edição: todos opcionais, mas com validação (Partial<> desligaria o ValidationPipe). */
export class UpdateProfessionalDto {
  @IsOptional() @IsString() @MaxLength(80) name?: string;
  @IsOptional() @Matches(/^(\+?[1-9]\d{7,14})?$/) phone?: string;
  @IsOptional() @IsUUID() userId?: string;
  @IsOptional() @IsHexColor() color?: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @IsArray() hours?: { weekday: number; start: string; end: string }[];
}

export class ServiceDto {
  @IsString() @MaxLength(80) name: string;
  @IsInt() @Min(5) durationMin: number;
  @IsOptional() price?: number;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export class UpdateServiceDto {
  @IsOptional() @IsString() @MaxLength(80) name?: string;
  @IsOptional() @IsInt() @Min(5) durationMin?: number;
  @IsOptional() price?: number;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export class SettingsDto {
  @IsOptional() @IsInt() @Min(5) slotMinutes?: number;
  /** minutos antes (a tela oferece "1 dia antes", "2 horas antes"…) */
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsInt({ each: true }) @Min(1, { each: true }) clientReminderMinutes?: number[];
  @IsOptional() @IsInt() @Min(0) proReminderMinutes?: number;
  @IsOptional() @IsUUID() numberId?: string;
  @IsOptional() @IsInt() @Min(1) daysAhead?: number;
  /** template (Meta) do lembrete fora da janela de 24h; null = remover */
  @IsOptional() @ValidateIf((_, v) => v !== null) @ValidateNested() @Type(() => TemplateChoiceDto) reminderTemplate?: TemplateChoiceDto | null;
}

export class CreateAppointmentDto {
  @IsUUID() professionalId: string;
  @IsUUID() serviceId: string;
  @IsUUID() contactId: string;
  @IsDateString() startAt: string;
  @IsOptional() @IsUUID() conversationId?: string;
  @IsOptional() @IsString() @MaxLength(300) notes?: string;
}

export class UpdateAppointmentDto {
  @IsOptional() @IsEnum(AppointmentStatus) status?: AppointmentStatus;
  @IsOptional() @IsDateString() startAt?: string;
  @IsOptional() @IsUUID() professionalId?: string;
  @IsOptional() @IsUUID() serviceId?: string;
  @IsOptional() @IsString() @MaxLength(300) notes?: string;
}

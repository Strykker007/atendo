import { SystemNoticeType } from '@prisma/client';
import { IsBoolean, IsEnum, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';


export class CreateNoticeDto {
  @IsString() @IsNotEmpty() @MaxLength(120) title: string;
  @IsString() @IsNotEmpty() @MaxLength(2000) message: string;
  @IsOptional() @IsEnum(SystemNoticeType) type?: SystemNoticeType;
}

export class UpdateNoticeDto {
  @IsBoolean() active: boolean;
}

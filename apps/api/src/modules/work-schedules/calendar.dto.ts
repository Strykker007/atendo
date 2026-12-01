import { IsIn, IsOptional, IsString, IsUUID, Matches, MaxLength } from 'class-validator';

const HM = /^([01]\d|2[0-3]):[0-5]\d$/;

export const YMD = /^\d{4}-\d{2}-\d{2}$/;

export class ExceptionDto {
  @IsUUID() userId: string;
  @Matches(YMD) date: string;
  @IsIn(['off', 'extra']) kind: 'off' | 'extra';
  @IsOptional() @Matches(HM) startTime?: string;
  @IsOptional() @Matches(HM) endTime?: string;
  @IsOptional() @IsString() @MaxLength(200) reason?: string;
}

export class MoveDto {
  @IsUUID() userId: string;
  @Matches(YMD) date: string;
  @IsUUID() toUserId: string;
  @Matches(YMD) toDate: string;
  @IsOptional() @IsString() @MaxLength(200) reason?: string;
}
